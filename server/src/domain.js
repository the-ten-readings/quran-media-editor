import crypto from 'node:crypto'
import { CHUNK_TYPES, DEFAULT_SETTINGS } from './config.js'
import { clamp, httpError, nowIso, round } from './util.js'

export function sanitizeChunks(input, duration) {
  if (!Array.isArray(input)) throw httpError(400, 'chunks must be an array')
  const chunks = []
  for (const item of input) {
    const start = clamp(Number(item?.start) || 0, 0, duration)
    const end = clamp(Number(item?.end) || 0, 0, duration)
    if (end - start < 0.02) continue
    chunks.push({
      id: typeof item.id === 'string' && item.id ? item.id.slice(0, 80) : crypto.randomUUID(),
      start: round(start, 3),
      end: round(end, 3),
      type: CHUNK_TYPES.includes(item.type) ? item.type : 'other',
      text: String(item.text ?? '').slice(0, 4000),
      enabled: item.enabled !== false,
    })
  }
  chunks.sort((a, b) => a.start - b.start)
  for (let i = 1; i < chunks.length; i++) {
    if (chunks[i].start < chunks[i - 1].end - 0.002) {
      throw httpError(400, `Chunks ${i} and ${i + 1} overlap. Keep boundaries contiguous.`)
    }
  }
  return chunks
}

export function sanitizeOutputItems(input, project) {
  if (!Array.isArray(input)) throw httpError(400, 'items must be an array')
  const tracks = new Map(project.tracks.map((t) => [t.id, t]))
  const items = []
  for (const item of input) {
    const track = tracks.get(item?.trackId)
    if (!track) continue
    const start = clamp(Number(item.start) || 0, 0, track.duration)
    const end = clamp(Number(item.end) || 0, 0, track.duration)
    if (end - start < 0.02) continue
    const fitTarget = Number(item.fitTarget) > 0.05 ? round(Number(item.fitTarget), 3) : null
    items.push({
      id: typeof item.id === 'string' && item.id ? item.id.slice(0, 80) : crypto.randomUUID(),
      trackId: track.id,
      chunkId: typeof item.chunkId === 'string' ? item.chunkId : null,
      start: round(start, 3),
      end: round(end, 3),
      type: CHUNK_TYPES.includes(item.type) ? item.type : 'other',
      text: String(item.text ?? '').slice(0, 4000),
      fit: Boolean(item.fit) && fitTarget !== null,
      fitTarget,
      fallback: Boolean(item.fallback),
      sourceIndex: Number.isInteger(item.sourceIndex) ? item.sourceIndex : null,
    })
  }
  return items
}

function makeItem({ trackId, chunk, fit, fitTarget, fallback, sourceIndex }) {
  return {
    id: crypto.randomUUID(),
    trackId,
    chunkId: chunk.id,
    start: chunk.start,
    end: chunk.end,
    type: chunk.type,
    text: chunk.text || '',
    fit,
    fitTarget,
    fallback,
    sourceIndex,
  }
}

/**
 * Build the output sequence.
 *  - replace: source order, replacing selected chunk types with replacement chunks
 *  - source:  source order only
 *  - types:   only the requested chunk types; replace types still come from the replacement
 *  - clear:   empty sequence
 */
export function generateOutput(project, { mode = 'replace', types = null } = {}) {
  if (mode === 'clear') return { items: [], mappings: {}, types: null, fallbackCount: 0 }

  const source = project.tracks.find((t) => t.role === 'source')
  if (!source) throw httpError(400, 'Add a source track before building a sequence')
  const replacement = project.tracks.find((t) => t.role === 'replacement')

  if (mode === 'types' && (!Array.isArray(types) || types.length === 0)) {
    throw httpError(400, 'Choose at least one chunk type')
  }

  const replaceTypes = new Set(project.settings.replaceTypes?.length ? project.settings.replaceTypes : ['verse'])
  const mappings = { ...project.mappings }
  const used = new Set()
  const cursor = new Map()
  const pools = new Map()

  if (replacement) {
    for (const chunk of [...replacement.chunks].sort((a, b) => a.start - b.start)) {
      if (!chunk.enabled) continue
      if (!pools.has(chunk.type)) pools.set(chunk.type, [])
      pools.get(chunk.type).push(chunk)
    }
  }

  const takeNext = (type) => {
    const pool = pools.get(type) || []
    let i = cursor.get(type) || 0
    while (i < pool.length && used.has(pool[i].id)) i++
    const target = pool[i] || null
    if (target) {
      cursor.set(type, i + 1)
      used.add(target.id)
    }
    return target
  }

  const items = []
  let fallbackCount = 0
  const sourceChunks = [...source.chunks].sort((a, b) => a.start - b.start).filter((c) => c.enabled)

  sourceChunks.forEach((chunk, sourceIndex) => {
    if (mode === 'types' && !types.includes(chunk.type)) return

    let trackId = source.id
    let chosen = chunk
    let fit = false
    let fitTarget = null
    let fallback = false

    if (mode !== 'source' && replacement && replaceTypes.has(chunk.type)) {
      let target = null
      const mappedId = mappings[chunk.id]
      if (mappedId) {
        target = replacement.chunks.find((c) => c.id === mappedId && c.enabled && c.type === chunk.type) || null
      }
      if (!target) target = takeNext(chunk.type)

      if (target) {
        mappings[chunk.id] = target.id
        used.add(target.id)
        trackId = replacement.id
        chosen = target
        if (project.settings.defaultFit) {
          fit = true
          fitTarget = round(chunk.end - chunk.start, 3)
        }
      } else {
        fallback = true
        fallbackCount += 1
      }
    }

    items.push(makeItem({ trackId, chunk: chosen, fit, fitTarget, fallback, sourceIndex }))
  })

  return { items, mappings, types: mode === 'types' ? types : null, fallbackCount }
}

export function applyOutput(project, { items, mode = null, types = null, mappings = null, fallbackCount = 0 }) {
  project.output = {
    items,
    mode,
    types,
    createdAt: nowIso(),
    stale: false,
    fallbackCount,
  }
  if (mappings) project.mappings = mappings
}

export function decorateProject(project) {
  project.settings = { ...DEFAULT_SETTINGS, ...(project.settings || {}) }
  if (typeof project.settings.buildTemplate !== 'string' || !project.settings.buildTemplate.trim()) {
    project.settings.buildTemplate = DEFAULT_SETTINGS.buildTemplate
  }
  const latestTrack = project.tracks.reduce((max, track) => ((track.updatedAt || '') > max ? track.updatedAt : max), '')
  const output = project.output || { items: [], createdAt: null }
  project.output = output
  output.stale = Boolean(output.createdAt && latestTrack && latestTrack > output.createdAt)
  return project
}

export function setTrackUpdated(track) {
  track.updatedAt = nowIso()
}

export function outputDuration(items) {
  return round(
    items.reduce((sum, item) => sum + (item.fit && item.fitTarget ? item.fitTarget : item.end - item.start), 0),
    3,
  )
}
