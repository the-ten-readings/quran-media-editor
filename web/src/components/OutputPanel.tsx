import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChunkType, OutputItem, Project } from '../types'
import { TYPE_META, TYPE_ORDER } from '../lib/theme'
import { formatDuration, formatTime } from '../lib/format'
import { trackAudioUrl } from '../api'

interface Props {
  project: Project
  selectedItemId: string | null
  onSelectItem: (itemId: string | null) => void
  onAuto: (mode: 'replace' | 'source' | 'types', types?: ChunkType[]) => void
  onClear: () => void
  onReorder: (from: number, to: number) => void
  onBuild: () => void
  onItemChange: (patch: Partial<OutputItem>) => void
  onItemRemove: () => void
  onItemMove: (direction: -1 | 1) => void
  onItemOpenChunk: () => void
  onFitAll: (fit: boolean) => void
  onTransport: (transport: { toggle: () => void; isPlaying: () => boolean } | null) => void
}

interface Segment {
  item: OutputItem
  duration: number
  offset: number
}

function outputDuration(item: OutputItem) {
  return Math.max(0.02, item.fit && item.fitTarget ? item.fitTarget : item.end - item.start)
}

function PlayIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M5 3.2v9.6c0 .5.55.8.97.55l7.2-4.8a.65.65 0 0 0 0-1.1l-7.2-4.8A.65.65 0 0 0 5 3.2Z" fill="currentColor" />
    </svg>
  )
}

function PauseIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" />
      <rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor" />
    </svg>
  )
}

function RewindIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 3.5v9M13 4.2v7.6c0 .55-.62.86-1.07.54L6.4 8.55a.65.65 0 0 1 0-1.1l5.53-3.79c.45-.32 1.07-.01 1.07.54Z" fill="currentColor" />
    </svg>
  )
}

function FitTargetInput({ value, onCommit }: { value: number; onCommit: (value: number) => void }) {
  const [draft, setDraft] = useState(value.toFixed(2))

  useEffect(() => {
    setDraft(value.toFixed(2))
  }, [value])

  const commit = () => {
    const next = Number(draft)
    if (Number.isFinite(next) && next >= 0.05) onCommit(Math.round(next * 1000) / 1000)
    else setDraft(value.toFixed(2))
  }

  return (
    <input
      className="fit-target-input"
      type="number"
      min={0.05}
      step={0.05}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          commit()
          event.currentTarget.blur()
        }
      }}
      aria-label="Fit target in seconds"
      title="Fit target in seconds"
    />
  )
}

export function OutputPanel({
  project,
  selectedItemId,
  onSelectItem,
  onAuto,
  onClear,
  onReorder,
  onBuild,
  onItemChange,
  onItemRemove,
  onItemMove,
  onItemOpenChunk,
  onFitAll,
  onTransport,
}: Props) {
  const items = project.output.items
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [typeSelection, setTypeSelection] = useState<ChunkType[]>(['verse', 'tafsir'])
  const [playing, setPlaying] = useState(false)
  const [cursor, setCursor] = useState(0)

  const audioMap = useRef(new Map<string, HTMLAudioElement>())
  const cursorRef = useRef(0)
  const playingRef = useRef(false)
  const rafRef = useRef<number | null>(null)
  const clockRef = useRef({ wall: 0, cursor: 0 })
  const activeIndexRef = useRef(-1)

  const segments = useMemo(() => {
    let offset = 0
    return items.map((item) => {
      const segment: Segment = { item, duration: outputDuration(item), offset }
      offset += segment.duration
      return segment
    })
  }, [items])

  const total = segments.length > 0 ? segments[segments.length - 1].offset + segments[segments.length - 1].duration : 0
  const segmentsRef = useRef(segments)
  const totalRef = useRef(total)
  segmentsRef.current = segments
  totalRef.current = total

  const sequenceKey = useMemo(
    () =>
      items
        .map((item) => `${item.id}:${item.trackId}:${item.start}:${item.end}:${item.fit ? 1 : 0}:${item.fitTarget}`)
        .join('|'),
    [items],
  )
  const trackIds = project.tracks.map((track) => track.id).join('|')

  function pauseAll() {
    for (const audio of audioMap.current.values()) audio.pause()
  }

  function cancelLoop() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }

  function setCursorValue(value: number) {
    cursorRef.current = value
    setCursor(value)
  }

  function stop(position = cursorRef.current) {
    playingRef.current = false
    setPlaying(false)
    cancelLoop()
    pauseAll()
    activeIndexRef.current = -1
    setCursorValue(position)
  }

  function syncAudio(time: number) {
    const list = segmentsRef.current
    if (list.length === 0) return
    let index = list.findIndex((segment) => time >= segment.offset && time < segment.offset + segment.duration)
    if (index < 0) index = list.length - 1
    const segment = list[index]
    const audio = audioMap.current.get(segment.item.trackId)
    if (!audio) return
    const rate = Math.max(
      0.25,
      Math.min(4, (segment.item.end - segment.item.start) / Math.max(segment.duration, 0.02)),
    )
    if (activeIndexRef.current !== index) {
      pauseAll()
      activeIndexRef.current = index
      audio.playbackRate = rate
      const sourceTime = segment.item.start + Math.max(0, time - segment.offset) * rate
      const maxTime = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : segment.item.end
      try {
        audio.currentTime = Math.max(0, Math.min(sourceTime, maxTime))
      } catch {
        // metadata may still be loading
      }
      if (playingRef.current) void audio.play().catch(() => {})
    } else if (playingRef.current) {
      if (Math.abs(audio.playbackRate - rate) > 0.001) audio.playbackRate = rate
      if (audio.paused) void audio.play().catch(() => {})
    }
  }

  function tick() {
    const now = performance.now()
    const time = clockRef.current.cursor + (now - clockRef.current.wall) / 1000
    if (time >= totalRef.current - 0.004) {
      stop(totalRef.current)
      return
    }
    setCursorValue(time)
    syncAudio(time)
    rafRef.current = requestAnimationFrame(tick)
  }

  function play() {
    if (segmentsRef.current.length === 0) return
    if (cursorRef.current >= totalRef.current - 0.02) setCursorValue(0)
    playingRef.current = true
    setPlaying(true)
    cancelLoop()
    clockRef.current = { wall: performance.now(), cursor: cursorRef.current }
    activeIndexRef.current = -1
    rafRef.current = requestAnimationFrame(tick)
  }

  function togglePlay() {
    if (playingRef.current) stop(cursorRef.current)
    else play()
  }

  const transportApiRef = useRef({ toggle: togglePlay, isPlaying: () => playingRef.current })
  transportApiRef.current = { toggle: togglePlay, isPlaying: () => playingRef.current }
  const onTransportRef = useRef(onTransport)
  onTransportRef.current = onTransport
  useEffect(() => {
    onTransportRef.current(transportApiRef.current)
    return () => onTransportRef.current(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function seekTo(time: number, keepPlaying: boolean) {
    const clamped = Math.max(0, Math.min(time, totalRef.current))
    cancelLoop()
    pauseAll()
    activeIndexRef.current = -1
    setCursorValue(clamped)
    if (keepPlaying && playingRef.current) {
      if (clamped >= totalRef.current - 0.02) {
        stop(totalRef.current)
        return
      }
      clockRef.current = { wall: performance.now(), cursor: clamped }
      rafRef.current = requestAnimationFrame(tick)
    }
  }

  useEffect(() => {
    const map = audioMap.current
    const ids = new Set(project.tracks.map((track) => track.id))
    for (const track of project.tracks) {
      if (!map.has(track.id)) {
        const audio = new Audio(trackAudioUrl(project.id, track.id))
        audio.preload = 'auto'
        map.set(track.id, audio)
      }
    }
    for (const [id, audio] of map) {
      if (!ids.has(id)) {
        audio.pause()
        audio.removeAttribute('src')
        audio.load()
        map.delete(id)
      }
    }
  }, [project.id, trackIds])

  useEffect(() => {
    return () => {
      playingRef.current = false
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      for (const audio of audioMap.current.values()) {
        audio.pause()
        audio.removeAttribute('src')
      }
      audioMap.current.clear()
    }
  }, [])

  useEffect(() => {
    stop(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sequenceKey])

  useEffect(() => {
    if (playingRef.current) stop(cursorRef.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id])

  const totalDuration = useMemo(
    () => items.reduce((sum, item) => sum + outputDuration(item), 0),
    [items],
  )

  const replaceLabel = project.settings.replaceTypes.length
    ? project.settings.replaceTypes.map((type) => TYPE_META[type].label.toLowerCase()).join(' + ')
    : 'nothing'

  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0) return
    onReorder(from, to)
  }

  const sourceTrack = project.tracks.find((track) => track.role === 'source')
  const hasSourceChunks = Boolean(sourceTrack && sourceTrack.chunks.length > 0)
  const hasReplacement = project.tracks.some((track) => track.role === 'replacement')
  const replacementIds = new Set(
    project.tracks.filter((track) => track.role === 'replacement').map((track) => track.id),
  )
  const replacementItems = items.filter((item) => replacementIds.has(item.trackId))
  const fitCount = replacementItems.filter((item) => item.fit).length
  const allFit = replacementItems.length > 0 && fitCount === replacementItems.length
  const progress = total > 0 ? Math.min(100, (cursor / total) * 100) : 0
  const activeSegment =
    segments.find((segment) => cursor >= segment.offset && cursor < segment.offset + segment.duration) ?? null
  const activeTrack = activeSegment
    ? project.tracks.find((track) => track.id === activeSegment.item.trackId)
    : null
  const selectedItem = selectedItemId ? items.find((item) => item.id === selectedItemId) ?? null : null
  const selectedIndex = selectedItem ? items.findIndex((item) => item.id === selectedItem.id) : -1
  const selectedIsReplacement = Boolean(selectedItem && replacementIds.has(selectedItem.trackId))
  const scaleTicks = total > 0 ? [0, 0.25, 0.5, 0.75, 1] : []

  return (
    <section className="output-panel" aria-labelledby="output-title">
      <header className="output-head">
        <div className="output-title">
          <h2 id="output-title">Result timeline</h2>
          <span className="count">{items.length}</span>
          <span className="muted">{formatDuration(totalDuration)}</span>
          {project.output.stale && <span className="flag warn">needs rebuild</span>}
        </div>
        <div className="output-actions">
          <button
            type="button"
            className={`btn sm ${allFit ? 'active' : ''}`}
            onClick={() => onFitAll(!allFit)}
            disabled={!replacementItems.length}
            title="Toggle fitting every replacement to its source slot"
          >
            {allFit ? 'Fit all on' : fitCount > 0 ? `Fit ${fitCount}/${replacementItems.length}` : 'Fit all'}
          </button>
          <button type="button" className="btn sm primary" onClick={onBuild} disabled={!items.length}>
            Build MP3
          </button>
        </div>
      </header>

      <div className="auto-bar">
        <button
          type="button"
          className="btn sm primary"
          onClick={() => onAuto('replace')}
          disabled={!hasSourceChunks || !hasReplacement}
          title={hasReplacement ? undefined : 'Add a replacement track first'}
        >
          Replace {replaceLabel}
        </button>
        <button type="button" className="btn sm" onClick={() => onAuto('source')} disabled={!hasSourceChunks}>
          Source order
        </button>
        <span className="auto-sep" />
        <span className="bulk-label">Only</span>
        {TYPE_ORDER.map((type) => {
          const active = typeSelection.includes(type)
          return (
            <button
              key={type}
              type="button"
              className={`chip sm ${active ? 'active' : ''}`}
              onClick={() =>
                setTypeSelection((current) =>
                  current.includes(type) ? current.filter((item) => item !== type) : [...current, type],
                )
              }
            >
              <i className="dot" style={{ background: TYPE_META[type].color }} />
              {TYPE_META[type].label}
            </button>
          )
        })}
        <button
          type="button"
          className="btn sm"
          onClick={() => onAuto('types', typeSelection)}
          disabled={typeSelection.length === 0 || !hasSourceChunks}
        >
          Use types
        </button>
        <span className="auto-sep" />
        <button type="button" className="btn sm ghost" onClick={onClear} disabled={!items.length}>
          Clear
        </button>
      </div>

      {project.output.stale && items.length > 0 && (
        <div className="notice">
          <span>The cuts changed after this sequence was built.</span>
          <button
            type="button"
            className="link-btn"
            onClick={() => onAuto(project.output.mode === 'types' ? 'types' : 'replace', project.output.types || undefined)}
          >
            Regenerate
          </button>
        </div>
      )}

      {project.output.fallbackCount > 0 && (
        <div className="notice warn">
          <span>
            {project.output.fallbackCount}{' '}
            {project.output.fallbackCount === 1 ? 'chunk has' : 'chunks have'} no replacement and still use the source
            audio.
          </span>
        </div>
      )}

      {items.length === 0 ? (
        <div className="output-empty">
          <p>No sequence yet.</p>
          <p className="muted">
            Split the source and the replacement, then start with “Replace” to assemble the result.
          </p>
        </div>
      ) : (
        <div className="program">
          <div className="program-bar">
            <button
              type="button"
              className="program-transport"
              onClick={togglePlay}
              aria-label={playing ? 'Pause result' : 'Play result'}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <button
              type="button"
              className="program-rewind"
              onClick={() => seekTo(0, playingRef.current)}
              aria-label="Rewind to start"
              title="Rewind to start"
            >
              <RewindIcon />
            </button>
            <span className="program-time">
              {formatTime(cursor, { ms: false })} <span className="program-sep">/</span>{' '}
              {formatDuration(totalDuration)}
            </span>
            <span className="program-current">
              {activeSegment ? (
                <>
                  <i className="dot" style={{ background: TYPE_META[activeSegment.item.type].color }} />
                  {activeSegment.item.type}
                  <span className="program-role">
                    {activeTrack?.role === 'replacement' ? 'R' : 'S'}
                  </span>
                </>
              ) : (
                'ready'
              )}
            </span>
            <span className="program-hint">virtual preview · no render</span>
          </div>

          <div className="program-scale" aria-hidden="true">
            {scaleTicks.map((fraction) => (
              <span key={fraction} style={{ left: `${fraction * 100}%` }}>
                {formatTime(total * fraction, { ms: false })}
              </span>
            ))}
          </div>

          <div
            className="program-timeline"
            role="slider"
            aria-label="Result timeline"
            aria-valuemin={0}
            aria-valuemax={Math.round(total)}
            aria-valuenow={Math.round(cursor)}
            tabIndex={0}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
              seekTo(ratio * total, playingRef.current)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                togglePlay()
              } else if (event.key === 'ArrowLeft') {
                event.preventDefault()
                seekTo(cursorRef.current - 2, playingRef.current)
              } else if (event.key === 'ArrowRight') {
                event.preventDefault()
                seekTo(cursorRef.current + 2, playingRef.current)
              }
            }}
          >
            <div className="program-items">
              {segments.map((segment, index) => {
                const meta = TYPE_META[segment.item.type]
                const track = project.tracks.find((candidate) => candidate.id === segment.item.trackId)
                return (
                  <button
                    key={segment.item.id}
                    type="button"
                    className={`program-item ${selectedItemId === segment.item.id ? 'active' : ''} ${
                      dragOver === index ? 'drop-target' : ''
                    } ${dragFrom === index ? 'dragging' : ''}`}
                    style={
                      {
                        flexGrow: segment.duration,
                        '--type-color': meta.color,
                      } as React.CSSProperties
                    }
                    title={`${index + 1} · ${meta.label} · ${track?.role === 'replacement' ? 'Replacement' : 'Source'} · ${segment.duration.toFixed(2)}s`}
                    onClick={(event) => {
                      event.stopPropagation()
                      onSelectItem(segment.item.id)
                      seekTo(segment.offset, playingRef.current)
                    }}
                    draggable
                    onDragStart={(event) => {
                      setDragFrom(index)
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', String(index))
                    }}
                    onDragOver={(event) => {
                      event.preventDefault()
                      setDragOver(index)
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      const from = dragFrom ?? Number(event.dataTransfer.getData('text/plain'))
                      reorder(from, index)
                      setDragFrom(null)
                      setDragOver(null)
                    }}
                    onDragEnd={() => {
                      setDragFrom(null)
                      setDragOver(null)
                    }}
                  >
                    <span className="pi-top">
                      <span className="pi-index">{index + 1}</span>
                      {segment.item.fit && <span className="pi-fit">fit</span>}
                      {segment.item.fallback && <span className="pi-warn">!</span>}
                    </span>
                    <span className="pi-type">{meta.label}</span>
                    <span className="pi-bottom">
                      <span>{segment.duration.toFixed(1)}s</span>
                      <span>{track?.role === 'replacement' ? 'R' : 'S'}</span>
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="program-playhead" style={{ left: `${progress}%` }} />
          </div>

          <div className="program-foot">
            <span>Drag a chunk to reorder the result.</span>
            <span className="muted">Click the lane to seek.</span>
          </div>

          {selectedItem && (
            <div className="program-actionbar">
              <div className="tab-id">
                <span className="tab-index">{selectedIndex + 1}</span>
                <span className="tab-meta">
                  {TYPE_META[selectedItem.type].label} · {formatTime(selectedItem.start, { ms: false })} –{' '}
                  {formatTime(selectedItem.end, { ms: false })}
                </span>
              </div>
              <div className="tab-types">
                {TYPE_ORDER.map((type) => (
                  <button
                    key={type}
                    type="button"
                    className={`type-btn sm ${selectedItem.type === type ? 'active' : ''}`}
                    style={{ '--type-color': TYPE_META[type].color } as React.CSSProperties}
                    onClick={() => onItemChange({ type })}
                  >
                    <i className="dot" />
                    {TYPE_META[type].label}
                  </button>
                ))}
              </div>
              <div className="tab-actions">
                <button
                  type="button"
                  className="btn xs"
                  onClick={() => onItemMove(-1)}
                  disabled={selectedIndex <= 0}
                >
                  ← Earlier
                </button>
                <button
                  type="button"
                  className="btn xs"
                  onClick={() => onItemMove(1)}
                  disabled={selectedIndex >= items.length - 1}
                >
                  Later →
                </button>
                {selectedIsReplacement && (
                  <>
                    <button
                      type="button"
                      className={`btn xs ${selectedItem.fit ? 'active' : ''}`}
                      onClick={() => onItemChange({ fit: !selectedItem.fit })}
                      title="Fit this replacement to its slot"
                    >
                      {selectedItem.fit ? 'Fit on' : 'Fit'}
                    </button>
                    <FitTargetInput
                      value={selectedItem.fitTarget ?? selectedItem.end - selectedItem.start}
                      onCommit={(value) => onItemChange({ fit: true, fitTarget: value })}
                    />
                    <span className="muted fit-target-unit">s</span>
                  </>
                )}
                <button type="button" className="btn xs" onClick={onItemOpenChunk}>
                  Open chunk
                </button>
                <button type="button" className="btn xs danger" onClick={onItemRemove}>
                  Remove
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
