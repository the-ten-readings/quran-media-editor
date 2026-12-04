import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { FFMPEG } from './config.js'
import { run } from './media.js'
import { escapeConcatPath } from './util.js'

function encodeMp3({ listFile, outFile, totalDuration, bitrate, onProgress }) {
  return new Promise((resolve, reject) => {
    const args = [
      '-hide_banner', '-nostdin', '-y',
      '-f', 'concat', '-safe', '0', '-i', listFile,
      '-map', '0:a:0', '-vn',
      '-af', 'alimiter=limit=0.95',
      '-ar', '44100', '-ac', '2',
      '-c:a', 'libmp3lame', '-b:a', `${bitrate}k`,
      '-progress', 'pipe:1', '-nostats',
      outFile,
    ]
    const child = spawn(FFMPEG, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stdout.on('data', (buf) => {
      for (const line of buf.toString().split('\n')) {
        const match = /^out_time_us=(\d+)/.exec(line)
        if (match && totalDuration > 0) {
          const ratio = Math.min(1, Number(match[1]) / 1e6 / totalDuration)
          onProgress({ phase: 'Encoding MP3', progress: 0.82 + 0.18 * ratio })
        }
      }
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 16000) stderr += chunk.toString()
    })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`MP3 encode failed: ${stderr.slice(-800)}`))
    })
  })
}

/**
 * Cut every output item to a temporary WAV (applying fit, fades and track gain),
 * then concat and encode a single MP3.
 */
export async function renderItems({
  items,
  tracksById,
  outFile,
  bitrate = 192,
  fadeMs = 8,
  tmpDir,
  onProgress = () => {},
}) {
  if (!items.length) throw new Error('The output sequence is empty')
  await fs.mkdir(path.dirname(outFile), { recursive: true })
  await fs.mkdir(tmpDir, { recursive: true })

  const fadeSec = Math.max(0, Number(fadeMs) || 0) / 1000
  const parts = []
  let totalDuration = 0

  try {
    for (let index = 0; index < items.length; index++) {
      const item = items[index]
      const track = tracksById[item.trackId]
      if (!track) throw new Error(`Track ${item.trackId} is missing`)
      const duration = item.end - item.start
      if (!(duration > 0.01)) continue

      const filters = []
      let outDuration = duration
      if (item.fit && item.fitTarget && item.fitTarget > 0.05) {
        const ratio = Math.min(4, Math.max(0.5, duration / item.fitTarget))
        filters.push(`atempo=${ratio.toFixed(6)}`)
        outDuration = item.fitTarget
      }
      if (fadeSec > 0 && outDuration > fadeSec * 2 + 0.01) {
        filters.push(`afade=t=in:st=0:d=${fadeSec.toFixed(3)}`)
        filters.push(`afade=t=out:st=${(outDuration - fadeSec).toFixed(3)}:d=${fadeSec.toFixed(3)}`)
      }
      const gain = Number(track.gainDb || 0)
      if (Math.abs(gain) > 0.05) filters.push(`volume=${gain.toFixed(2)}dB`)

      const name = `seg_${String(parts.length + 1).padStart(4, '0')}.wav`
      const segFile = path.join(tmpDir, name)
      const args = [
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
        '-ss', item.start.toFixed(3),
        '-t', duration.toFixed(3),
        '-i', track.filePath,
        '-map', '0:a:0', '-vn',
        '-ac', '2', '-ar', '44100',
        '-c:a', 'pcm_s16le',
      ]
      if (filters.length) args.push('-af', filters.join(','))
      args.push(segFile)

      const { code, stderr } = await run(FFMPEG, args)
      if (code !== 0) {
        throw new Error(`Cutting segment ${index + 1} failed: ${stderr.slice(-500)}`)
      }
      parts.push(name)
      totalDuration += outDuration
      onProgress({
        phase: 'Cutting segments',
        progress: 0.82 * ((index + 1) / items.length),
        detail: `${index + 1} of ${items.length}`,
      })
    }

    if (!parts.length) throw new Error('Every output item is shorter than 20 ms')

    const listFile = path.join(tmpDir, 'list.txt')
    await fs.writeFile(listFile, parts.map((p) => `file '${escapeConcatPath(p)}'`).join('\n') + '\n')

    onProgress({ phase: 'Encoding MP3', progress: 0.82, detail: `${parts.length} segments` })
    await encodeMp3({ listFile, outFile, totalDuration, bitrate, onProgress })
    onProgress({ phase: 'Finished', progress: 1 })

    return { duration: totalDuration, segments: parts.length }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }
}
