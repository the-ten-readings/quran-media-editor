import express from 'express'
import multer from 'multer'
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import {
  AUDIO_EXT,
  BUILDS_DIR,
  CHUNK_TYPES,
  DEFAULT_BUILD_TEMPLATE,
  TMP_DIR,
} from './config.js'
import {
  audioDir,
  createProject,
  deleteProject,
  listProjects,
  peaksPath,
  readProject,
  removeTrackFiles,
  trackFilePath,
  updateProject,
} from './store.js'
import {
  applyOutput,
  decorateProject,
  generateOutput,
  sanitizeChunks,
  sanitizeOutputItems,
  setTrackUpdated,
} from './domain.js'
import { chunksFromSilence, cuesToChunks, parseTranscript } from './transcript.js'
import { computePeaks, detectSilence, ensureSeekablePlayback, measureLoudness, pathExists, probeAudio } from './media.js'
import { renderItems } from './render.js'
import { createJob, getJob, projectBusy, publicJob, streamJob } from './jobs.js'
import {
  asyncRoute,
  clamp,
  decodeUploadName,
  httpError,
  nowIso,
  round,
  slugify,
} from './util.js'

const router = express.Router()

const audioUpload = multer({
  dest: TMP_DIR,
  limits: { fileSize: 4 * 1024 * 1024 * 1024 },
})
const textUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
})

function decorate(project) {
  decorateProject(project)
  const busy = projectBusy(project.id)
  project.activeJob = busy ? { id: busy.id, kind: busy.kind, status: busy.status } : null
  return project
}

function trackMap(project) {
  const map = {}
  for (const track of project.tracks) {
    map[track.id] = { ...track, filePath: trackFilePath(project.id, track) }
  }
  return map
}

const DRIFT_PRONE_EXT = new Set(['.mp3', '.aac', '.mp2', '.mpeg'])

function playbackFilePath(projectId, trackId) {
  return path.join(audioDir(projectId), `playback-${trackId}.m4a`)
}

async function resolvePlaybackFile(projectId, track) {
  const rawFile = trackFilePath(projectId, track)
  const ext = path.extname(track.storedName || rawFile).toLowerCase()
  if (!DRIFT_PRONE_EXT.has(ext)) return rawFile
  const m4a = playbackFilePath(projectId, track.id)
  if (!(await pathExists(m4a))) {
    await ensureSeekablePlayback(rawFile, m4a)
  }
  return m4a
}

function getTrack(project, trackId) {
  const track = project.tracks.find((t) => t.id === trackId)
  if (!track) throw httpError(404, 'Track not found')
  return track
}

function pad2(value) {
  return String(value).padStart(2, '0')
}

/** Render the configurable build file name template. */
function renderBuildName(template, project, { type = null, bitrate = 192 } = {}) {
  const now = new Date()
  const source = project.tracks.find((t) => t.role === 'source')
  const replacement = project.tracks.find((t) => t.role === 'replacement')
  const values = {
    date: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`,
    time: `${pad2(now.getHours())}-${pad2(now.getMinutes())}-${pad2(now.getSeconds())}`,
    project_name: project.name || 'project',
    project: project.name || 'project',
    source_variant: source?.variant || 'source',
    source_label: source?.label || 'source',
    replacement_variant: replacement?.variant || 'replacement',
    replacement_label: replacement?.label || 'replacement',
    type: type || 'all',
    bitrate: `${bitrate}k`,
  }
  const raw = String(template || DEFAULT_BUILD_TEMPLATE)
  const rendered = raw.replace(/\{([a-z_]+)\}/gi, (match, key) => {
    const value = values[String(key).toLowerCase()]
    return value == null ? match : value
  })
  return slugify(rendered, 'build')
}

async function uniqueBuildName(name) {
  const ext = path.extname(name)
  const base = name.slice(0, name.length - ext.length)
  let candidate = name
  let counter = 2
  while (await pathExists(path.join(BUILDS_DIR, candidate))) {
    candidate = `${base}-${counter}${ext}`
    counter += 1
  }
  return candidate
}

async function processAndAddTrack({
  projectId,
  role,
  variant,
  label,
  notes,
  originalName,
  size,
  tempPath,
  sourcePath,
}) {
  if (!['source', 'replacement'].includes(role)) throw httpError(400, 'role must be source or replacement')
  const project = await readProject(projectId)
  if (project.tracks.some((t) => t.role === role)) {
    throw httpError(409, `A ${role} track already exists. Delete it first.`)
  }

  const ext = path.extname(originalName).toLowerCase()
  if (!AUDIO_EXT.has(ext)) throw httpError(400, `Unsupported audio type: ${ext || 'unknown'}`)

  await fs.mkdir(audioDir(projectId), { recursive: true })
  const trackId = crypto.randomUUID()
  const storedName = `${role}-${trackId}${ext}`
  const dest = path.join(audioDir(projectId), storedName)

  if (tempPath) await fs.rename(tempPath, dest)
  else await fs.copyFile(sourcePath, dest)

  try {
    const info = await probeAudio(dest)
    const playbackFile = DRIFT_PRONE_EXT.has(ext)
      ? await ensureSeekablePlayback(dest, playbackFilePath(projectId, trackId))
      : dest
    const [gainDb, peaks] = await Promise.all([
      measureLoudness(dest).catch(() => 0),
      computePeaks(playbackFile, info.duration),
    ])
    await fs.writeFile(peaksPath(projectId, trackId), JSON.stringify(peaks))

    const track = {
      id: trackId,
      role,
      label: String(label || (role === 'source' ? 'Source' : 'Replacement')).slice(0, 200),
      variant: String(variant || '').slice(0, 200),
      notes: String(notes || '').slice(0, 2000),
      filename: originalName.slice(0, 500),
      storedName,
      duration: peaks.duration || info.duration,
      sampleRate: info.sampleRate,
      channels: info.channels,
      codec: info.codec,
      size: Number(size) || 0,
      gainDb,
      hasPeaks: true,
      chunks: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }

    return await updateProject(projectId, (p) => {
      if (p.tracks.some((t) => t.role === role)) {
        throw httpError(409, `A ${role} track already exists. Delete it first.`)
      }
      p.tracks.push(track)
    })
  } catch (err) {
    await fs.rm(dest, { force: true }).catch(() => {})
    await fs.rm(playbackFilePath(projectId, trackId), { force: true }).catch(() => {})
    await fs.rm(peaksPath(projectId, trackId), { force: true }).catch(() => {})
    throw err
  }
}

/* ------------------------------------------------------------------ projects */

router.get('/health', (req, res) => res.json({ ok: true }))

router.get(
  '/projects',
  asyncRoute(async (req, res) => {
    res.json({ projects: await listProjects() })
  }),
)

router.post(
  '/projects',
  asyncRoute(async (req, res) => {
    const project = await createProject(req.body?.name)
    res.status(201).json(decorate(project))
  }),
)

router.get(
  '/projects/:id',
  asyncRoute(async (req, res) => {
    res.json(decorate(await readProject(req.params.id)))
  }),
)

router.patch(
  '/projects/:id',
  asyncRoute(async (req, res) => {
    const patch = req.body || {}
    const updated = await updateProject(req.params.id, (project) => {
      if (typeof patch.name === 'string' && patch.name.trim()) project.name = patch.name.trim().slice(0, 200)
      if (typeof patch.description === 'string') project.description = patch.description.slice(0, 2000)
      if (patch.settings && typeof patch.settings === 'object') {
        const s = patch.settings
        if (Array.isArray(s.replaceTypes)) {
          project.settings.replaceTypes = s.replaceTypes.filter((t) => CHUNK_TYPES.includes(t))
        }
        if (typeof s.defaultFit === 'boolean') project.settings.defaultFit = s.defaultFit
        if (Number.isFinite(Number(s.fadeMs))) project.settings.fadeMs = clamp(Number(s.fadeMs), 0, 200)
        if (Number.isFinite(Number(s.buildBitrate))) {
          project.settings.buildBitrate = clamp(Number(s.buildBitrate), 64, 320)
        }
        if (typeof s.buildTemplate === 'string') {
          project.settings.buildTemplate = s.buildTemplate.trim().slice(0, 300) || DEFAULT_BUILD_TEMPLATE
        }
      }
    })
    res.json(decorate(updated))
  }),
)

router.delete(
  '/projects/:id',
  asyncRoute(async (req, res) => {
    await deleteProject(req.params.id)
    res.json({ ok: true })
  }),
)

/* -------------------------------------------------------------------- tracks */

router.post(
  '/projects/:id/tracks',
  audioUpload.single('file'),
  asyncRoute(async (req, res) => {
    if (!req.file) throw httpError(400, 'No audio file uploaded')
    try {
      const updated = await processAndAddTrack({
        projectId: req.params.id,
        role: String(req.body.role || 'source'),
        variant: req.body.variant || '',
        label: req.body.label || '',
        notes: req.body.notes || '',
        originalName: decodeUploadName(req.file.originalname),
        size: req.file.size,
        tempPath: req.file.path,
      })
      res.status(201).json(decorate(updated))
    } catch (err) {
      await fs.rm(req.file.path, { force: true }).catch(() => {})
      throw err
    }
  }),
)

router.post(
  '/projects/:id/tracks/from-path',
  asyncRoute(async (req, res) => {
    const sourcePath = String(req.body?.path || '').trim()
    if (!sourcePath) throw httpError(400, 'A file path is required')
    const abs = path.resolve(sourcePath)
    const stat = await fs.stat(abs).catch(() => null)
    if (!stat?.isFile()) throw httpError(400, 'No file found at that path')
    if (!AUDIO_EXT.has(path.extname(abs).toLowerCase())) throw httpError(400, 'That file is not a supported audio file')

    const updated = await processAndAddTrack({
      projectId: req.params.id,
      role: String(req.body.role || 'source'),
      variant: req.body.variant || '',
      label: req.body.label || '',
      notes: req.body.notes || '',
      originalName: path.basename(abs),
      size: stat.size,
      sourcePath: abs,
    })
    res.status(201).json(decorate(updated))
  }),
)

router.patch(
  '/projects/:id/tracks/:trackId',
  asyncRoute(async (req, res) => {
    const patch = req.body || {}
    const updated = await updateProject(req.params.id, (project) => {
      const track = getTrack(project, req.params.trackId)
      if (typeof patch.label === 'string') track.label = patch.label.slice(0, 200)
      if (typeof patch.variant === 'string') track.variant = patch.variant.slice(0, 200)
      if (typeof patch.notes === 'string') track.notes = patch.notes.slice(0, 2000)
      setTrackUpdated(track)
    })
    res.json(decorate(updated))
  }),
)

router.delete(
  '/projects/:id/tracks/:trackId',
  asyncRoute(async (req, res) => {
    const { id, trackId } = req.params
    const removed = await updateProject(id, (project) => {
      const track = getTrack(project, trackId)
      const chunkIds = new Set(track.chunks.map((c) => c.id))
      project.tracks = project.tracks.filter((t) => t.id !== trackId)
      project.output.items = (project.output.items || []).filter((item) => item.trackId !== trackId)
      for (const [sourceChunk, replacementChunk] of Object.entries(project.mappings)) {
        if (chunkIds.has(sourceChunk) || chunkIds.has(replacementChunk)) delete project.mappings[sourceChunk]
      }
      return track
    })
    await removeTrackFiles(id, removed)
    await fs.rm(playbackFilePath(id, removed.id), { force: true }).catch(() => {})
    res.json(decorate(await readProject(id)))
  }),
)

router.get(
  '/projects/:id/tracks/:trackId/audio',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const track = getTrack(project, req.params.trackId)
    const audioFile = await resolvePlaybackFile(project.id, track)
    res.set('Cache-Control', 'no-cache')
    res.sendFile(audioFile)
  }),
)

router.get(
  '/projects/:id/tracks/:trackId/peaks',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const track = getTrack(project, req.params.trackId)
    const file = peaksPath(project.id, track.id)
    if (!(await pathExists(file))) throw httpError(404, 'Peaks not found for this track')
    res.json(JSON.parse(await fs.readFile(file, 'utf8')))
  }),
)

router.post(
  '/projects/:id/tracks/:trackId/peaks',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const track = getTrack(project, req.params.trackId)
    const file = await resolvePlaybackFile(project.id, track)
    const info = await probeAudio(file)
    const peaks = await computePeaks(file, info.duration)
    await fs.writeFile(peaksPath(project.id, track.id), JSON.stringify(peaks))
    const updated = await updateProject(project.id, (p) => {
      const t = getTrack(p, track.id)
      t.duration = peaks.duration || info.duration
      t.hasPeaks = true
      setTrackUpdated(t)
    })
    res.json({ ...peaks, project: decorate(updated) })
  }),
)

/* -------------------------------------------------------------------- chunks */

router.put(
  '/projects/:id/tracks/:trackId/chunks',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const track = getTrack(project, req.params.trackId)
    const chunks = sanitizeChunks(req.body?.chunks, track.duration)
    const updated = await updateProject(req.params.id, (p) => {
      const t = getTrack(p, req.params.trackId)
      t.chunks = chunks
      setTrackUpdated(t)
    })
    res.json(decorate(updated))
  }),
)

router.post(
  '/projects/:id/tracks/:trackId/transcript',
  textUpload.single('file'),
  asyncRoute(async (req, res) => {
    if (!req.file) throw httpError(400, 'No transcript file uploaded')
    const project = await readProject(req.params.id)
    const track = getTrack(project, req.params.trackId)
    const type = CHUNK_TYPES.includes(req.body?.type) ? req.body.type : 'other'
    const fileName = decodeUploadName(req.file.originalname)
    const text = req.file.buffer.toString('utf8')
    const cues = parseTranscript(text, fileName, track.duration)
    if (!cues.length) throw httpError(400, 'No timed cues found in that transcript')

    const preserveTypes = req.body?.preserveTypes === 'true' || req.body?.preserveTypes === true
    const chunks = cuesToChunks(cues, track.duration, type, track.chunks, { preserveTypes })
    const updated = await updateProject(req.params.id, (p) => {
      const t = getTrack(p, req.params.trackId)
      t.transcript = {
        fileName,
        importedAt: nowIso(),
        cues: cues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text })),
      }
      t.chunks = chunks
      setTrackUpdated(t)
    })
    res.json(decorate(updated))
  }),
)

router.post(
  '/projects/:id/tracks/:trackId/transcript/apply',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const track = getTrack(project, req.params.trackId)
    const cues = Array.isArray(track.transcript?.cues) ? track.transcript.cues : []
    if (!cues.length) throw httpError(404, 'No saved transcript for this track. Import one first.')
    const type = CHUNK_TYPES.includes(req.body?.type) ? req.body.type : 'other'
    const preserveTypes = req.body?.preserveTypes !== false
    const chunks = cuesToChunks(cues, track.duration, type, track.chunks, { preserveTypes })
    if (!chunks.length) throw httpError(422, 'The saved transcript has no usable cues.')

    const updated = await updateProject(req.params.id, (p) => {
      const t = getTrack(p, req.params.trackId)
      t.chunks = chunks
      setTrackUpdated(t)
    })
    res.json(decorate(updated))
  }),
)

router.post(
  '/projects/:id/tracks/:trackId/silence',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const track = getTrack(project, req.params.trackId)
    const thresholdDb = clamp(Number(req.body?.thresholdDb ?? -35), -80, -5)
    const minSilence = clamp(Number(req.body?.minSilence ?? 0.6), 0.1, 30)
    const type = CHUNK_TYPES.includes(req.body?.type) ? req.body.type : 'other'

    const silences = await detectSilence(trackFilePath(project.id, track), { thresholdDb, minSilence })
    const chunks = chunksFromSilence(track.duration, silences, type)
    if (chunks.length < 2) throw httpError(422, 'No usable pauses found. Try a higher threshold or shorter minimum pause.')

    const updated = await updateProject(req.params.id, (p) => {
      const t = getTrack(p, req.params.trackId)
      t.chunks = chunks
      setTrackUpdated(t)
    })
    res.json(decorate(updated))
  }),
)

/* -------------------------------------------------------------------- output */

router.post(
  '/projects/:id/output/auto',
  asyncRoute(async (req, res) => {
    const modes = new Set(['replace', 'source', 'types', 'clear'])
    const mode = modes.has(req.body?.mode) ? req.body.mode : 'replace'
    const types = Array.isArray(req.body?.types) ? req.body.types.filter((t) => CHUNK_TYPES.includes(t)) : null

    const updated = await updateProject(req.params.id, (project) => {
      const result = generateOutput(project, { mode, types })
      applyOutput(project, {
        items: result.items,
        mode,
        types: result.types,
        mappings: result.mappings,
        fallbackCount: result.fallbackCount,
      })
    })
    res.json(decorate(updated))
  }),
)

router.put(
  '/projects/:id/output',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const items = sanitizeOutputItems(req.body?.items, project)
    const updated = await updateProject(req.params.id, (p) => {
      applyOutput(p, {
        items,
        mode: 'custom',
        types: null,
        mappings: null,
        fallbackCount: items.filter((i) => i.fallback).length,
      })
    })
    res.json(decorate(updated))
  }),
)

router.delete(
  '/projects/:id/output',
  asyncRoute(async (req, res) => {
    const updated = await updateProject(req.params.id, (project) => {
      applyOutput(project, { items: [], mode: null, types: null, mappings: null, fallbackCount: 0 })
    })
    res.json(decorate(updated))
  }),
)

router.put(
  '/projects/:id/mappings',
  asyncRoute(async (req, res) => {
    const input = req.body?.mappings
    if (!input || typeof input !== 'object') throw httpError(400, 'mappings must be an object')
    const updated = await updateProject(req.params.id, (project) => {
      const replacement = project.tracks.find((t) => t.role === 'replacement')
      const valid = new Set((replacement?.chunks || []).map((c) => c.id))
      const mappings = {}
      for (const [key, value] of Object.entries(input)) {
        if (typeof key === 'string' && typeof value === 'string' && valid.has(value)) mappings[key] = value
      }
      project.mappings = mappings
    })
    res.json(decorate(updated))
  }),
)

/* --------------------------------------------------------------------- build */

router.post(
  '/projects/:id/build',
  asyncRoute(async (req, res) => {
    const project = decorateProject(await readProject(req.params.id))
    const items = project.output.items || []
    if (!items.length) throw httpError(400, 'The output sequence is empty')

    const bitrate = clamp(Number(req.body?.bitrate || project.settings.buildBitrate || 192), 64, 320)
    const exportMode =
      req.body?.exportMode === 'types'
        ? 'types'
        : req.body?.exportMode === 'grouped'
          ? 'grouped'
          : 'single'
    const versesPerFile = clamp(Number(req.body?.versesPerFile || 10), 1, 500)
    const includeIntro = ['first', 'all', 'none'].includes(req.body?.includeIntro)
      ? req.body.includeIntro
      : 'first'
    const includeOutro = ['last', 'all', 'none'].includes(req.body?.includeOutro)
      ? req.body.includeOutro
      : 'last'
    const includeTafsir = req.body?.includeTafsir !== false
    const template =
      typeof req.body?.template === 'string' && req.body.template.trim()
        ? req.body.template.trim()
        : project.settings.buildTemplate || DEFAULT_BUILD_TEMPLATE
    const manualName = typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : ''
    const settingsFade = project.settings.fadeMs
    const tracks = trackMap(project)

    const grouped = new Map()
    if (exportMode === 'types') {
      for (const item of items) {
        if (!grouped.has(item.type)) grouped.set(item.type, [])
        grouped.get(item.type).push(item)
      }
    } else if (exportMode === 'grouped') {
      const intros = items.filter((item) => item.type === 'intro')
      const outros = items.filter((item) => item.type === 'outro')
      const leading = []
      const units = []
      for (const item of items) {
        if (item.type === 'intro' || item.type === 'outro') continue
        if (item.type === 'verse') {
          units.push([item])
        } else if (item.type === 'tafsir' && !includeTafsir) {
          continue
        } else if (units.length > 0) {
          units[units.length - 1].push(item)
        } else {
          leading.push(item)
        }
      }
      if (units.length === 0) {
        grouped.set('part-01', items)
      } else {
        const totalParts = Math.ceil(units.length / versesPerFile)
        for (let part = 0; part < totalParts; part++) {
          const startIdx = part * versesPerFile
          const endIdx = Math.min(units.length, startIdx + versesPerFile)
          const slice = units.slice(startIdx, endIdx).flat()
          const partItems = []
          if (includeIntro === 'all' || (includeIntro === 'first' && part === 0)) {
            partItems.push(...intros)
          }
          if (part === 0 && leading.length) partItems.push(...leading)
          partItems.push(...slice)
          if (includeOutro === 'all' || (includeOutro === 'last' && part === totalParts - 1)) {
            partItems.push(...outros)
          }
          if (partItems.length > 0) {
            const label = `part-${pad2(part + 1)}-v${startIdx + 1}-${endIdx}`
            grouped.set(label, partItems)
          }
        }
      }
    } else {
      grouped.set('all', items)
    }

    const job = createJob({
      projectId: project.id,
      kind: 'build',
      run: async ({ onProgress }) => {
        const builds = []
        const groups = [...grouped.entries()]
        for (let index = 0; index < groups.length; index++) {
          const [type, list] = groups[index]
          const rendered = manualName
            ? slugify(manualName, 'build')
            : renderBuildName(template, project, { type, bitrate })
          const needsTypeSuffix =
            (exportMode === 'types' || exportMode === 'grouped') &&
            (manualName || !/\{type\}/i.test(template))
          const baseName = needsTypeSuffix ? `${rendered}-${type}` : rendered
          const fileName = await uniqueBuildName(`${baseName}.mp3`)
          const outFile = path.join(BUILDS_DIR, fileName)
          const result = await renderItems({
            items: list,
            tracksById: tracks,
            outFile,
            bitrate,
            fadeMs: settingsFade,
            tmpDir: path.join(TMP_DIR, `build-${project.id}-${Date.now()}-${index}`),
            onProgress: (update) =>
              onProgress({
                ...update,
                phase: exportMode !== 'single' ? `${type} · ${update.phase}` : update.phase,
                progress: (index + (update.progress || 0)) / groups.length,
              }),
          })
          const stat = await fs.stat(outFile)
          builds.push({
            id: crypto.randomUUID(),
            fileName,
            path: outFile,
            size: stat.size,
            duration: result.duration,
            bitrate,
            segments: result.segments,
            type: exportMode === 'types' ? type : null,
            createdAt: nowIso(),
          })
        }
        await updateProject(project.id, (p) => {
          p.builds = [...builds, ...(p.builds || [])]
        })
        return { builds }
      },
    })
    res.status(202).json({ jobId: job.id })
  }),
)

router.get(
  '/projects/:id/builds',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    res.json({ builds: project.builds || [] })
  }),
)

router.get(
  '/projects/:id/builds/:buildId/download',
  asyncRoute(async (req, res) => {
    const project = await readProject(req.params.id)
    const build = (project.builds || []).find((b) => b.id === req.params.buildId)
    if (!build) throw httpError(404, 'Build not found')
    const abs = path.resolve(build.path)
    if (!abs.startsWith(path.resolve(BUILDS_DIR) + path.sep)) throw httpError(400, 'Invalid build path')
    if (!(await pathExists(abs))) throw httpError(404, 'Build file is missing')
    res.download(abs, build.fileName)
  }),
)

router.delete(
  '/projects/:id/builds/:buildId',
  asyncRoute(async (req, res) => {
    const { id, buildId } = req.params
    const removed = await updateProject(id, (project) => {
      const build = (project.builds || []).find((b) => b.id === buildId)
      if (!build) throw httpError(404, 'Build not found')
      project.builds = project.builds.filter((b) => b.id !== buildId)
      return build
    })
    const abs = path.resolve(removed.path)
    if (abs.startsWith(path.resolve(BUILDS_DIR) + path.sep)) {
      await fs.rm(abs, { force: true }).catch(() => {})
    }
    res.json(decorate(await readProject(id)))
  }),
)

/* ---------------------------------------------------------------------- jobs */

router.get('/jobs/:jobId', (req, res) => {
  res.json(publicJob(getJob(req.params.jobId)))
})

router.get('/jobs/:jobId/events', (req, res) => {
  streamJob(getJob(req.params.jobId), req, res)
})

export default router
