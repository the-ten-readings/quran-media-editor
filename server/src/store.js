import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { DEFAULT_SETTINGS, PROJECTS_DIR, TMP_DIR, BUILDS_DIR, PREVIEWS_DIR } from './config.js'
import { httpError, nowIso } from './util.js'

const cache = new Map()
const locks = new Map()
const ID_RE = /^[a-zA-Z0-9_-]{6,80}$/

export function assertId(id) {
  if (!ID_RE.test(String(id || ''))) throw httpError(400, 'Invalid project id')
}

export function projectDir(id) {
  assertId(id)
  return path.join(PROJECTS_DIR, id)
}

export function audioDir(id) {
  return path.join(projectDir(id), 'audio')
}

export function trackFilePath(id, track) {
  return path.join(audioDir(id), track.storedName)
}

export function peaksPath(id, trackId) {
  return path.join(audioDir(id), `${trackId}.peaks.json`)
}

export async function initStore() {
  await fs.mkdir(PROJECTS_DIR, { recursive: true })
  await fs.mkdir(TMP_DIR, { recursive: true })
  await fs.mkdir(BUILDS_DIR, { recursive: true })
  await fs.mkdir(PREVIEWS_DIR, { recursive: true })
}

export function newProject(name) {
  const id = crypto.randomUUID()
  const now = nowIso()
  return {
    id,
    name: (name || '').trim() || 'Untitled project',
    description: '',
    createdAt: now,
    updatedAt: now,
    settings: { ...DEFAULT_SETTINGS },
    tracks: [],
    mappings: {},
    output: { items: [], mode: null, types: null, createdAt: null, stale: false, fallbackCount: 0 },
    builds: [],
  }
}

export async function createProject(name) {
  const project = newProject(name)
  await fs.mkdir(audioDir(project.id), { recursive: true })
  await saveProject(project)
  return project
}

export async function readProject(id) {
  assertId(id)
  if (cache.has(id)) return cache.get(id)
  const file = path.join(projectDir(id), 'project.json')
  let raw
  try {
    raw = await fs.readFile(file, 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') throw httpError(404, 'Project not found')
    throw err
  }
  const project = JSON.parse(raw)
  cache.set(id, project)
  return project
}

export async function saveProject(project) {
  project.updatedAt = nowIso()
  const dir = projectDir(project.id)
  const file = path.join(dir, 'project.json')
  const tmp = `${file}.tmp`
  await fs.writeFile(tmp, JSON.stringify(project))
  await fs.rename(tmp, file)
  cache.set(project.id, project)
  return project
}

/**
 * Serialize read-modify-write operations per project so concurrent requests
 * (autosave + import + build) never clobber each other.
 */
export async function updateProject(id, mutator) {
  const prev = locks.get(id) || Promise.resolve()
  const run = prev
    .catch(() => {})
    .then(async () => {
      const project = structuredClone(await readProject(id))
      const result = await mutator(project)
      await saveProject(project)
      return result === undefined ? project : result
    })
  locks.set(id, run)
  try {
    return await run
  } finally {
    if (locks.get(id) === run) locks.delete(id)
  }
}

export async function listProjects() {
  let entries = []
  try {
    entries = await fs.readdir(PROJECTS_DIR, { withFileTypes: true })
  } catch {
    return []
  }
  const items = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    try {
      const project = await readProject(entry.name)
      items.push({
        id: project.id,
        name: project.name,
        description: project.description,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
        tracks: project.tracks.map((t) => ({
          id: t.id,
          role: t.role,
          label: t.label,
          variant: t.variant,
          duration: t.duration,
          chunks: t.chunks.length,
        })),
        outputItems: project.output?.items?.length || 0,
        builds: project.builds?.length || 0,
      })
    } catch {
      // ignore broken project folders
    }
  }
  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function deleteProject(id) {
  assertId(id)
  await fs.rm(projectDir(id), { recursive: true, force: true })
  cache.delete(id)
  locks.delete(id)
}

export function invalidateProject(id) {
  cache.delete(id)
}

export async function removeTrackFiles(id, track) {
  await fs.rm(path.join(audioDir(id), track.storedName), { force: true }).catch(() => {})
  await fs.rm(peaksPath(id, track.id), { force: true }).catch(() => {})
}
