import type { Project } from '../types'

export const DEFAULT_BUILD_TEMPLATE =
  '{date}-{project_name}-{replacement_variant}-{replacement_label}'

export const BUILD_TOKENS = [
  { token: '{date}', label: 'date' },
  { token: '{time}', label: 'time' },
  { token: '{project_name}', label: 'project name' },
  { token: '{source_variant}', label: 'source variant' },
  { token: '{source_label}', label: 'source label' },
  { token: '{replacement_variant}', label: 'replacement variant' },
  { token: '{replacement_label}', label: 'replacement label' },
  { token: '{type}', label: 'chunk type' },
  { token: '{bitrate}', label: 'bitrate' },
] as const

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

export function slugifyBuildName(value: string): string {
  const slug = String(value || '')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  return (slug || 'build').slice(0, 90)
}

/** Render the build file name template using the same tokens as the server. */
export function renderBuildName(
  template: string,
  project: Project,
  { type = null, bitrate = 192 }: { type?: string | null; bitrate?: number } = {},
): string {
  const now = new Date()
  const source = project.tracks.find((track) => track.role === 'source')
  const replacement = project.tracks.find((track) => track.role === 'replacement')
  const values: Record<string, string> = {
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
  const rendered = String(template || DEFAULT_BUILD_TEMPLATE).replace(/\{([a-z_]+)\}/gi, (match, key) => {
    const value = values[String(key).toLowerCase()]
    return value == null ? match : value
  })
  return slugifyBuildName(rendered)
}
