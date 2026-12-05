import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { FFMPEG, FFPROBE } from './config.js'
import { round } from './util.js'

export function run(bin, args, { maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      if (stdout.length < maxBuffer) stdout += chunk.toString()
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < maxBuffer) stderr += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

export async function probeAudio(file) {
  const { code, stdout, stderr } = await run(FFPROBE, [
    '-v', 'error',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    file,
  ])
  if (code !== 0) throw new Error(`ffprobe failed: ${stderr.slice(-400)}`)
  const data = JSON.parse(stdout)
  const stream = data.streams?.find((s) => s.codec_type === 'audio')
  if (!stream) throw new Error('File has no audio stream')
  const duration = Number(data.format?.duration ?? stream.duration ?? 0)
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Could not read audio duration')
  return {
    duration: round(duration, 3),
    sampleRate: Number(stream.sample_rate) || 0,
    channels: Number(stream.channels) || 0,
    codec: stream.codec_name || '',
    bitrate: Number(data.format?.bit_rate) || 0,
  }
}

/**
 * Decode to mono 8 kHz PCM and reduce it to a compact absolute-peak envelope
 * that the browser can draw without decoding the full file.
 */
export function computePeaks(file, duration, { peaksPerSecond = 30, sampleRate = 8000, maxPeaks = 400000 } = {}) {
  return new Promise((resolve, reject) => {
    const pps = Math.max(1, Math.min(peaksPerSecond, maxPeaks / Math.max(duration, 1)))
    const samplesPerBucket = Math.max(1, Math.round(sampleRate / pps))
    const args = [
      '-hide_banner', '-nostdin', '-loglevel', 'error',
      '-i', file,
      '-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(sampleRate),
      '-f', 's16le', 'pipe:1',
    ]
    const child = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const peaks = []
    let leftover = null
    let bucketMax = 0
    let bucketCount = 0
    let totalSamples = 0
    let stderr = ''

    const pushSample = (value) => {
      totalSamples += 1
      const abs = Math.abs(value) / 32768
      if (abs > bucketMax) bucketMax = abs
      bucketCount += 1
      if (bucketCount >= samplesPerBucket) {
        peaks.push(round(bucketMax, 3))
        bucketMax = 0
        bucketCount = 0
      }
    }

    child.stdout.on('data', (buf) => {
      let offset = 0
      if (leftover !== null && buf.length > 0) {
        const merged = Buffer.allocUnsafe(2)
        merged[0] = leftover
        merged[1] = buf[0]
        pushSample(merged.readInt16LE(0))
        leftover = null
        offset = 1
      }
      const usable = buf.length - offset
      const count = Math.floor(usable / 2)
      for (let i = 0; i < count; i++) {
        pushSample(buf.readInt16LE(offset + i * 2))
      }
      if (usable % 2 === 1) leftover = buf[buf.length - 1]
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 8000) stderr += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg peaks failed: ${stderr.slice(-400)}`))
        return
      }
      if (bucketCount > 0) peaks.push(round(bucketMax, 3))
      const actualDuration = totalSamples > 0 ? round(totalSamples / sampleRate, 3) : duration
      resolve({
        peaks,
        peaksPerSecond: round(peaks.length / Math.max(actualDuration, 0.001), 2),
        duration: actualDuration,
      })
    })
  })
}

export async function measureLoudness(file) {
  const { code, stderr } = await run(FFMPEG, [
    '-hide_banner', '-nostdin', '-i', file,
    '-map', '0:a:0', '-vn',
    '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json',
    '-f', 'null', '-',
  ])
  if (code !== 0) return 0
  const match = stderr.match(/"input_i"\s*:\s*"(-?[0-9.]+|[-+]?inf)"/)
  if (!match) return 0
  const integrated = Number(match[1])
  if (!Number.isFinite(integrated)) return 0
  return round(Math.max(-12, Math.min(12, -16 - integrated)), 2)
}

export async function detectSilence(file, { thresholdDb = -35, minSilence = 0.6 } = {}) {
  const { code, stderr } = await run(FFMPEG, [
    '-hide_banner', '-nostdin', '-i', file,
    '-map', '0:a:0', '-vn',
    '-af', `silencedetect=noise=${Number(thresholdDb)}dB:d=${Number(minSilence)}`,
    '-f', 'null', '-',
  ])
  if (code !== 0) throw new Error(`silence detection failed: ${stderr.slice(-400)}`)
  const silences = []
  let current = null
  for (const line of stderr.split('\n')) {
    const startMatch = /silence_start:\s*(-?[\d.]+)/.exec(line)
    if (startMatch) {
      current = { start: Math.max(0, Number(startMatch[1])), end: null }
      continue
    }
    const endMatch = /silence_end:\s*(-?[\d.]+)/.exec(line)
    if (endMatch) {
      const end = Number(endMatch[1])
      if (current) {
        current.end = end
        silences.push(current)
        current = null
      } else {
        silences.push({ start: 0, end })
      }
    }
  }
  if (current) current.end = Infinity
  return silences.filter((s) => Number.isFinite(s.end) && s.end > s.start)
}

export async function ensureSeekablePlayback(inputFile, outputFile) {
  const { code, stderr } = await run(FFMPEG, [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-i', inputFile,
    '-map', '0:a:0', '-vn',
    '-c:a', 'aac', '-b:a', '160k',
    '-movflags', '+faststart',
    outputFile,
  ])
  if (code !== 0) {
    throw new Error(`ffmpeg playback transcode failed: ${stderr.slice(-400)}`)
  }
  return outputFile
}

export async function pathExists(file) {
  try {
    await fs.access(file)
    return true
  } catch {
    return false
  }
}
