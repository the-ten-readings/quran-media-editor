import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/plugins/regions'
import TimelinePlugin from 'wavesurfer.js/plugins/timeline'
import type { Chunk, PeaksData, Track } from '../types'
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
}

interface Props {
  track: Track
  peaks: PeaksData | null
  audioUrl: string
  chunks: Chunk[]
  selectedId: string | null
  activePlayTrack: string | null
  zoom: number | null
  height?: number
  onSelectChunk: (chunkId: string) => void
  onBoundary: (chunkId: string, side: 'start' | 'end', value: number) => void
  onPlayStart: (trackId: string) => void
  onApi: (trackId: string, api: WaveformApi | null) => void
  onTime: (trackId: string, time: number) => void
  onZoom: (zoom: number | null) => void
  onSplit: () => void
  onImport: () => void
}

const WAVE_COLORS = {
  dark: { wave: '#3b3a3f', progress: '#c8912f', cursor: '#f2f0ea' },
  light: { wave: '#c9c1b2', progress: '#9c5c2b', cursor: '#1d1b17' },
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

function buildRegionContent(chunk: Chunk, index: number, mode: 'dark' | 'light') {
  const { first, last } = wordsOf(chunk.text)
  const textColor = mode === 'dark' ? 'rgba(242, 240, 234, 0.9)' : 'rgba(29, 27, 23, 0.9)'
  const dimColor = mode === 'dark' ? 'rgba(242, 240, 234, 0.56)' : 'rgba(29, 27, 23, 0.62)'
  const element = document.createElement('div')
  element.style.cssText =
    'position:absolute;top:0;bottom:20px;left:1px;right:1px;display:flex;flex-direction:column;' +
    'justify-content:space-between;padding:5px 6px;overflow:hidden;pointer-events:none;' +
    'user-select:none;box-sizing:border-box;'
  const top = document.createElement('div')
  top.style.cssText =
    `display:flex;align-items:center;gap:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;` +
    `font:600 9.5px/1.15 var(--font-display);color:${textColor};letter-spacing:0.01em;`
  top.textContent = `${index + 1} · ${TYPE_META[chunk.type].label}`
  element.appendChild(top)
  if (first) {
    const bottom = document.createElement('div')
    bottom.style.cssText =
      `white-space:nowrap;overflow:hidden;text-overflow:ellipsis;` +
      `font:500 9.5px/1.25 var(--font-body);color:${dimColor};`
    bottom.setAttribute('dir', 'auto')
    bottom.textContent = last && last !== first ? `${first} … ${last}` : first
    element.appendChild(bottom)
  }
  return element
}

export function WaveformTrack({
  track,
  peaks,
  audioUrl,
  chunks,
  selectedId,
  activePlayTrack,
  zoom,
  height = 118,
  onSelectChunk,
  onBoundary,
  onPlayStart,
  onApi,
  onTime,
  onZoom,
  onSplit,
  onImport,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<RegionsPlugin | null>(null)
  const syncingRef = useRef(false)
  const chunkMapRef = useRef(new Map<string, Chunk>())
  const chunksRef = useRef<Chunk[]>(chunks)
  const zoomRef = useRef<number | null>(zoom)
  const externalSeekRef = useRef(0)
  const pendingAnchorRef = useRef<{ time: number; x: number } | null>(null)
  const contentCacheRef = useRef(new Map<string, { key: string; el: HTMLElement }>())
  const appliedLabelRef = useRef(new Map<string, string>())
  const mode = useThemeMode()
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [ready, setReady] = useState(false)

  const callbacks = useRef({ onSelectChunk, onBoundary, onPlayStart, onApi, onTime, onZoom })
  callbacks.current = { onSelectChunk, onBoundary, onPlayStart, onApi, onTime, onZoom }

  chunkMapRef.current = new Map(chunks.map((chunk) => [chunk.id, chunk]))
  chunksRef.current = chunks
  zoomRef.current = zoom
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
      autoScroll: true,
      autoCenter: true,
      dragToSeek: true,
      peaks: [peaks.peaks],
      duration: peaks.duration || track.duration,
      url: audioUrl,
    })

    const regions = ws.registerPlugin(RegionsPlugin.create())
    ws.registerPlugin(
      TimelinePlugin.create({
        height: 18,
        style: { color: '#8c8a84', fontSize: '10px', fontFamily: 'IBM Plex Sans Variable, sans-serif' },
        secondaryLabelOpacity: 0.42,
        formatTimeCallback: (seconds: number) => formatTime(seconds, { ms: false }),
      }),
    )

    wsRef.current = ws
    regionsRef.current = regions

    const api: WaveformApi = {
      playRange: (start: number, end: number) => {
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
        void ws.playPause()
      },
      pause: () => ws.pause(),
    }

    ws.on('ready', () => {
      setReady(true)
      ws.zoom(zoomRef.current ?? 0)
      callbacks.current.onApi(track.id, api)
    })
    ws.on('play', () => {
      setPlaying(true)
      callbacks.current.onPlayStart(track.id)
    })
    ws.on('pause', () => setPlaying(false))
    ws.on('finish', () => setPlaying(false))
    ws.on('timeupdate', (value) => {
      setTime(value)
      if (performance.now() < externalSeekRef.current) return
      callbacks.current.onTime(track.id, value)
    })
    ws.on('error', (error) => {
      console.error('Waveform error', error)
    })

    regions.on('region-clicked', (region: Region, event: MouseEvent) => {
      event.stopPropagation()
      callbacks.current.onSelectChunk(region.id)
      const rect = region.element?.getBoundingClientRect()
      if (rect && rect.width > 0) {
        const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
        const seconds = region.start + (region.end - region.start) * ratio
        ws.setTime(seconds)
        setTime(seconds)
        callbacks.current.onTime(track.id, seconds)
      }
    })
    regions.on('region-double-clicked', (region: Region, event: MouseEvent) => {
      event.stopPropagation()
      region.play(true)
    })
    regions.on('region-updated', (region: Region, side?: 'start' | 'end') => {
      if (syncingRef.current) return
      const chunk = chunkMapRef.current.get(region.id)
      if (!chunk) return
      if (side === 'start') {
        callbacks.current.onBoundary(region.id, 'start', region.start)
      } else if (side === 'end') {
        callbacks.current.onBoundary(region.id, 'end', region.end)
      } else {
        if (Math.abs(region.start - chunk.start) > 0.002) {
          callbacks.current.onBoundary(region.id, 'start', region.start)
        } else if (Math.abs(region.end - chunk.end) > 0.002) {
          callbacks.current.onBoundary(region.id, 'end', region.end)
        }
      }
    })

    return () => {
      callbacks.current.onApi(track.id, null)
      ws.destroy()
      wsRef.current = null
      regionsRef.current = null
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
    if (anchor) {
      pendingAnchorRef.current = null
      const pxPerSec = zoom && zoom > 0 ? zoom : ws.getWidth() / Math.max(ws.getDuration(), 0.001)
      ws.setScroll(Math.max(0, anchor.time * pxPerSec - anchor.x))
    }
  }, [zoom, ready])

  useEffect(() => {
    const container = containerRef.current
    if (!container || !ready) return

    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey) return
      const ws = wsRef.current
      if (!ws) return
      event.preventDefault()
      const duration = ws.getDuration() || track.duration
      const width = ws.getWidth() || container.clientWidth
      const fit = width / Math.max(duration, 0.001)
      const current = zoomRef.current && zoomRef.current > 0 ? zoomRef.current : fit
      const factor = Math.exp(-event.deltaY * 0.0016)
      let next = Math.max(fit, Math.min(current * factor, 3000))
      if (Math.abs(next - fit) < fit * 0.02) next = 0
      if (next !== 0 && Math.abs(next - current) < 0.01) return
      const rect = container.getBoundingClientRect()
      const x = Math.max(0, Math.min(event.clientX - rect.left, rect.width))
      const anchorTime = (ws.getScroll() + x) / Math.max(current, 0.001)
      pendingAnchorRef.current = { time: anchorTime, x }
      callbacks.current.onZoom(next === 0 ? null : next)
    }

    const onDoubleClick = () => {
      const ws = wsRef.current
      if (!ws) return
      void ws.playPause()
    }

    container.addEventListener('wheel', onWheel, { passive: false })
    container.addEventListener('dblclick', onDoubleClick)
    return () => {
      container.removeEventListener('wheel', onWheel)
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
    syncingRef.current = true
    try {
      const currentChunks = chunksRef.current
      const existing = new Map(regions.getRegions().map((region) => [region.id, region]))
      currentChunks.forEach((chunk, index) => {
        const meta = TYPE_META[chunk.type]
        const selected = chunk.id === selectedId
        const color = chunk.enabled
          ? rgba(meta.color, selected ? (mode === 'dark' ? 0.38 : 0.32) : mode === 'dark' ? 0.16 : 0.13)
          : mode === 'dark'
            ? 'rgba(143, 141, 136, 0.07)'
            : 'rgba(120, 116, 108, 0.09)'
        const labelKey = `${index}|${chunk.type}|${chunk.text}|${chunk.enabled ? 1 : 0}|${mode}`
        let cached = contentCacheRef.current.get(chunk.id)
        if (!cached || cached.key !== labelKey) {
          cached = { key: labelKey, el: buildRegionContent(chunk, index, mode) }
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
      for (const region of existing.values()) region.remove()
    } finally {
      syncingRef.current = false
    }
  }, [geometryKey, ready, mode])

  const hasChunks = chunks.length > 0

  const zoomBy = (direction: -1 | 1) => {
    const ws = wsRef.current
    if (!ws) return
    const duration = ws.getDuration() || track.duration
    const fit = ws.getWidth() / Math.max(duration, 0.001)
    const current = zoom && zoom > 0 ? zoom : fit
    const next = direction > 0 ? Math.max(current * 1.6, fit * 1.25) : current / 1.6
    const playhead = ws.getCurrentTime()
    const playheadX = playhead * current - ws.getScroll()
    pendingAnchorRef.current = {
      time: playhead,
      x: Math.max(0, Math.min(playheadX, ws.getWidth())),
    }
    onZoom(direction < 0 && next <= fit * 1.05 ? null : Math.min(next, 3000))
  }

  const togglePlay = () => {
    const ws = wsRef.current
    if (!ws) return
    void ws.playPause()
  }

  return (
    <section className="track-panel" aria-label={`${track.role} track`}>
      <header className="track-head">
        <div className="track-identity">
          <span className={`role-chip ${track.role}`}>{track.role === 'source' ? 'Source' : 'Replacement'}</span>
          <span className="track-variant">{track.variant || 'No variant set'}</span>
          <span className="track-label">{track.label}</span>
        </div>
        <div className="track-controls">
          <span className="track-time">{formatTime(time)}</span>
          <button
            type="button"
            className={`transport-btn ${playing ? 'active' : ''}`}
            onClick={togglePlay}
            aria-label={playing ? 'Pause timeline' : 'Play timeline'}
            title={playing ? 'Pause (or double-click the timeline)' : 'Play (or double-click the timeline)'}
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
          <div className="track-zoom" role="group" aria-label="Timeline zoom">
            <button type="button" onClick={() => zoomBy(-1)} title="Zoom out" aria-label="Zoom out">
              −
            </button>
            <button
              type="button"
              className="zoom-value"
              onClick={() => onZoom(null)}
              title="Fit the whole timeline"
            >
              {zoom && zoom > 0 ? `${Math.round(zoom)} px/s` : 'Fit'}
            </button>
            <button type="button" onClick={() => zoomBy(1)} title="Zoom in" aria-label="Zoom in">
              +
            </button>
          </div>
          <button type="button" className="btn xs" onClick={onSplit} title="Split the chunk under the playhead">
            Split
          </button>
          <button type="button" className="btn xs" onClick={onImport} title="Import a transcript or split on pauses">
            Import
          </button>
        </div>
      </header>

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
        <span className="wheel-hint">scroll to zoom · dbl-click ruler to play</span>
        <span className="track-filename" title={track.filename}>
          {track.filename}
        </span>
      </footer>
    </section>
  )
}
