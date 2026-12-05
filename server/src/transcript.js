import crypto from 'node:crypto'
import path from 'node:path'
import { CHUNK_TYPES } from './config.js'
import { httpError, round } from './util.js'

export function parseTime(value) {
  if (typeof value === 'number') return value
  if (value == null) return NaN
  const raw = String(value).trim().replace(',', '.')
  if (!raw) return NaN
  const parts = raw.split(':').map(Number)
  if (parts.some((n) => !Number.isFinite(n))) return NaN
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return parts[0]
}

function cleanText(text) {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normaliseCue(cue, duration) {
  const start = parseTime(cue.start)
  let end = parseTime(cue.end)
  if (!Number.isFinite(start)) return null
  if (!Number.isFinite(end) || end <= start) end = start + 1
  const s = Math.max(0, Math.min(start, duration))
  const e = Math.max(0, Math.min(end, duration))
  if (e - s < 0.01) return null
  return { start: round(s, 3), end: round(e, 3), text: cleanText(cue.text) }
}

function parseSrt(text, duration) {
  const cues = []
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/)
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    const timeIndex = lines.findIndex((l) => l.includes('-->'))
    if (timeIndex === -1) continue
    const [startRaw, endRaw] = lines[timeIndex].split('-->')
    const endToken = (endRaw || '').trim().split(/\s+/)[0]
    const body = lines.slice(timeIndex + 1).join('\n')
    const cue = normaliseCue({ start: startRaw.trim(), end: endToken, text: body }, duration)
    if (cue) cues.push(cue)
  }
  return cues
}

function parseVtt(text, duration) {
  const cues = []
  const blocks = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').split(/\n{2,}/)
  for (const block of blocks) {
    if (/^WEBVTT/.test(block.trim()) || /^NOTE\b/.test(block.trim())) continue
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
    const timeIndex = lines.findIndex((l) => l.includes('-->'))
    if (timeIndex === -1) continue
    const [startRaw, endRaw] = lines[timeIndex].split('-->')
    const endToken = (endRaw || '').trim().split(/\s+/)[0]
    const body = lines.slice(timeIndex + 1).join('\n')
    const cue = normaliseCue({ start: startRaw.trim(), end: endToken, text: body }, duration)
    if (cue) cues.push(cue)
  }
  return cues
}

function cueFromObject(item) {
  if (!item || typeof item !== 'object') return null
  const offsets = item.offsets || item
  const startMs = item.start_ms ?? item.startMs ?? offsets.from
  const endMs = item.end_ms ?? item.endMs ?? offsets.to
  const isMs =
    item.start_ms != null || item.startMs != null || (item.offsets && offsets.from != null) || item.tStartMs != null
  const start = item.tStartMs != null ? Number(item.tStartMs) / 1000 : Number(startMs) / (isMs ? 1000 : 1)
  const end =
    item.tStartMs != null
      ? (Number(item.tStartMs) + Number(item.dDurationMs || 0)) / 1000
      : Number(endMs) / (isMs ? 1000 : 1)
  let text = item.text ?? item.content ?? item.value
  if (text == null && Array.isArray(item.segs)) text = item.segs.map((s) => s.utf8 || '').join('')
  if (text == null && Array.isArray(item.words)) text = item.words.map((w) => w.word || w.text || '').join(' ')
  if (text == null) return null
  return { start, end, text }
}

function parseJson(text, duration) {
  let data
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw httpError(400, 'That JSON file could not be parsed')
  }
  let list = null
  if (Array.isArray(data)) list = data
  else if (Array.isArray(data.segments)) list = data.segments
  else if (Array.isArray(data.transcription)) list = data.transcription
  else if (Array.isArray(data.cues)) list = data.cues
  else if (Array.isArray(data.events)) list = data.events
  else if (Array.isArray(data.results)) list = data.results
  else if (Array.isArray(data.items)) list = data.items
  if (!list) throw httpError(400, 'No cues found in JSON (expected segments, transcription, cues or events)')
  const cues = []
  for (const item of list) {
    const cue = cueFromObject(item)
    if (!cue) continue
    const normalised = normaliseCue(cue, duration)
    if (normalised) cues.push(normalised)
  }
  return cues
}

export function parseTranscript(text, filename, duration) {
  const ext = path.extname(filename || '').toLowerCase()
  const trimmed = text.replace(/^\uFEFF/, '').trimStart()
  if (ext === '.json' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJson(text, duration)
  }
  if (ext === '.vtt' || trimmed.startsWith('WEBVTT')) {
    return parseVtt(text, duration)
  }
  return parseSrt(text, duration)
}

/** Turn cues into a contiguous partition of the track, cutting in the middle of gaps. */
export function cuesToChunks(cues, duration, type, existingChunks = [], { preserveTypes = false } = {}) {
  const sorted = cues
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end))
    .sort((a, b) => a.start - b.start)
  if (!sorted.length) return []

  const cuts = [0]
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]
    const cur = sorted[i]
    const cut = cur.start >= prev.end ? (prev.end + cur.start) / 2 : cur.start
    if (cut > cuts[cuts.length - 1] + 0.05 && cut < duration - 0.05) {
      cuts.push(round(cut, 3))
    }
  }
  cuts.push(duration)

  const chunks = []
  let cueIndex = 0
  for (let i = 0; i < cuts.length - 1; i++) {
    const start = cuts[i]
    const end = cuts[i + 1]
    if (end - start < 0.02) continue
    while (cueIndex < sorted.length - 1) {
      const cue = sorted[cueIndex]
      if ((cue.start + cue.end) / 2 >= end) break
      if ((cue.start + cue.end) / 2 >= start) break
      cueIndex += 1
    }
    const cue = sorted[cueIndex]
    const cueMid = cue ? (cue.start + cue.end) / 2 : Number.POSITIVE_INFINITY
    const chunk = {
      id: crypto.randomUUID(),
      start: round(start, 3),
      end: round(end, 3),
      type,
      text: cue && cueMid >= start && cueMid < end ? cue.text || '' : '',
      enabled: true,
    }

    if (preserveTypes && existingChunks.length) {
      // Keep manually assigned types/enabled flags when re-applying the same
      // transcript over chunks that already exist.
      let best = null
      let bestOverlap = 0
      for (const old of existingChunks) {
        const overlap = Math.min(chunk.end, old.end) - Math.max(chunk.start, old.start)
        if (overlap > bestOverlap) {
          bestOverlap = overlap
          best = old
        }
      }
      if (best && bestOverlap >= Math.min(chunk.end - chunk.start, best.end - best.start) * 0.35) {
        chunk.type = CHUNK_TYPES.includes(best.type) ? best.type : chunk.type
        chunk.enabled = best.enabled !== false
        if (!chunk.text && best.text) chunk.text = best.text
      }
    }

    chunks.push(chunk)
  }
  return chunks
}

export function chunksFromSilence(duration, silences, type) {
  const cuts = [0]
  for (const silence of silences) {
    const mid = round((silence.start + silence.end) / 2, 3)
    if (mid > cuts[cuts.length - 1] + 0.05 && mid < duration - 0.05) cuts.push(mid)
  }
  cuts.push(duration)
  const chunks = []
  for (let i = 0; i < cuts.length - 1; i++) {
    chunks.push({
      id: crypto.randomUUID(),
      start: cuts[i],
      end: cuts[i + 1],
      type,
      text: '',
      enabled: true,
    })
  }
  return chunks
}
