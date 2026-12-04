import crypto from 'node:crypto'
import { httpError, round } from './util.js'

const jobs = new Map()
const activeByProject = new Map()

function isFinished(job) {
  return job.status === 'done' || job.status === 'error'
}

export function publicJob(job) {
  return {
    id: job.id,
    projectId: job.projectId,
    kind: job.kind,
    status: job.status,
    progress: round(job.progress, 4),
    phase: job.phase,
    detail: job.detail,
    error: job.error,
    result: job.result,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt || null,
  }
}

export function getJob(id) {
  const job = jobs.get(id)
  if (!job) throw httpError(404, 'Job not found')
  return job
}

export function projectBusy(projectId) {
  const id = activeByProject.get(projectId)
  if (!id) return null
  const job = jobs.get(id)
  if (!job || isFinished(job)) {
    activeByProject.delete(projectId)
    return null
  }
  return job
}

export function createJob({ projectId, kind, run }) {
  const busy = projectBusy(projectId)
  if (busy) throw httpError(409, `A ${busy.kind} job is already running for this project`)

  const job = {
    id: crypto.randomUUID(),
    projectId,
    kind,
    status: 'queued',
    progress: 0,
    phase: 'Queued',
    detail: '',
    error: null,
    result: null,
    createdAt: new Date().toISOString(),
    finishedAt: null,
    subscribers: new Set(),
    lastEmit: 0,
  }
  jobs.set(job.id, job)
  activeByProject.set(projectId, job.id)

  const emit = (force = false) => {
    const now = Date.now()
    if (!force && now - job.lastEmit < 250) return
    job.lastEmit = now
    const payload = `data: ${JSON.stringify(publicJob(job))}\n\n`
    for (const res of [...job.subscribers]) {
      if (isFinished(job)) {
        res.write(payload)
        res.end()
        job.subscribers.delete(res)
      } else {
        res.write(payload)
      }
    }
  }

  const onProgress = (update) => {
    if (update.phase) job.phase = update.phase
    if (typeof update.progress === 'number') job.progress = update.progress
    if (update.detail !== undefined) job.detail = update.detail
    emit()
  }

  queueMicrotask(async () => {
    job.status = 'running'
    job.phase = 'Starting'
    emit(true)
    try {
      job.result = await run({ onProgress })
      job.status = 'done'
      job.progress = 1
      job.phase = 'Done'
      job.detail = ''
    } catch (err) {
      job.status = 'error'
      job.phase = 'Failed'
      job.error = err?.message || String(err)
    } finally {
      job.finishedAt = new Date().toISOString()
      activeByProject.delete(projectId)
      emit(true)
      setTimeout(() => jobs.delete(job.id), 60 * 60 * 1000).unref?.()
    }
  })

  return job
}

export function streamJob(job, req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write(`data: ${JSON.stringify(publicJob(job))}\n\n`)

  if (isFinished(job)) {
    res.end()
    return
  }

  job.subscribers.add(res)
  const heartbeat = setInterval(() => {
    res.write(': keepalive\n\n')
  }, 15000)
  const cleanup = () => {
    clearInterval(heartbeat)
    job.subscribers.delete(res)
  }
  req.on('close', cleanup)
  res.on('close', cleanup)
}
