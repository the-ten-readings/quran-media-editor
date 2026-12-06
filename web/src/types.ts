export type ChunkType = 'verse' | 'tafsir' | 'intro' | 'outro' | 'other'
export type TrackRole = 'source' | 'replacement'
export type PlayEndMode = 'area' | 'fixed' | 'chunk' | 'track' | 'splitter'

export interface Chunk {
  id: string
  start: number
  end: number
  type: ChunkType
  text: string
  enabled: boolean
}

export interface TranscriptCue {
  start: number
  end: number
  text: string
}

export interface TrackTranscript {
  fileName: string
  importedAt: string
  cues: TranscriptCue[]
}

export interface Track {
  id: string
  role: TrackRole
  label: string
  variant: string
  notes: string
  filename: string
  storedName: string
  duration: number
  sampleRate: number
  channels: number
  codec: string
  size: number
  gainDb: number
  hasPeaks: boolean
  chunks: Chunk[]
  transcript?: TrackTranscript | null
  createdAt: string
  updatedAt: string
}

export interface OutputItem {
  id: string
  trackId: string
  chunkId: string | null
  start: number
  end: number
  type: ChunkType
  text: string
  fit: boolean
  fitTarget: number | null
  fallback: boolean
  sourceIndex: number | null
}

export interface Output {
  items: OutputItem[]
  mode: string | null
  types: ChunkType[] | null
  createdAt: string | null
  stale: boolean
  fallbackCount: number
}

export interface Build {
  id: string
  fileName: string
  path: string
  size: number
  duration: number
  bitrate: number
  segments: number
  type: ChunkType | null
  createdAt: string
}

export interface Settings {
  replaceTypes: ChunkType[]
  defaultFit: boolean
  fadeMs: number
  buildBitrate: number
  buildTemplate: string
}

export interface Project {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  settings: Settings
  tracks: Track[]
  mappings: Record<string, string>
  output: Output
  builds: Build[]
  activeJob?: { id: string; kind: string; status: string } | null
}

export interface ProjectSummary {
  id: string
  name: string
  description: string
  createdAt: string
  updatedAt: string
  tracks: Array<{
    id: string
    role: TrackRole
    label: string
    variant: string
    duration: number
    chunks: number
  }>
  outputItems: number
  builds: number
}

export interface PeaksData {
  peaks: number[]
  peaksPerSecond: number
  duration: number
}

export type JobStatus = 'queued' | 'running' | 'done' | 'error'

export interface Job {
  id: string
  projectId: string
  kind: 'build'
  status: JobStatus
  progress: number
  phase: string
  detail: string
  error: string | null
  result: {
    url?: string
    duration?: number
    segments?: number
    builds?: Build[]
  } | null
  createdAt: string
  finishedAt: string | null
}

export interface ToastMessage {
  id: number
  message: string
  kind: 'info' | 'error' | 'success'
}
