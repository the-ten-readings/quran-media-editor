export const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d

export const clamp = (n, min, max) => Math.min(max, Math.max(min, n))

export function httpError(status, message) {
  const err = new Error(message)
  err.status = status
  return err
}

export function asyncRoute(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next)
}

export function sanitizeFilename(name, fallback = 'audio') {
  const base = String(name || '')
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return base || fallback
}

export function slugify(name, fallback = 'project') {
  const slug = String(name || '')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  return (slug || fallback).slice(0, 90)
}

/** Escape a path for ffmpeg's concat demuxer single-quoted syntax. */
export function escapeConcatPath(p) {
  return String(p).replace(/'/g, "'\\''")
}

/** Multer gives originalname as latin1 on many setups; recover UTF-8 when possible. */
export function decodeUploadName(name) {
  if (!name) return 'audio'
  try {
    const decoded = Buffer.from(name, 'latin1').toString('utf8')
    return decoded.includes('\uFFFD') ? name : decoded
  } catch {
    return name
  }
}

export function nowIso() {
  return new Date().toISOString()
}
