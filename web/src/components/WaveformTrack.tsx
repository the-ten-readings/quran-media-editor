import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/plugins/regions'
import TimelinePlugin from 'wavesurfer.js/plugins/timeline'
import type { Chunk, PeaksData, PlayEndMode, Track } from '../types'
import { TYPE_META } from '../lib/theme'
import { formatTime } from '../lib/format'
import { useThemeMode } from '../lib/theme-mode'

export interface WaveformApi {
  playRange: (start: number, end: number) => void
  playChunk: (chunkId: string) => void
  getTime: () => number
  setTime: (time: number) => void
  toggle: () => void
  pause: () => void
  isPlaying: () => boolean
  page: (direction: -1 | 1) => void
}

interface Props {
  track: Track
  peaks: PeaksData | null
  audioUrl: string
  chunks: Chunk[]
  selectedId: string | null
  activePlayTrack: string | null
  zoom: number | null
  speed: number
  playingArea: { start: number; end: number } | null
  playEndMode: PlayEndMode
  playFixedSeconds: number
  height?: number
  onSelectChunk: (chunkId: string) => void
  onBoundary: (chunkId: string, side: 'start' | 'end', value: number) => void
  onPlayStart: (trackId: string) => void
  onApi: (trackId: string, api: WaveformApi | null) => void
  onTime: (trackId: string, time: number) => void
  onZoom: (zoom: number | null) => void
  onSplit: () => void
  onSplitAt: (time: number) => void
  onImport: () => void
  onRegeneratePeaks: () => void
  onSpeedChange: (speed: number) => void
  onPlayingAreaChange: (area: { start: number; end: number } | null) => void
  onPlayEndModeChange: (mode: PlayEndMode) => void
  onPlayFixedSecondsChange: (seconds: number) => void
  onClearPlayingArea: () => void
}

const PLAYING_REGION_ID = '__playing_area__'
const SNAP_PREFIX = '__snap__'
const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]

const WAVE_COLORS = {
  dark: { wave: '#3b3a3f', progress: '#c8912f', cursor: '#f2f0ea' },
  light: { wave: '#c9c1b2', progress: '#9c5c2b', cursor: '#1d1b17' },
}

function parseTimeInput(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!trimmed.includes(':')) {
    const num = Number(trimmed)
    return Number.isFinite(num) && num >= 0 ? num : null
  }
  const parts = trimmed.split(':').map((part) => Number(part.trim()))
  if (parts.some((part) => !Number.isFinite(part) || part < 0)) return null
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return null
}

function rgba(hex: string, alpha: number) {
  const value = Number.parseInt(hex.slice(1), 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function wordsOf(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return { first: '', last: '' }
  return { first: words[0], last: words.length > 1 ? words[words.length - 1] : '' }
}

function typeOrdinalAt(chunks: Chunk[], index: number) {
  const type = chunks[index]?.type
  if (!type) return 0
  let count = 0
  for (let cursor = 0; cursor <= index; cursor++) {
    if (chunks[cursor].type === type) count += 1
  }
  return count
}

function buildRegionContent(
  chunk: Chunk,
  index: number,
  typeOrdinal: number,
  mode: 'dark' | 'light',
  showLabels: boolean,
  showText: boolean,
) {
  const element = document.createElement('div')
  element.style.cssText =
    'position:absolute;top:0;bottom:20px;left:1px;right:1px;display:flex;flex-direction:column;' +
    'justify-content:space-between;padding:5px 6px;overflow:hidden;pointer-events:none;' +
    'user-select:none;box-sizing:border-box;'
  // Wavesurfer stacks overlapping region content by writing margin-top; keep our
  // labels pinned to the top of their own chunk.
  element.style.setProperty('margin-top', '0', 'important')
  element.title = chunk.text || ''
  if (!showLabels) return element

  const textColor = mode === 'dark' ? 'rgba(242, 240, 234, 0.9)' : 'rgba(29, 27, 23, 0.9)'
  const dimColor = mode === 'dark' ? 'rgba(242, 240, 234, 0.62)' : 'rgba(29, 27, 23, 0.66)'

  const top = document.createElement('div')
  top.style.cssText =
    'display:flex;align-items:flex-start;justify-content:space-between;gap:6px;white-space:nowrap;' +
    `overflow:hidden;font:600 9.5px/1.15 var(--font-display);color:${textColor};letter-spacing:0.01em;`
  const number = document.createElement('span')
  number.style.cssText = 'max-width:50%;overflow:hidden;text-overflow:ellipsis;'
  number.textContent = `S${index + 1}`
  const type = document.createElement('span')
  type.style.cssText = 'max-width:50%;overflow:hidden;text-overflow:ellipsis;font-size:9px;opacity:0.82;'
  type.textContent = `${chunk.type}-${typeOrdinal}`
  top.appendChild(number)
  top.appendChild(type)
  element.appendChild(top)

  if (!showText) return element
  const { first, last } = wordsOf(chunk.text)
  if (first) {
    // Put the first words against the left separator and the last words
    // against the right separator, so they read as two independent labels.
    const labelCss =
      'position:absolute;bottom:4px;max-width:46%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
      `font:500 9.5px/1.25 var(--font-body);color:${dimColor};`
    const firstSpan = document.createElement('span')
    firstSpan.style.cssText = `${labelCss}left:6px;text-align:start;`
    firstSpan.setAttribute('dir', 'auto')
    firstSpan.textContent = first
    element.appendChild(firstSpan)

    if (last && last !== first) {
      const lastSpan = document.createElement('span')
      lastSpan.style.cssText = `${labelCss}right:6px;text-align:end;`
      lastSpan.setAttribute('dir', 'auto')
      lastSpan.textContent = last
      element.appendChild(lastSpan)
    }
  }
  return element
}

function buildPlayingAreaStyles(mode: 'dark' | 'light') {
  const accent = mode === 'dark' ? '#c8912f' : '#9c5c2b'
  const fill = mode === 'dark' ? 'rgba(200, 145, 47, 0.17)' : 'rgba(156, 92, 43, 0.14)'
  return { accent, fill }
}

/** Actual rendered pixels per second, including when the zoom prop is stale. */
function measurePxPerSec(ws: WaveSurfer, fallbackDuration: number) {
  const duration = ws.getDuration() || fallbackDuration
  if (!(duration > 0)) return 0
  const wrapper = ws.getWrapper()
  const total = wrapper?.scrollWidth || ws.getWidth()
  return total > 0 ? total / duration : 0
}

export function WaveformTrack({
  track,
  peaks,
  audioUrl,
  chunks,
  selectedId,
  activePlayTrack,
  zoom,
  speed,
  playingArea,
  playEndMode,
  playFixedSeconds,
  height = 118,
  onSelectChunk,
  onBoundary,
  onPlayStart,
  onApi,
  onTime,
  onZoom,
  onSplit,
  onSplitAt,
  onImport,
  onRegeneratePeaks,
  onSpeedChange,
  onPlayingAreaChange,
  onPlayEndModeChange,
  onPlayFixedSecondsChange,
  onClearPlayingArea,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<RegionsPlugin | null>(null)
  const syncingRef = useRef(false)
  const chunkMapRef = useRef(new Map<string, Chunk>())
  const chunksRef = useRef<Chunk[]>(chunks)
  const selectedIdRef = useRef<string | null>(selectedId)
  const restoredPlayheadRef = useRef(false)
  const lastPlayheadSaveRef = useRef(0)
  const zoomRef = useRef<number | null>(zoom)
  const targetZoomRef = useRef<number | null>(zoom)
  const externalSeekRef = useRef(0)
  const pendingAnchorRef = useRef<{ time: number; x: number } | null>(null)
  const contentCacheRef = useRef(new Map<string, { key: string; el: HTMLElement }>())
  const appliedLabelRef = useRef(new Map<string, string>())
  const speedRef = useRef(speed)
  const selectionDragRef = useRef<{ start: number; current: number; pointerId: number } | null>(null)
  const suppressClickRef = useRef(0)
  const followRef = useRef(false)
  const durationSyncRef = useRef(0)
  const playingAreaRef = useRef(playingArea)
  const playEndModeRef = useRef(playEndMode)
  const playFixedSecondsRef = useRef(playFixedSeconds)
  const playbackGuardRef = useRef<{ start: number; end: number } | null>(null)
  const playButtonRef = useRef<HTMLButtonElement | null>(null)
  const pageByRef = useRef<(direction: -1 | 1) => void>(() => {})
  const activeSplitterRef = useRef<number | null>(null)
  const activePlayTrackRef = useRef(activePlayTrack)
  activePlayTrackRef.current = activePlayTrack
  const cutCheckRef = useRef(false)
  const previewSplitterRef = useRef<(boundary: number) => void>(() => {})
  const stepSplitterRef = useRef<(direction: -1 | 0 | 1) => void>(() => {})
  const saktRef = useRef<{ boundary: number; end: number; resumed: boolean } | null>(null)
  const saktTimerRef = useRef<number | null>(null)
  const mode = useThemeMode()
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [timeDraft, setTimeDraft] = useState<string | null>(null)
  const [areaStartDraft, setAreaStartDraft] = useState<string | null>(null)
  const [areaEndDraft, setAreaEndDraft] = useState<string | null>(null)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const [zoomDraft, setZoomDraft] = useState<string | null>(null)
  const [cutCheck, setCutCheck] = useState(false)
  const [saktEnabled, setSaktEnabled] = useState(false)
  const saktEnabledRef = useRef(false)
  saktEnabledRef.current = saktEnabled
  const [saktSeconds, setSaktSeconds] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('riwaya:saktSeconds'))
      return Number.isFinite(saved) && saved >= 0.2 && saved <= 10 ? saved : 1
    } catch {
      return 1
    }
  })
  const saktSecondsRef = useRef(saktSeconds)
  saktSecondsRef.current = saktSeconds
  const [cutSeconds, setCutSeconds] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem('riwaya:cutSeconds'))
      return Number.isFinite(saved) && saved >= 0.5 && saved <= 60 ? saved : 5
    } catch {
      return 5
    }
  })
  const cutSecondsRef = useRef(cutSeconds)
  cutSecondsRef.current = cutSeconds

  const saveZoom = (nextZoom: number | null) => {
    try {
      const key = `riwaya:zoom:${track.id}`
      if (nextZoom && Number.isFinite(nextZoom) && nextZoom > 0) {
        window.localStorage.setItem(key, String(nextZoom))
      } else {
        window.localStorage.removeItem(key)
      }
    } catch {
      // ignore storage errors
    }
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(`riwaya:zoom:${track.id}`)
      if (!raw) return
      const parsed = Number(raw)
      if (Number.isFinite(parsed) && parsed > 0 && parsed !== zoomRef.current) {
        targetZoomRef.current = parsed
        callbacks.current.onZoom(parsed)
      }
    } catch {
      // ignore storage errors
    }
  }, [track.id])

  const callbacks = useRef({
    onSelectChunk,
    onBoundary,
    onPlayStart,
    onApi,
    onTime,
    onZoom,
    onSplitAt,
    onPlayingAreaChange,
  })
  callbacks.current = {
    onSelectChunk,
    onBoundary,
    onPlayStart,
    onApi,
    onTime,
    onZoom,
    onSplitAt,
    onPlayingAreaChange,
  }

  chunkMapRef.current = new Map(chunks.map((chunk) => [chunk.id, chunk]))
  chunksRef.current = chunks
  selectedIdRef.current = selectedId
  zoomRef.current = zoom
  targetZoomRef.current = zoom
  speedRef.current = speed
  playingAreaRef.current = playingArea
  playEndModeRef.current = playEndMode
  playFixedSecondsRef.current = playFixedSeconds

  const resolvePlaybackRange = () => {
    const ws = wsRef.current
    if (!ws) return null
    const duration = ws.getDuration() || track.duration
    const area = playingAreaRef.current
    const hasArea = area !== null && area.end - area.start >= 0.01
    const current = Math.max(0, Math.min(ws.getCurrentTime(), duration))
    const endMode = playEndModeRef.current
    const start = endMode === 'fixed'
      ? current
      : area && hasArea
        ? current >= area.start - 0.001 && current < area.end - 0.02
          ? current
          : area.start
        : current
    let end = duration
    if (endMode === 'fixed') {
      end = start + playFixedSecondsRef.current
    } else if (endMode === 'chunk') {
      const reference = area && hasArea ? area.end : start
      const chunk = chunksRef.current.find((item) =>
        area && hasArea
          ? reference >= item.start - 0.001 && reference <= item.end + 0.001
          : reference >= item.start - 0.001 && reference < item.end - 0.02,
      )
      end = chunk?.end ?? (area && hasArea ? area.end : duration)
    } else if (endMode === 'area' && area && hasArea) {
      end = area.end
    }
    return {
      start,
      end: Math.min(duration, Math.max(start + 0.01, end)),
      guardStart: endMode === 'fixed' ? start : area && hasArea ? area.start : 0,
      hasArea,
    }
  }

  const playWithEndMode = () => {
    const ws = wsRef.current
    if (!ws) return
    const range = resolvePlaybackRange()
    if (!range) return
    playbackGuardRef.current = { start: range.guardStart, end: range.end }
    void ws.play(range.start, range.end)
  }

  const clearSakt = () => {
    saktRef.current = null
    if (saktTimerRef.current !== null) {
      window.clearTimeout(saktTimerRef.current)
      saktTimerRef.current = null
    }
  }

  const togglePlay = () => {
    const ws = wsRef.current
    if (!ws) return
    clearSakt()
    if (ws.isPlaying()) {
      playbackGuardRef.current = null
      ws.pause()
      return
    }
    if (playEndModeRef.current === 'splitter') {
      stepSplitterRef.current(0)
      return
    }
    if (playEndModeRef.current !== 'area' || playingAreaRef.current) {
      playWithEndMode()
      return
    }
    playbackGuardRef.current = null
    void ws.playPause()
  }

  const geometryKey = `${track.id}|${selectedId}|${mode}|${chunks
    .map(
      (chunk, index) =>
        `${index}:${chunk.id}:${chunk.start.toFixed(3)}:${chunk.end.toFixed(3)}:${chunk.type}:${chunk.enabled ? 1 : 0}:${chunk.text}`,
    )
    .join('|')}`

  useEffect(() => {
    const container = containerRef.current
    if (!container || !peaks) return
    const colors = WAVE_COLORS[mode]

    const ws = WaveSurfer.create({
      container,
      height,
      waveColor: colors.wave,
      progressColor: colors.progress,
      cursorColor: colors.cursor,
      cursorWidth: 1,
      barWidth: 2,
      barGap: 1,
      barRadius: 1,
      normalize: false,
      fillParent: true,
      minPxPerSec: zoomRef.current ?? 0,
      audioRate: speedRef.current,
      autoScroll: false,
      autoCenter: false,
      dragToSeek: false,
      peaks: [peaks.peaks],
      duration: peaks.duration || track.duration,
      url: audioUrl,
    })

    const regions = ws.registerPlugin(RegionsPlugin.create())
    ws.registerPlugin(
      TimelinePlugin.create({
        height: 18,
        style: { color: '#8c8a84', fontSize: '10px', fontFamily: 'IBM Plex Sans Variable, sans-serif' },
        secondaryLabelOpacity: 0,
        formatTimeCallback: (seconds: number) => formatTime(seconds, { ms: false }),
      }),
    )

    wsRef.current = ws
    regionsRef.current = regions

    const api: WaveformApi = {
      playRange: (start: number, end: number) => {
        playbackGuardRef.current = { start, end }
        void ws.play(start, end)
      },
      playChunk: (chunkId: string) => {
        const region = regions.getRegions().find((item) => item.id === chunkId)
        region?.play(true)
      },
      getTime: () => ws.getCurrentTime(),
      setTime: (value: number) => {
        externalSeekRef.current = performance.now() + 180
        ws.setTime(value)
        setTime(value)
      },
      toggle: () => {
        togglePlay()
      },
      pause: () => {
        clearSakt()
        playbackGuardRef.current = null
        ws.pause()
      },
      isPlaying: () => ws.isPlaying(),
      page: (direction: -1 | 1) => {
        const step = Math.max(80, ws.getWidth() * 0.9)
        ws.setScroll(Math.max(0, ws.getScroll() + direction * step))
      },
    }

    const playheadStorageKey = `riwaya:playhead:${track.id}`
    const savePlayhead = (value: number, force = false) => {
      if (!Number.isFinite(value) || value < 0) return
      const now = performance.now()
      if (!force && now - lastPlayheadSaveRef.current < 250) return
      lastPlayheadSaveRef.current = now
      try {
        window.localStorage.setItem(playheadStorageKey, value.toFixed(3))
      } catch {
        // ignore storage errors
      }
    }
    const loadPlayhead = () => {
      try {
        const raw = window.localStorage.getItem(playheadStorageKey)
        if (raw === null) return null
        const parsed = Number(raw)
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
      } catch {
        return null
      }
    }

    const media = ws.getMediaElement()
    const syncDuration = () => {
      const actual = media.duration
      const source = ws.getDuration() || peaks.duration || track.duration
      if (!Number.isFinite(actual) || !(actual > 0) || !(source > 0)) return
      if (Math.abs(actual - source) < 0.02) return
      const signature = Math.round(actual * 1000)
      if (durationSyncRef.current === signature) return
      durationSyncRef.current = signature

      const wasPlaying = ws.isPlaying()
      const currentTime = ws.getCurrentTime()
      const scroll = ws.getScroll()
      const currentZoom = zoomRef.current

      // WaveSurfer v7 setOptions() does not update decodedData.duration;
      // load() rebuilds the internal buffer with the browser's real duration.
      void ws.load(audioUrl, [peaks.peaks], actual).then(() => {
        if (wsRef.current !== ws) return
        ws.zoom(currentZoom ?? 0)
        ws.setPlaybackRate(speedRef.current)
        if (currentTime > 0) ws.setTime(Math.min(currentTime, actual))
        ws.setScroll(scroll)
        if (wasPlaying) void ws.play()
      })
    }
    media.addEventListener('loadedmetadata', syncDuration)
    media.addEventListener('durationchange', syncDuration)

    ws.on('ready', () => {
      setReady(true)
      if (!restoredPlayheadRef.current) {
        restoredPlayheadRef.current = true
        const saved = loadPlayhead()
        if (saved !== null && saved > 0) {
          const duration = ws.getDuration() || track.duration
          const clamped = duration > 0 ? Math.min(saved, duration) : saved
          externalSeekRef.current = performance.now() + 180
          ws.setTime(clamped)
          setTime(clamped)
          callbacks.current.onTime(track.id, clamped)
        }
      }
      syncDuration()
      ws.zoom(zoomRef.current ?? 0)
      ws.setPlaybackRate(speedRef.current)
      callbacks.current.onApi(track.id, api)
    })
    ws.on('play', () => {
      followRef.current = true
      setPlaying(true)
      callbacks.current.onPlayStart(track.id)
    })
    ws.on('pause', () => {
      playbackGuardRef.current = null
      followRef.current = false
      setPlaying(false)
      savePlayhead(ws.getCurrentTime(), true)
    })
    ws.on('finish', () => {
      playbackGuardRef.current = null
      followRef.current = false
      setPlaying(false)
    })
    ws.on('timeupdate', (value) => {
      setTime(value)
      const sakt = saktRef.current
      if (sakt && !sakt.resumed && value >= sakt.boundary - 0.015) {
        sakt.resumed = true
        playbackGuardRef.current = null
        ws.pause()
        ws.setTime(sakt.boundary)
        setTime(sakt.boundary)
        const delayMs = Math.round(saktSecondsRef.current * 1000)
        saktTimerRef.current = window.setTimeout(() => {
          saktTimerRef.current = null
          if (wsRef.current !== ws || !saktRef.current) return
          const resumeAt = sakt.boundary
          const endAt = sakt.end
          saktRef.current = null
          playbackGuardRef.current = { start: resumeAt, end: endAt }
          void ws.play(resumeAt, endAt)
        }, delayMs)
        return
      }
      const guard = playbackGuardRef.current
      if (guard) {
        if (value >= guard.end - 0.01) {
          playbackGuardRef.current = null
          ws.pause()
          ws.setTime(guard.end)
          setTime(guard.end)
          return
        }
        if (value < guard.start - 0.05) {
          ws.setTime(guard.start)
          return
        }
      }
      if (followRef.current && ws.isPlaying()) {
        const duration = ws.getDuration() || track.duration
        const width = ws.getWidth()
        const pxPerSec = measurePxPerSec(ws, duration)
        if (width > 0 && pxPerSec > 0) {
          const scroll = ws.getScroll()
          const x = value * pxPerSec - scroll
          const edge = 24
          if (x > width - edge) {
            ws.setScroll(Math.max(0, value * pxPerSec - edge))
          } else if (x < edge && scroll > 0) {
            ws.setScroll(Math.max(0, value * pxPerSec - edge))
          }
        }
      }
      savePlayhead(value)
      if (performance.now() < externalSeekRef.current) return
      callbacks.current.onTime(track.id, value)
      const activeChunk = chunksRef.current.find(
        (item, idx) =>
          value >= item.start - 0.001 &&
          (value < item.end - 0.001 || (idx === chunksRef.current.length - 1 && value <= item.end + 0.001)),
      )
      if (activeChunk && activeChunk.id !== selectedIdRef.current) {
        callbacks.current.onSelectChunk(activeChunk.id)
      }
    })
    ws.on('error', (error) => {
      console.error('Waveform error', error)
    })

    regions.on('region-clicked', (region: Region, event: MouseEvent) => {
      if (!chunkMapRef.current.has(region.id)) return
      event.stopPropagation()
      callbacks.current.onSelectChunk(region.id)
      const rect = region.element?.getBoundingClientRect()
      if (rect && rect.width > 0) {
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
        const seconds = region.start + (region.end - region.start) * ratio
        ws.setTime(seconds)
        setTime(seconds)
        savePlayhead(seconds, true)
        callbacks.current.onTime(track.id, seconds)
      }
    })
    regions.on('region-double-clicked', (region: Region, event: MouseEvent) => {
      if (!chunkMapRef.current.has(region.id)) return
      event.stopPropagation()
      region.play(true)
    })
    regions.on('region-updated', (region: Region, side?: 'start' | 'end') => {
      if (region.id === PLAYING_REGION_ID) {
        callbacks.current.onPlayingAreaChange({
          start: Math.min(region.start, region.end),
          end: Math.max(region.start, region.end),
        })
        return
      }
      if (syncingRef.current) return
      const chunk = chunkMapRef.current.get(region.id)
      if (!chunk) return
      let updatedBoundary: number | null = null
      if (side === 'start') {
        updatedBoundary = region.start
        callbacks.current.onBoundary(region.id, 'start', region.start)
      } else if (side === 'end') {
        updatedBoundary = region.end
        callbacks.current.onBoundary(region.id, 'end', region.end)
      } else {
        if (Math.abs(region.start - chunk.start) > 0.002) {
          updatedBoundary = region.start
          callbacks.current.onBoundary(region.id, 'start', region.start)
        } else if (Math.abs(region.end - chunk.end) > 0.002) {
          updatedBoundary = region.end
          callbacks.current.onBoundary(region.id, 'end', region.end)
        }
      }
      if (updatedBoundary !== null && cutCheckRef.current) {
        previewSplitterRef.current(updatedBoundary)
      }
    })

    return () => {
      clearSakt()
      media.removeEventListener('loadedmetadata', syncDuration)
      media.removeEventListener('durationchange', syncDuration)
      callbacks.current.onApi(track.id, null)
      ws.destroy()
      wsRef.current = null
      regionsRef.current = null
      followRef.current = false
      durationSyncRef.current = 0
      restoredPlayheadRef.current = false
      setReady(false)
      setPlaying(false)
      setTime(0)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id, peaks, audioUrl, height])

  useEffect(() => {
    const ws = wsRef.current
    if (!ws) return
    const colors = WAVE_COLORS[mode]
    ws.setOptions({ waveColor: colors.wave, progressColor: colors.progress, cursorColor: colors.cursor })
  }, [mode])

  useEffect(() => {
    const ws = wsRef.current
    if (!ws || !ready) return
    ws.zoom(zoom ?? 0)
    const anchor = pendingAnchorRef.current
    if (!anchor) return
    pendingAnchorRef.current = null
    const applyAnchor = () => {
      const duration = ws.getDuration() || track.duration
      const pxPerSec = measurePxPerSec(ws, duration)
      if (pxPerSec > 0) {
        ws.setScroll(Math.max(0, anchor.time * pxPerSec - anchor.x))
      }
    }
    // Wavesurfer re-renders asynchronously after zoom; apply once now, once
    // after the next frame, and once after layout settles so the time under
    // the cursor stays put.
    applyAnchor()
    let second = 0
    const frame = requestAnimationFrame(() => {
      applyAnchor()
      second = requestAnimationFrame(applyAnchor)
    })
    const timer = window.setTimeout(applyAnchor, 80)
    return () => {
      cancelAnimationFrame(frame)
      if (second) cancelAnimationFrame(second)
      window.clearTimeout(timer)
    }
  }, [zoom, ready, track.duration])

  useEffect(() => {
    const container = containerRef.current
    if (!container || !ready) return

    const timeAtX = (clientX: number) => {
      const ws = wsRef.current
      if (!ws) return 0
      const rect = container.getBoundingClientRect()
      const duration = ws.getDuration() || track.duration
      const x = Math.max(0, Math.min(clientX - rect.left, rect.width))
      const pxPerSec = measurePxPerSec(ws, duration)
      return Math.max(0, Math.min(duration, (ws.getScroll() + x) / Math.max(pxPerSec, 0.001)))
    }

    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return
      const ws = wsRef.current
      if (!ws) return
      event.preventDefault()
      const duration = ws.getDuration() || track.duration
      const width = ws.getWidth() || container.clientWidth
      const fit = width / Math.max(duration, 0.001)
      const current =
        targetZoomRef.current && targetZoomRef.current > 0 ? targetZoomRef.current : fit
      const factor = Math.exp(-event.deltaY * 0.0016)
      let next = Math.max(fit, Math.min(current * factor, 3000))
      if (Math.abs(next - fit) < fit * 0.02) next = 0
      const nextZoom = next === 0 ? null : next
      if (nextZoom === (targetZoomRef.current ?? null)) return
      const rect = container.getBoundingClientRect()
      const x = Math.max(0, Math.min(event.clientX - rect.left, rect.width))
      pendingAnchorRef.current = { time: timeAtX(event.clientX), x }
      targetZoomRef.current = nextZoom
      saveZoom(nextZoom)
      callbacks.current.onZoom(nextZoom)
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!event.ctrlKey || event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const value = timeAtX(event.clientX)
      selectionDragRef.current = { start: value, current: value, pointerId: event.pointerId }
      suppressClickRef.current = performance.now() + 350
      try {
        container.setPointerCapture(event.pointerId)
      } catch {
        // ignore unsupported capture
      }
    }

    const onPointerMove = (event: PointerEvent) => {
      const drag = selectionDragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      event.preventDefault()
      event.stopPropagation()
      const value = timeAtX(event.clientX)
      if (Math.abs(value - drag.start) < 0.02 && Math.abs(drag.current - drag.start) < 0.02) return
      drag.current = value
      callbacks.current.onPlayingAreaChange({
        start: Math.min(drag.start, drag.current),
        end: Math.max(drag.start, drag.current),
      })
    }

    const onPointerUp = (event: PointerEvent) => {
      const drag = selectionDragRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      selectionDragRef.current = null
      try {
        container.releasePointerCapture(event.pointerId)
      } catch {
        // ignore
      }
      const start = Math.min(drag.start, drag.current)
      const end = Math.max(drag.start, drag.current)
      if (end - start < 0.02) return
      callbacks.current.onPlayingAreaChange({ start, end })
    }

    const onClickCapture = (event: MouseEvent) => {
      if (performance.now() > suppressClickRef.current) return
      event.preventDefault()
      event.stopPropagation()
    }

    const onDoubleClickCapture = (event: MouseEvent) => {
      if (!event.ctrlKey) return
      event.preventDefault()
      event.stopPropagation()
      callbacks.current.onSplitAt(timeAtX(event.clientX))
    }

    const onDoubleClick = () => {
      togglePlay()
    }

    container.addEventListener('wheel', onWheel, { passive: false })
    container.addEventListener('pointerdown', onPointerDown, true)
    container.addEventListener('pointermove', onPointerMove, true)
    container.addEventListener('pointerup', onPointerUp, true)
    container.addEventListener('pointercancel', onPointerUp, true)
    container.addEventListener('click', onClickCapture, true)
    container.addEventListener('dblclick', onDoubleClickCapture, true)
    container.addEventListener('dblclick', onDoubleClick)
    return () => {
      container.removeEventListener('wheel', onWheel)
      container.removeEventListener('pointerdown', onPointerDown, true)
      container.removeEventListener('pointermove', onPointerMove, true)
      container.removeEventListener('pointerup', onPointerUp, true)
      container.removeEventListener('pointercancel', onPointerUp, true)
      container.removeEventListener('click', onClickCapture, true)
      container.removeEventListener('dblclick', onDoubleClickCapture, true)
      container.removeEventListener('dblclick', onDoubleClick)
    }
  }, [ready, track.duration])

  useEffect(() => {
    const ws = wsRef.current
    if (!ws) return
    if (activePlayTrack && activePlayTrack !== track.id && ws.isPlaying()) {
      ws.pause()
    }
  }, [activePlayTrack, track.id])

  useEffect(() => {
    const regions = regionsRef.current
    if (!regions || !ready) return
    const ws = wsRef.current
    const duration = ws?.getDuration() || track.duration
    const pxPerSec = ws ? measurePxPerSec(ws, duration) : 0
    syncingRef.current = true
    try {
      const currentChunks = chunksRef.current
      const existing = new Map(
        regions
          .getRegions()
          .filter((region) => region.id !== PLAYING_REGION_ID && !region.id.startsWith(SNAP_PREFIX))
          .map((region) => [region.id, region]),
      )
      currentChunks.forEach((chunk, index) => {
        const meta = TYPE_META[chunk.type]
        const selected = chunk.id === selectedId
        const color = chunk.enabled
          ? rgba(meta.color, selected ? (mode === 'dark' ? 0.38 : 0.36) : mode === 'dark' ? 0.16 : 0.2)
          : mode === 'dark'
            ? 'rgba(143, 141, 136, 0.07)'
            : 'rgba(120, 116, 108, 0.12)'
        const typeOrdinal = typeOrdinalAt(currentChunks, index)
        // Skip region labels when a chunk is only a few pixels wide: at fit
        // zoom they overlap into a wall of clipped text.
        const chunkPx = (chunk.end - chunk.start) * pxPerSec
        const showLabels = chunkPx >= 70
        const showText = chunkPx >= 130
        const labelKey = `${index}|${typeOrdinal}|${chunk.type}|${chunk.text}|${chunk.enabled ? 1 : 0}|${mode}|${showLabels ? 1 : 0}${showText ? 1 : 0}`
        let cached = contentCacheRef.current.get(chunk.id)
        if (!cached || cached.key !== labelKey) {
          cached = {
            key: labelKey,
            el: buildRegionContent(chunk, index, typeOrdinal, mode, showLabels, showText),
          }
          contentCacheRef.current.set(chunk.id, cached)
        }
        const region = existing.get(chunk.id)

        if (!region) {
          regions.addRegion({
            id: chunk.id,
            start: chunk.start,
            end: chunk.end,
            color,
            content: cached.el,
            drag: false,
            resize: true,
          })
          appliedLabelRef.current.set(chunk.id, labelKey)
        } else {
          existing.delete(chunk.id)
          region.setOptions({ start: chunk.start, end: chunk.end, color })
          if (appliedLabelRef.current.get(chunk.id) !== labelKey) {
            region.setOptions({ content: cached.el })
            appliedLabelRef.current.set(chunk.id, labelKey)
          }
        }
      })
      for (const region of existing.values()) {
        region.remove()
        contentCacheRef.current.delete(region.id)
        appliedLabelRef.current.delete(region.id)
      }
    } finally {
      syncingRef.current = false
    }
  }, [geometryKey, ready, mode, track.duration, zoom])

  useEffect(() => {
    const ws = wsRef.current
    if (!ws || !ready) return
    ws.setPlaybackRate(speed)
  }, [speed, ready])

  useEffect(() => {
    const regions = regionsRef.current
    if (!regions || !ready) return
    const existing = regions.getRegions().find((region) => region.id === PLAYING_REGION_ID)
    if (!playingArea || playingArea.end - playingArea.start < 0.01) {
      existing?.remove()
      return
    }

    const { accent, fill } = buildPlayingAreaStyles(mode)
    const region =
      existing ??
      regions.addRegion({
        id: PLAYING_REGION_ID,
        start: playingArea.start,
        end: playingArea.end,
        color: 'transparent',
        drag: false,
        resize: true,
      })
    region.setOptions({
      start: playingArea.start,
      end: playingArea.end,
      color: 'transparent',
      drag: false,
      resize: true,
    })

    const element = region.element
    if (!element) return
    element.style.background = fill
    element.style.borderLeft = `2px solid ${accent}`
    element.style.borderRight = `2px solid ${accent}`
    element.style.boxShadow = `inset 0 0 0 1px ${accent}59`
    element.style.boxSizing = 'border-box'
    element.style.pointerEvents = 'none'
    element.style.zIndex = '4'
    element.style.cursor = 'default'
    element.style.borderRadius = '0'
    for (const handle of element.querySelectorAll<HTMLElement>('[part*="region-handle"]')) {
      handle.style.pointerEvents = 'auto'
    }
  }, [playingArea?.start, playingArea?.end, ready, mode])

  useEffect(() => {
    const regions = regionsRef.current
    if (!regions || !ready) return
    const clearSnapMarkers = () => {
      for (const region of regions.getRegions()) {
        if (region.id.startsWith(SNAP_PREFIX)) region.remove()
      }
    }
    clearSnapMarkers()
    if (playing || chunks.length === 0 || !selectedId || !cutCheck) return clearSnapMarkers()

    const ws = wsRef.current
    const duration = ws?.getDuration() || track.duration
    const width = ws?.getWidth() || 800
    const pxPerSec = zoom && zoom > 0 ? zoom : width / Math.max(duration, 0.001)
    const threshold = Math.max(0.08, 34 / Math.max(pxPerSec, 0.001))
    const targets = [{ time, label: 'playhead' }]
    const boundaries: Array<{ chunk: Chunk; side: 'start' | 'end'; time: number }> = []
    const seen = new Set<string>()

    for (const chunk of chunks) {
      for (const side of ['start', 'end'] as const) {
        const time = chunk[side]
        const key = time.toFixed(3)
        if (seen.has(key)) continue
        seen.add(key)
        boundaries.push({ chunk, side, time })
      }
    }

    const nearest = new Map<
      string,
      { chunk: Chunk; side: 'start' | 'end'; time: number; target: (typeof targets)[number]; distance: number }
    >()
    for (const target of targets) {
      for (const boundary of boundaries) {
        const distance = Math.abs(boundary.time - target.time)
        if (distance > threshold || distance < 0.005) continue
        const key = boundary.time.toFixed(3)
        const current = nearest.get(key)
        if (!current || distance < current.distance) {
          nearest.set(key, { ...boundary, target, distance })
        }
      }
    }

    for (const candidate of nearest.values()) {
      const marker = regions.addRegion({
        id: `${SNAP_PREFIX}${candidate.time.toFixed(3)}`,
        start: candidate.time,
        end: candidate.time,
        color: 'transparent',
        drag: false,
        resize: false,
      })
      const element = marker.element
      if (!element) continue
      element.style.pointerEvents = 'none'
      element.style.zIndex = '6'

      const wrapper = document.createElement('div')
      wrapper.style.cssText =
        'position:absolute;left:0;top:3px;transform:translateX(-50%);pointer-events:auto;z-index:1;'
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'snap-btn'
      button.textContent = candidate.target.time < candidate.time ? '← snap' : 'snap →'
      button.title = 'Move this split to the playhead'
      button.addEventListener('pointerdown', (event) => event.stopPropagation())
      button.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        callbacks.current.onBoundary(candidate.chunk.id, candidate.side, candidate.target.time)
      })
      wrapper.appendChild(button)
      element.appendChild(wrapper)
    }
    return clearSnapMarkers
  }, [time, playing, chunks, zoom, ready, track.duration, selectedId, cutCheck])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const drag = selectionDragRef.current
      if (!drag) return
      selectionDragRef.current = null
      try {
        containerRef.current?.releasePointerCapture(drag.pointerId)
      } catch {
        // ignore
      }
      event.preventDefault()
      callbacks.current.onPlayingAreaChange(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const hasChunks = chunks.length > 0
  const hasPlayingArea = Boolean(playingArea && playingArea.end - playingArea.start >= 0.01)

  useEffect(() => {
    if (!hasPlayingArea && playEndMode === 'area') {
      onPlayEndModeChange('track')
    }
  }, [hasPlayingArea, playEndMode, onPlayEndModeChange])

  useEffect(() => {
    if (playEndMode !== 'splitter' && cutCheckRef.current) {
      cutCheckRef.current = false
      setCutCheck(false)
      clearSakt()
    }
  }, [playEndMode])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && toolsOpen) {
        setToolsOpen(false)
        return
      }
      if (event.altKey || event.metaKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      const isFocusedTrack =
        selectedIdRef.current !== null ||
        activePlayTrackRef.current === track.id ||
        (!activePlayTrackRef.current && track.role === 'source')
      if (!isFocusedTrack || !hasChunks || !ready) return

      if (event.shiftKey && !event.ctrlKey) {
        event.preventDefault()
        pageByRef.current(event.key === 'ArrowRight' ? 1 : -1)
        return
      }
      if (!event.ctrlKey || event.shiftKey) return
      event.preventDefault()
      stepSplitterRef.current(event.key === 'ArrowRight' ? 1 : -1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [hasChunks, ready, toolsOpen, track.id, track.role])

  const zoomBy = (direction: -1 | 1) => {
    const ws = wsRef.current
    if (!ws) return
    const duration = ws.getDuration() || track.duration
    const fit = ws.getWidth() / Math.max(duration, 0.001)
    const target = targetZoomRef.current
    const current = target && target > 0 ? target : fit
    const next = direction > 0 ? Math.max(current * 1.6, fit * 1.25) : current / 1.6
    const playhead = ws.getCurrentTime()
    const pxPerSec = measurePxPerSec(ws, duration) || fit
    const playheadX = playhead * pxPerSec - ws.getScroll()
    pendingAnchorRef.current = {
      time: playhead,
      x: Math.max(0, Math.min(playheadX, ws.getWidth())),
    }
    const nextZoom = direction < 0 && next <= fit * 1.05 ? null : Math.min(next, 3000)
    targetZoomRef.current = nextZoom
    saveZoom(nextZoom)
    onZoom(nextZoom)
  }

  const getSplitterTimes = () => {
    const ws = wsRef.current
    const duration = ws?.getDuration() || track.duration
    const points: number[] = []
    for (const chunk of chunksRef.current) {
      for (const value of [chunk.start, chunk.end]) {
        if (value <= 0.05 || (duration > 0 && value >= duration - 0.05)) continue
        if (!points.some((existing) => Math.abs(existing - value) < 0.02)) {
          points.push(value)
        }
      }
    }
    points.sort((a, b) => a - b)
    if (points.length === 0) {
      for (const chunk of chunksRef.current) {
        for (const value of [chunk.start, chunk.end]) {
          if (!points.some((existing) => Math.abs(existing - value) < 0.02)) {
            points.push(value)
          }
        }
      }
      points.sort((a, b) => a - b)
    }
    return points
  }

  const previewSplitterAt = (boundary: number) => {
    const ws = wsRef.current
    if (!ws) return
    clearSakt()
    const duration = ws.getDuration() || track.duration
    const halfWindow = cutSecondsRef.current
    const start = Math.max(0, boundary - halfWindow)
    const end = Math.min(duration, boundary + halfWindow)
    if (end - start < 0.05) return
    activeSplitterRef.current = boundary
    if (playEndModeRef.current !== 'splitter') {
      onPlayEndModeChange('splitter')
    }
    const width = ws.getWidth()
    const pxPerSec = measurePxPerSec(ws, duration)
    if (width > 0 && pxPerSec > 0) {
      ws.setScroll(Math.max(0, boundary * pxPerSec - width * 0.5))
    }
    if (saktEnabledRef.current && saktSecondsRef.current > 0 && boundary > start + 0.05 && end > boundary + 0.05) {
      saktRef.current = { boundary, end, resumed: false }
      playbackGuardRef.current = { start, end: boundary }
    } else {
      playbackGuardRef.current = { start, end }
    }
    ws.setTime(start)
    setTime(start)
    callbacks.current.onTime(track.id, start)
    void ws.play(start, saktRef.current ? boundary : end)
  }
  previewSplitterRef.current = previewSplitterAt

  const stepSplitterPreview = (direction: -1 | 0 | 1) => {
    const ws = wsRef.current
    if (!ws) return
    const splitters = getSplitterTimes()
    if (splitters.length === 0) return
    const current = ws.getCurrentTime()
    const active = activeSplitterRef.current
    const anchor =
      active !== null && Math.abs(current - active) <= cutSecondsRef.current + 0.5 ? active : current

    let target = splitters[0]
    if (direction === 0) {
      if (active !== null) {
        previewSplitterAt(active)
        return
      }
      target = splitters.reduce((best, value) =>
        Math.abs(value - anchor) < Math.abs(best - anchor) ? value : best,
      )
    } else if (direction > 0) {
      target = splitters.find((value) => value > anchor + 0.02) ?? splitters[splitters.length - 1]
    } else {
      for (let i = splitters.length - 1; i >= 0; i--) {
        if (splitters[i] < anchor - 0.02) {
          target = splitters[i]
          break
        }
      }
    }
    previewSplitterAt(target)
  }
  stepSplitterRef.current = stepSplitterPreview

  const toggleCutCheck = () => {
    const next = !cutCheckRef.current
    cutCheckRef.current = next
    setCutCheck(next)
    if (next) {
      onPlayEndModeChange('splitter')
      stepSplitterPreview(0)
    } else {
      clearSakt()
      const ws = wsRef.current
      if (ws?.isPlaying()) {
        playbackGuardRef.current = null
        ws.pause()
      }
    }
  }

  const seekToInput = (raw: string) => {
    setTimeDraft(null)
    const parsed = parseTimeInput(raw)
    const ws = wsRef.current
    if (parsed === null || !ws) return
    const duration = ws.getDuration() || track.duration
    const clamped = duration > 0 ? Math.min(parsed, duration) : parsed
    clearSakt()
    externalSeekRef.current = performance.now() + 180
    ws.setTime(clamped)
    setTime(clamped)
    callbacks.current.onTime(track.id, clamped)
    const width = ws.getWidth()
    const pxPerSec = measurePxPerSec(ws, duration)
    if (width > 0 && pxPerSec > 0) {
      const x = clamped * pxPerSec - ws.getScroll()
      if (x < 0 || x > width) {
        ws.setScroll(Math.max(0, clamped * pxPerSec - width * 0.3))
      }
    }
  }

  const commitPlayingAreaEdge = (side: 'start' | 'end', raw: string) => {
    if (side === 'start') setAreaStartDraft(null)
    else setAreaEndDraft(null)
    if (!playingArea) return
    const parsed = parseTimeInput(raw)
    if (parsed === null) return
    const ws = wsRef.current
    const duration = ws?.getDuration() || track.duration
    const clamped = duration > 0 ? Math.min(parsed, duration) : parsed
    if (side === 'start') {
      const nextStart = Math.min(clamped, Math.max(0, playingArea.end - 0.05))
      onPlayingAreaChange({ start: nextStart, end: playingArea.end })
    } else {
      const nextEnd = Math.max(clamped, playingArea.start + 0.05)
      onPlayingAreaChange({ start: playingArea.start, end: nextEnd })
    }
  }

  const pageBy = (direction: -1 | 1) => {
    const ws = wsRef.current
    if (!ws) return
    const step = Math.max(80, ws.getWidth() * 0.9)
    ws.setScroll(Math.max(0, ws.getScroll() + direction * step))
  }
  pageByRef.current = pageBy

  const applyZoomValue = (raw: string) => {
    setZoomDraft(null)
    const ws = wsRef.current
    if (!ws) return
    const duration = ws.getDuration() || track.duration
    const fit = ws.getWidth() / Math.max(duration, 0.001)
    const value = Number(raw)
    let nextZoom: number | null = null
    if (Number.isFinite(value) && value > 0) {
      nextZoom = value <= fit * 1.05 ? null : Math.min(value, 3000)
    }
    const playhead = ws.getCurrentTime()
    const pxPerSec = measurePxPerSec(ws, duration) || fit
    const playheadX = playhead * pxPerSec - ws.getScroll()
    pendingAnchorRef.current = {
      time: playhead,
      x: Math.max(0, Math.min(playheadX, ws.getWidth())),
    }
    targetZoomRef.current = nextZoom
    saveZoom(nextZoom)
    onZoom(nextZoom)
  }

  return (
    <section className="track-panel" aria-label={`${track.role} track`}>
      <header className="track-head">
        <div className="track-identity">
          <span className={`role-chip ${track.role}`}>{track.role === 'source' ? 'Source' : 'Replacement'}</span>
          <span className="track-variant">{track.variant || 'No variant'}</span>
          {track.label && <span className="track-label" title={track.label}>{track.label}</span>}
        </div>

        <div className="track-controls">
          <button
            ref={playButtonRef}
            type="button"
            className={`transport-btn ${playing ? 'active' : ''} ${hasPlayingArea ? 'area' : ''}`}
            onClick={togglePlay}
            aria-label={playing ? 'Pause timeline' : hasPlayingArea ? 'Play playing area' : 'Play timeline'}
            title={
              playing
                ? 'Pause (or double-click the timeline)'
                : hasPlayingArea
                  ? 'Play the playing area (or double-click the timeline)'
                  : 'Play (or double-click the timeline)'
            }
          >
            {playing ? (
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" />
                <rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M5 3.2v9.6c0 .5.55.8.97.55l7.2-4.8a.65.65 0 0 0 0-1.1l-7.2-4.8A.65.65 0 0 0 5 3.2Z" fill="currentColor" />
              </svg>
            )}
          </button>
          <input
            className="track-time-input"
            value={timeDraft ?? formatTime(time)}
            onFocus={() => setTimeDraft(formatTime(time))}
            onChange={(event) => setTimeDraft(event.target.value)}
            onBlur={(event) => seekToInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                seekToInput(event.currentTarget.value)
                event.currentTarget.blur()
              } else if (event.key === 'Escape') {
                setTimeDraft(null)
                event.currentTarget.blur()
              }
            }}
            aria-label="Timeline playhead position"
            title="Jump to time (MM:SS.mmm or seconds)"
          />

          {hasPlayingArea && playingArea && (
            <div className="track-range" title="Selected playing interval">
              <input
                className="track-time-input track-range-input"
                value={areaStartDraft ?? formatTime(playingArea.start)}
                onFocus={() => setAreaStartDraft(formatTime(playingArea.start))}
                onChange={(event) => setAreaStartDraft(event.target.value)}
                onBlur={(event) => commitPlayingAreaEdge('start', event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    commitPlayingAreaEdge('start', event.currentTarget.value)
                    event.currentTarget.blur()
                  }
                }}
                aria-label="Playing interval start"
                title="Interval start (MM:SS.mmm or seconds)"
              />
              <span className="track-range-sep">–</span>
              <input
                className="track-time-input track-range-input"
                value={areaEndDraft ?? formatTime(playingArea.end)}
                onFocus={() => setAreaEndDraft(formatTime(playingArea.end))}
                onChange={(event) => setAreaEndDraft(event.target.value)}
                onBlur={(event) => commitPlayingAreaEdge('end', event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    commitPlayingAreaEdge('end', event.currentTarget.value)
                    event.currentTarget.blur()
                  }
                }}
                aria-label="Playing interval end"
                title="Interval end (MM:SS.mmm or seconds)"
              />
              <button
                type="button"
                className="track-range-clear"
                onClick={onClearPlayingArea}
                title="Clear interval selection (Esc)"
                aria-label="Clear interval selection"
              >
                ×
              </button>
            </div>
          )}

          <div className="track-zoom" role="group" aria-label="Timeline zoom">
            <button type="button" onClick={() => zoomBy(-1)} title="Zoom out" aria-label="Zoom out">
              −
            </button>
            <button
              type="button"
              className="zoom-fit"
              onClick={() => {
                setZoomDraft(null)
                targetZoomRef.current = null
                saveZoom(null)
                onZoom(null)
              }}
              title="Fit the whole timeline"
            >
              Fit
            </button>
            <button type="button" onClick={() => zoomBy(1)} title="Zoom in" aria-label="Zoom in">
              +
            </button>
          </div>

          <div className="track-zoom" role="group" aria-label={`Splitter check (±${cutSeconds}s)`}>
            <button
              type="button"
              disabled={!hasChunks || !ready}
              onClick={() => {
                stepSplitterPreview(-1)
                playButtonRef.current?.focus({ preventScroll: true })
              }}
              title={`Previous splitter (±${cutSeconds}s)`}
              aria-label={`Preview previous splitter (±${cutSeconds}s)`}
            >
              ‹
            </button>
            <button
              type="button"
              className={`zoom-fit ${cutCheck ? 'is-on' : ''}`}
              disabled={!hasChunks || !ready}
              onClick={toggleCutCheck}
              aria-pressed={cutCheck}
              title={`Toggle ±${cutSeconds}s splitter check mode (auto-plays ±${cutSeconds}s when you adjust a cut)`}
              aria-label="Toggle splitter check mode"
            >
              ±{cutSeconds}s
            </button>
            <button
              type="button"
              disabled={!hasChunks || !ready}
              onClick={() => {
                stepSplitterPreview(1)
                playButtonRef.current?.focus({ preventScroll: true })
              }}
              title={`Next splitter (±${cutSeconds}s)`}
              aria-label={`Preview next splitter (±${cutSeconds}s)`}
            >
              ›
            </button>
            <button
              type="button"
              className={`zoom-fit ${saktEnabled ? 'is-on' : ''}`}
              disabled={!hasChunks || !ready}
              onClick={() => {
                setSaktEnabled((prev) => !prev)
                onPlayEndModeChange('splitter')
              }}
              aria-pressed={saktEnabled}
              title={`Toggle Sakt (pause ${saktSeconds}s on splitter then resume)`}
              aria-label="Toggle Sakt pause on splitter"
            >
              {saktEnabled ? `Sakt ${saktSeconds}s` : 'Sakt'}
            </button>
          </div>

          <button type="button" className="btn xs" onClick={onSplit} title="Split the chunk under the playhead">
            Split
          </button>
          <button type="button" className="btn xs" onClick={onImport} title="Import a transcript or split on pauses">
            Import
          </button>

          <div className="track-more">
            <button
              type="button"
              className={`track-more-btn ${toolsOpen ? 'active' : ''}`}
              onClick={() => setToolsOpen((prev) => !prev)}
              aria-expanded={toolsOpen}
              aria-controls={`track-settings-${track.id}`}
              title="Timeline settings"
              aria-label="Timeline settings"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.5 4.2h4.2M10.3 4.2h3.2M2.5 8h2.2M6.8 8h6.7M2.5 11.8h4.2M10.3 11.8h3.2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                <circle cx="8.6" cy="4.2" r="1.5" fill="currentColor" />
                <circle cx="5.2" cy="8" r="1.5" fill="currentColor" />
                <circle cx="8.6" cy="11.8" r="1.5" fill="currentColor" />
              </svg>
            </button>
          </div>
        </div>
      </header>

      {toolsOpen && (
        <div
          className="track-settings"
          id={`track-settings-${track.id}`}
          role="region"
          aria-label="Timeline settings"
        >
          <div className="track-settings-head">
            <strong>Timeline settings</strong>
            <button
              type="button"
              className="icon-btn"
              onClick={() => setToolsOpen(false)}
              aria-label="Close timeline settings"
            >
              ×
            </button>
          </div>

          <div className="track-settings-grid">
            <section className="track-settings-group">
              <span className="track-settings-label">Playback</span>
              <label className="track-settings-row">
                <span>Stops at</span>
                <select
                  value={!hasPlayingArea && playEndMode === 'area' ? 'track' : playEndMode}
                  onChange={(event) => {
                    const next = event.target.value as PlayEndMode
                    if (next === 'splitter') {
                      cutCheckRef.current = true
                      setCutCheck(true)
                    }
                    onPlayEndModeChange(next)
                  }}
                  aria-label={`${track.role} playback end`}
                >
                  {hasPlayingArea && <option value="area">Area end</option>}
                  <option value="fixed">+ time</option>
                  <option value="chunk">Chunk end</option>
                  <option value="track">Track end</option>
                  <option value="splitter">Splitter</option>
                </select>
              </label>
              {playEndMode === 'fixed' && (
                <label className="track-settings-row">
                  <span>Length</span>
                  <span className="track-settings-number">
                    <input
                      type="number"
                      min={0.1}
                      max={60}
                      step={0.25}
                      value={playFixedSeconds}
                      onChange={(event) =>
                        onPlayFixedSecondsChange(Math.min(60, Math.max(0.1, Number(event.target.value) || 0.1)))
                      }
                      aria-label="Seconds to play from the playhead"
                    />
                    <span>s</span>
                  </span>
                </label>
              )}
              <label className="track-settings-row">
                <span>Speed</span>
                <select
                  value={speed}
                  onChange={(event) => onSpeedChange(Number(event.target.value))}
                  aria-label={`${track.role} playback speed`}
                >
                  {SPEED_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {option}×
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <section className="track-settings-group">
              <span className="track-settings-label">Zoom</span>
              <label className="track-settings-row">
                <span>Pixels / second</span>
                <span className="track-settings-number">
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={zoomDraft ?? (zoom && zoom > 0 ? String(Math.round(zoom)) : '')}
                    placeholder="Fit"
                    aria-label="Timeline zoom in pixels per second (empty for fit)"
                    onFocus={() => setZoomDraft(zoom && zoom > 0 ? String(Math.round(zoom)) : '')}
                    onChange={(event) => setZoomDraft(event.target.value)}
                    onBlur={(event) => applyZoomValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        applyZoomValue(event.currentTarget.value)
                        event.currentTarget.blur()
                      }
                    }}
                  />
                  <span>px/s</span>
                </span>
              </label>
              <div className="track-settings-row">
                <span>Whole track</span>
                <button
                  type="button"
                  className="btn xs"
                  onClick={() => {
                    setZoomDraft(null)
                    targetZoomRef.current = null
                    saveZoom(null)
                    onZoom(null)
                  }}
                  title="Fit the whole timeline"
                >
                  Fit timeline
                </button>
              </div>
            </section>

            <section className="track-settings-group">
              <span className="track-settings-label">Splitter check</span>
              <label className="track-settings-row">
                <span>± Window</span>
                <span className="track-settings-number">
                  <input
                    type="number"
                    min={0.5}
                    max={60}
                    step={0.5}
                    value={cutSeconds}
                    onChange={(event) => {
                      const next = Math.min(60, Math.max(0.5, Number(event.target.value) || 0.5))
                      setCutSeconds(next)
                      onPlayEndModeChange('splitter')
                      try {
                        window.localStorage.setItem('riwaya:cutSeconds', String(next))
                      } catch {
                        // ignore
                      }
                    }}
                    aria-label="Splitter preview half-window in seconds"
                  />
                  <span>s</span>
                </span>
              </label>
              {saktEnabled && (
                <label className="track-settings-row">
                  <span>Sakt pause</span>
                  <span className="track-settings-number">
                    <input
                      type="number"
                      min={0.2}
                      max={10}
                      step={0.1}
                      value={saktSeconds}
                      onChange={(event) => {
                        const next = Math.min(10, Math.max(0.2, Number(event.target.value) || 0.2))
                        setSaktSeconds(next)
                        onPlayEndModeChange('splitter')
                        try {
                          window.localStorage.setItem('riwaya:saktSeconds', String(next))
                        } catch {
                          // ignore
                        }
                      }}
                      aria-label="Sakt pause duration in seconds"
                    />
                    <span>s</span>
                  </span>
                </label>
              )}
              <div className="track-settings-row">
                <span>Visible frame</span>
                <span className="track-settings-inline">
                  <button
                    type="button"
                    className="btn xs"
                    onClick={() => pageBy(-1)}
                    title="Previous visible frame (Shift + ←)"
                    aria-label="Previous visible frame"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="btn xs"
                    onClick={() => pageBy(1)}
                    title="Next visible frame (Shift + →)"
                    aria-label="Next visible frame"
                  >
                    ›
                  </button>
                  <kbd>Shift</kbd>
                  <span>+</span>
                  <kbd>←</kbd>
                  <span>/</span>
                  <kbd>→</kbd>
                </span>
              </div>
            </section>
          </div>

          <div className="track-settings-foot">
            <button
              type="button"
              className="btn xs"
              onClick={onRegeneratePeaks}
              title="Rebuild the waveform peaks from the audio file"
            >
              Rebuild waveform
            </button>
            <span className="track-settings-note">Settings apply to this track only.</span>
          </div>

          <details className="track-settings-shortcuts">
            <summary>Keyboard shortcuts</summary>
            <ul>
              <li><code>Shift + ← / →</code> Move the visible frame</li>
              <li><code>Ctrl + ← / →</code> Jump to previous / next splitter</li>
              <li><code>Ctrl + Scroll</code> Zoom in/out at cursor</li>
              <li><code>Ctrl + Drag</code> Select playing interval (<code>Esc</code> to clear)</li>
              <li><code>Ctrl + Dbl-click</code> Split chunk at cursor</li>
              <li><code>Double-click</code> Play / pause timeline</li>
            </ul>
          </details>
        </div>
      )}

      <div className="wave-shell">
        {peaks ? (
          <div ref={containerRef} className="wave-container" />
        ) : (
          <div className="wave-skeleton" style={{ height }}>
            Reading waveform…
          </div>
        )}
        {!hasChunks && peaks && (
          <div className="wave-hint">No splits yet. Use Import for a transcript or pause split.</div>
        )}
      </div>

      <footer className="track-foot">
        <span>{formatTime(track.duration, { ms: false })}</span>
        <span>{track.channels} ch</span>
        <span>{track.codec}</span>
        <span>{chunks.length} chunks</span>

        <span className="track-filename" title={track.filename}>
          {track.filename}
        </span>
      </footer>
    </section>
  )
}
