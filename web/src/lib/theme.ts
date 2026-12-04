import type { ChunkType } from '../types'

export const CHUNK_TYPES: ChunkType[] = ['verse', 'tafsir', 'intro', 'outro', 'other']

export const TYPE_META: Record<ChunkType, { label: string; color: string; soft: string; deep: string }> = {
  verse: { label: 'Verse', color: '#72b79c', soft: 'rgba(114, 183, 156, 0.16)', deep: '#2c5648' },
  tafsir: { label: 'Tafsir', color: '#d18a5e', soft: 'rgba(209, 138, 94, 0.16)', deep: '#5a3626' },
  intro: { label: 'Intro', color: '#8fa6d6', soft: 'rgba(143, 166, 214, 0.16)', deep: '#33415e' },
  outro: { label: 'Outro', color: '#bd8bc4', soft: 'rgba(189, 139, 196, 0.16)', deep: '#4f3554' },
  other: { label: 'Other', color: '#8b9a93', soft: 'rgba(139, 154, 147, 0.14)', deep: '#3a4641' },
}

export const TYPE_ORDER: ChunkType[] = CHUNK_TYPES
