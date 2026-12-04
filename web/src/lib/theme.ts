import type { ChunkType } from '../types'

export const CHUNK_TYPES: ChunkType[] = ['verse', 'tafsir', 'intro', 'outro', 'other']

export const TYPE_META: Record<ChunkType, { label: string; color: string; soft: string; deep: string }> = {
  verse: { label: 'Verse', color: '#d2a13f', soft: 'rgba(210, 161, 63, 0.16)', deep: '#5a4318' },
  tafsir: { label: 'Tafsir', color: '#c06a4a', soft: 'rgba(192, 106, 74, 0.16)', deep: '#5a2f22' },
  intro: { label: 'Intro', color: '#6f8fbd', soft: 'rgba(111, 143, 189, 0.16)', deep: '#2d3d55' },
  outro: { label: 'Outro', color: '#a279b0', soft: 'rgba(162, 121, 176, 0.16)', deep: '#472f4e' },
  other: { label: 'Other', color: '#8f8d88', soft: 'rgba(143, 141, 136, 0.14)', deep: '#3a3936' },
}

export const TYPE_ORDER: ChunkType[] = CHUNK_TYPES
