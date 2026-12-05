import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

export const ROOT = path.resolve(here, '../..')
export const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data')
export const PROJECTS_DIR = path.join(DATA_DIR, 'projects')
export const TMP_DIR = path.join(DATA_DIR, 'tmp')
export const BUILDS_DIR = path.join(DATA_DIR, 'builds')

export const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg'
export const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe'

export const PORT = Number(process.env.PORT || 8787)

export const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.webm', '.m4b'])

export const CHUNK_TYPES = ['verse', 'tafsir', 'intro', 'outro', 'other']

export const DEFAULT_BUILD_TEMPLATE =
  '{date}-{project_name}-{replacement_variant}-{replacement_label}'

export const DEFAULT_SETTINGS = {
  replaceTypes: ['verse'],
  defaultFit: true,
  fadeMs: 8,
  buildBitrate: 192,
  buildTemplate: DEFAULT_BUILD_TEMPLATE,
}
