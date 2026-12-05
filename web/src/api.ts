import type {
  Build,
  Chunk,
  ChunkType,
  Job,
  OutputItem,
  PeaksData,
  Project,
  ProjectSummary,
} from './types'

const BASE = '/api'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(BASE + path, init)
  const text = await res.text()
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${res.status})`
    throw new Error(message)
  }
  return data as T
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
}

export const api = {
  listProjects: () => request<{ projects: ProjectSummary[] }>('/projects'),
  createProject: (name: string) => request<Project>('/projects', jsonInit('POST', { name })),
  getProject: (id: string) => request<Project>(`/projects/${id}`),
  patchProject: (id: string, patch: Record<string, unknown>) =>
    request<Project>(`/projects/${id}`, jsonInit('PATCH', patch)),
  deleteProject: (id: string) => request<{ ok: true }>(`/projects/${id}`, jsonInit('DELETE')),

  addTrackFromPath: (
    id: string,
    body: { path: string; role: string; variant: string; label: string; notes: string },
  ) => request<Project>(`/projects/${id}/tracks/from-path`, jsonInit('POST', body)),
  addTrackUpload: (id: string, form: FormData) =>
    request<Project>(`/projects/${id}/tracks`, { method: 'POST', body: form }),
  patchTrack: (id: string, trackId: string, patch: Record<string, unknown>) =>
    request<Project>(`/projects/${id}/tracks/${trackId}`, jsonInit('PATCH', patch)),
  deleteTrack: (id: string, trackId: string) =>
    request<Project>(`/projects/${id}/tracks/${trackId}`, jsonInit('DELETE')),

  getPeaks: (id: string, trackId: string) =>
    request<PeaksData>(`/projects/${id}/tracks/${trackId}/peaks`),
  putChunks: (id: string, trackId: string, chunks: Chunk[]) =>
    request<Project>(`/projects/${id}/tracks/${trackId}/chunks`, jsonInit('PUT', { chunks })),
  importTranscript: (id: string, trackId: string, file: File, type: ChunkType, preserveTypes = false) => {
    const form = new FormData()
    form.append('file', file)
    form.append('type', type)
    form.append('preserveTypes', preserveTypes ? 'true' : 'false')
    return request<Project>(`/projects/${id}/tracks/${trackId}/transcript`, {
      method: 'POST',
      body: form,
    })
  },
  applyTranscript: (id: string, trackId: string, type: ChunkType, preserveTypes = true) =>
    request<Project>(
      `/projects/${id}/tracks/${trackId}/transcript/apply`,
      jsonInit('POST', { type, preserveTypes }),
    ),
  regeneratePeaks: (id: string, trackId: string) =>
    request<PeaksData & { project: Project }>(`/projects/${id}/tracks/${trackId}/peaks`, jsonInit('POST', {})),
  silenceSplit: (
    id: string,
    trackId: string,
    body: { thresholdDb: number; minSilence: number; type: ChunkType },
  ) => request<Project>(`/projects/${id}/tracks/${trackId}/silence`, jsonInit('POST', body)),

  autoOutput: (id: string, body: { mode: string; types?: ChunkType[] }) =>
    request<Project>(`/projects/${id}/output/auto`, jsonInit('POST', body)),
  putOutput: (id: string, items: OutputItem[]) =>
    request<Project>(`/projects/${id}/output`, jsonInit('PUT', { items })),
  clearOutput: (id: string) => request<Project>(`/projects/${id}/output`, jsonInit('DELETE')),
  putMappings: (id: string, mappings: Record<string, string>) =>
    request<Project>(`/projects/${id}/mappings`, jsonInit('PUT', { mappings })),

  build: (
    id: string,
    body: {
      fileName: string
      bitrate: number
      exportMode: 'single' | 'types' | 'grouped'
      template?: string
      versesPerFile?: number
      includeIntro?: 'first' | 'all' | 'none'
      includeOutro?: 'last' | 'all' | 'none'
      includeTafsir?: boolean
    },
  ) => request<{ jobId: string }>(`/projects/${id}/build`, jsonInit('POST', body)),
  deleteBuild: (id: string, buildId: string) =>
    request<Project>(`/projects/${id}/builds/${buildId}`, jsonInit('DELETE')),

  getJob: (jobId: string) => request<Job>(`/jobs/${jobId}`),
}

export function buildDownloadUrl(projectId: string, build: Build): string {
  return `${BASE}/projects/${projectId}/builds/${build.id}/download`
}

export function trackAudioUrl(projectId: string, trackId: string): string {
  return `${BASE}/projects/${projectId}/tracks/${trackId}/audio`
}

/** Follow a job over SSE and resolve with its result once it finishes. */
export function watchJob(jobId: string, onUpdate: (job: Job) => void): Promise<Job['result']> {
  return new Promise((resolve, reject) => {
    let settled = false
    const source = new EventSource(`${BASE}/jobs/${jobId}/events`)

    const finish = (action: () => void) => {
      if (settled) return
      settled = true
      source.close()
      action()
    }

    source.onmessage = (event) => {
      try {
        const job = JSON.parse(event.data) as Job
        onUpdate(job)
        if (job.status === 'done') finish(() => resolve(job.result))
        else if (job.status === 'error') finish(() => reject(new Error(job.error || 'Job failed')))
      } catch {
        // ignore malformed events
      }
    }

    source.onerror = async () => {
      if (settled) return
      try {
        const job = await api.getJob(jobId)
        onUpdate(job)
        if (job.status === 'done') finish(() => resolve(job.result))
        else if (job.status === 'error') finish(() => reject(new Error(job.error || 'Job failed')))
        else finish(() => reject(new Error('Lost connection to the job')))
      } catch (err) {
        finish(() => reject(err instanceof Error ? err : new Error(String(err))))
      }
    }
  })
}
