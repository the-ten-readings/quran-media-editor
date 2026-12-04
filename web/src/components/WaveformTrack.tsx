import { useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import RegionsPlugin, { type Region } from 'wavesurfer.js/plugins/regions'
import TimelinePlugin from 'wavesurfer.js/plugins/timeline'
import type { Chunk, PeaksData, Track } from '../types'
import { TYPE_META } from '../lib/theme'
import { formatTime } from '../lib/format'

export interface WaveformApi {
  playRange: (start: number, end: number) => void
  playChunk: (chunkId: string) => void
  getTime: () => number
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
}

function rgba(hex: string, alpha: number) {
  const value = Number.parseInt(hex.slice(1), 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return `rgba(${r}, ${g}, ${b}, ${alpha})`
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
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const wsRef = useRef<WaveSurfer | null>(null)
  const regionsRef = useRef<RegionsPlugin | null>(null)
  const syncingRef = useRef(false)
  const chunkMapRef = useRef(new Map<string, Chunk>())
  const chunksRef = useRef<Chunk[]>(chunks)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [ready, setReady] = useState(false)

  const callbacks = useRef({ onSelectChunk, onBoundary, onPlayStart, onApi, onTime })
  callbacks.current = { onSelectChunk, onBoundary, onPlayStart, onApi, onTime }

  chunkMapRef.current = new Map(chunks.map((chunk) => [chunk.id, chunk]))
  chunksRef.current = chunks
  const geometryKey = `${track.id}|${selectedId}|${chunks
    .map((chunk) => `${chunk.id}:${chunk.start.toFixed(3)}:${chunk.end.toFixed(3)}:${chunk.type}:${chunk.enabled ? 1 : 0}`)
    .join('|')}`

  useEffect(() => {
    const container = containerRef.current
    if (!container || !peaks) return

    const ws = WaveSurfer.create({
      container,
      height,
      waveColor: '#36443e',
      progressColor: '#a87c3d',
      cursorColor: '#f2ead7',
      cursorWidth: 1,
      barWidth: 2,
      barGap: 1,
      barRadius: 1,
      normalize: false,
      fillParent: true,
      minPxPerSec: zoom ?? 0,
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
        style: { color: '#7b8c84', fontSize: '10px', fontFamily: 'IBM Plex Sans Variable, sans-serif' },
        secondaryLabelOpacity: 0.42,
        formatTimeCallback: (seconds: number) => formatTime(seconds, { ms: false }),
      }),
    )

    wsRef.current = ws
    regionsRef.current = regions

    const api = {
      playRange: (start: number, end: number) => {
        void ws.play(start, end)
      },
      playChunk: (chunkId: string) => {
        const region = regions.getRegions().find((item) => item.id === chunkId)
        region?.play(true)
      },
      getTime: () => ws.getCurrentTime(),
      toggle: () => {
        void ws.playPause()
      },
      pause: () => ws.pause(),
    }

    ws.on('ready', () => {
      setReady(true)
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
    ws.zoom(zoom ?? 0)
  }, [zoom])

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
          ? rgba(meta.color, selected ? 0.4 : 0.16)
          : 'rgba(139, 154, 147, 0.07)'
        const label = String(index + 1)
        const region = existing.get(chunk.id)

        if (!region) {
          regions.addRegion({
            id: chunk.id,
            start: chunk.start,
            end: chunk.end,
            color,
            content: label,
            drag: false,
            resize: true,
          })
        } else {
          existing.delete(chunk.id)
          region.setOptions({ start: chunk.start, end: chunk.end, color })
          if (String(region.getContent()) !== label) region.setOptions({ content: label })
        }
      })
      for (const region of existing.values()) region.remove()
    } finally {
      syncingRef.current = false
    }
  }, [geometryKey, ready])

  const hasChunks = chunks.length > 0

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
            className={`btn sm ${playing ? 'active' : ''}`}
            onClick={() => {
              const ws = wsRef.current
              if (!ws) return
              void ws.playPause()
            }}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? 'Pause' : 'Play'}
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
          <div className="wave-hint">No splits yet. Import a transcript or split on silence.</div>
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
