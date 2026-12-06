import { useMemo, useState } from 'react'
import type { ChunkType, Track } from '../types'
import { TYPE_META, TYPE_ORDER } from '../lib/theme'
import { formatTime } from '../lib/format'

interface Props {
  tracks: Track[]
  activeTrackId: string | null
  onTrackChange: (trackId: string) => void
  selectedIds: Set<string>
  activeChunkId: string | null
  onActivate: (chunkId: string, shift: boolean) => void
  onToggleSelected: (chunkId: string) => void
  onSelectAll: (ids: string[]) => void
  onClearSelection: () => void
  onBulkType: (type: ChunkType) => void
  onBulkShift: (delta: number) => void
  onBulkDelete: () => void
  onBulkToggle: (enabled: boolean) => void
  onBulkMerge: () => void
  onAddToOutput: () => void
  selectionStep: number
  onSelectionStepChange: (step: number) => void
  onStepSelect: (direction: 'end' | 'start') => void
  onOpenSplit: () => void
  onCollapse?: () => void
}

export function ChunkList({
  tracks,
  activeTrackId,
  onTrackChange,
  selectedIds,
  activeChunkId,
  onActivate,
  onToggleSelected,
  onSelectAll,
  onClearSelection,
  onBulkType,
  onBulkShift,
  onBulkDelete,
  onBulkToggle,
  onBulkMerge,
  onAddToOutput,
  selectionStep,
  onSelectionStepChange,
  onStepSelect,
  onOpenSplit,
  onCollapse,
}: Props) {
  const [filter, setFilter] = useState<ChunkType | 'all'>('all')
  const [query, setQuery] = useState('')
  const track = tracks.find((item) => item.id === activeTrackId) ?? tracks[0] ?? null

  const counts = useMemo(() => {
    const result: Record<string, number> = { all: track?.chunks.length ?? 0 }
    for (const type of TYPE_ORDER) result[type] = 0
    for (const chunk of track?.chunks ?? []) result[chunk.type] += 1
    return result
  }, [track])

  const visible = useMemo(() => {
    if (!track) return []
    const search = query.trim().toLowerCase()
    return track.chunks
      .map((chunk, index) => ({ chunk, index }))
      .filter(({ chunk }) => filter === 'all' || chunk.type === filter)
      .filter(({ chunk }) => !search || chunk.text.toLowerCase().includes(search))
  }, [track, filter, query])

  const selectedCount = selectedIds.size

  const typeOrdinals = useMemo(() => {
    const counters: Record<string, number> = {}
    const map = new Map<string, number>()
    for (const chunk of track?.chunks ?? []) {
      counters[chunk.type] = (counters[chunk.type] ?? 0) + 1
      map.set(chunk.id, counters[chunk.type])
    }
    return map
  }, [track])

  if (!track) {
    return (
      <aside className="chunk-pane">
        <header className="pane-head">
          <h2>Chunks</h2>
        {onCollapse && (
          <button
            type="button"
            className="pane-collapse-btn"
            onClick={onCollapse}
            title="Hide chunks sidebar"
            aria-label="Hide chunks sidebar"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M10 3.5 5.5 8l4.5 4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        </header>
        <p className="pane-empty">Add a track to start splitting.</p>
      </aside>
    )
  }

  return (
    <aside className="chunk-pane">
      <header className="pane-head">
        <h2>Chunks</h2>
        <span className="count">{track.chunks.length}</span>
        {onCollapse && (
          <button
            type="button"
            className="pane-collapse-btn"
            onClick={onCollapse}
            title="Hide chunks sidebar"
            aria-label="Hide chunks sidebar"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M10 3.5 5.5 8l4.5 4.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      </header>

      <div className="track-tabs" role="tablist" aria-label="Track">
        {tracks.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === track.id}
            className={`track-tab ${item.id === track.id ? 'active' : ''}`}
            onClick={() => onTrackChange(item.id)}
          >
            <span className={`mini-role ${item.role}`}>{item.role === 'source' ? 'S' : 'R'}</span>
            {item.variant || item.label || (item.role === 'source' ? 'Source' : 'Replacement')}
          </button>
        ))}
      </div>

      <div className="pane-actions">
        <button type="button" className="btn sm" onClick={onOpenSplit}>
          Import transcript / pause split
        </button>
      </div>

      <div className="filter-chips" role="group" aria-label="Filter by type">
        <button
          type="button"
          className={`chip ${filter === 'all' ? 'active' : ''}`}
          onClick={() => setFilter('all')}
        >
          All <span>{counts.all}</span>
        </button>
        {TYPE_ORDER.map((type) => (
          <button
            key={type}
            type="button"
            className={`chip ${filter === type ? 'active' : ''}`}
            onClick={() => setFilter(type)}
            style={filter === type ? { borderColor: TYPE_META[type].color } : undefined}
          >
            <i className="dot" style={{ background: TYPE_META[type].color }} />
            {TYPE_META[type].label}
            <span>{counts[type]}</span>
          </button>
        ))}
      </div>

      <div className="list-tools">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search text"
          aria-label="Search chunks"
        />
        <button type="button" className="btn sm ghost" onClick={() => onSelectAll(visible.map((item) => item.chunk.id))}>
          Select {filter === 'all' && !query ? 'all' : 'shown'}
        </button>
        {selectedCount > 0 && (
          <button type="button" className="btn sm ghost" onClick={onClearSelection}>
            Clear
          </button>
        )}
      </div>

      <div className="step-select" role="group" aria-label="Stepped selection">
        <span className="bulk-label">Step</span>
        <input
          type="number"
          min={1}
          max={50}
          value={selectionStep}
          onChange={(event) =>
            onSelectionStepChange(Math.max(1, Math.min(50, Math.floor(Number(event.target.value)) || 1)))
          }
          aria-label="Selection step size"
        />
        <button
          type="button"
          className="btn sm ghost"
          onClick={() => onStepSelect('start')}
          title="Select every Nth chunk from the active chunk back to the start (Alt+↑)"
        >
          ↑ to start
        </button>
        <button
          type="button"
          className="btn sm ghost"
          onClick={() => onStepSelect('end')}
          title="Select every Nth chunk from the active chunk to the end (Alt+↓)"
        >
          ↓ to end
        </button>
      </div>

      {selectedCount > 0 && (
        <div className="bulk-bar">
          <div className="bulk-title">
            {selectedCount} selected
            <button type="button" className="link-btn" onClick={onClearSelection}>
              Clear
            </button>
          </div>
          <div className="bulk-types">
            {TYPE_ORDER.map((type) => (
              <button
                key={type}
                type="button"
                className="type-btn sm"
                onClick={() => onBulkType(type)}
                style={{ '--type-color': TYPE_META[type].color } as React.CSSProperties}
              >
                <i className="dot" />
                {TYPE_META[type].label}
              </button>
            ))}
          </div>
          <div className="bulk-actions">
            <span className="bulk-label">Nudge</span>
            <button type="button" className="btn xs" onClick={() => onBulkShift(-0.1)}>
              −100ms
            </button>
            <button type="button" className="btn xs" onClick={() => onBulkShift(-0.01)}>
              −10ms
            </button>
            <button type="button" className="btn xs" onClick={() => onBulkShift(0.01)}>
              +10ms
            </button>
            <button type="button" className="btn xs" onClick={() => onBulkShift(0.1)}>
              +100ms
            </button>
          </div>
          <div className="bulk-actions">
            <button type="button" className="btn xs" onClick={() => onBulkToggle(false)}>
              Exclude
            </button>
            <button type="button" className="btn xs" onClick={() => onBulkToggle(true)}>
              Include
            </button>
            <button type="button" className="btn xs" onClick={onBulkMerge} disabled={selectedCount < 2}>
              Merge
            </button>
            <button type="button" className="btn xs" onClick={onAddToOutput}>
              Add to sequence
            </button>
            <button type="button" className="btn xs danger" onClick={onBulkDelete}>
              Delete
            </button>
          </div>
        </div>
      )}

      <ul className="chunk-list">
        {visible.map(({ chunk, index }) => {
          const meta = TYPE_META[chunk.type]
          return (
            <li
              key={chunk.id}
              className={`chunk-row ${activeChunkId === chunk.id ? 'active' : ''} ${
                selectedIds.has(chunk.id) ? 'selected' : ''
              } ${chunk.enabled ? '' : 'disabled-chunk'}`}
              style={{ '--chunk-color': meta.color } as React.CSSProperties}
            >
              <input
                type="checkbox"
                checked={selectedIds.has(chunk.id)}
                onChange={() => onToggleSelected(chunk.id)}
                aria-label={`Select chunk ${index + 1}`}
              />
              <button type="button" className="chunk-open" onClick={(event) => onActivate(chunk.id, event.shiftKey)}>
                <span className="chunk-line">
                  <span className="chunk-index">S{index + 1}</span>
                  <span className="chunk-type">
                    <i className="dot" style={{ background: meta.color }} />
                    {chunk.type}-{typeOrdinals.get(chunk.id) ?? 0}
                  </span>
                  <span className="chunk-time">
                    {formatTime(chunk.start)} – {formatTime(chunk.end)}
                  </span>
                </span>
                <span className="chunk-line second">
                  <span className={`chunk-text ${/[\u0600-\u06ff]/.test(chunk.text) ? 'arabic' : ''}`} dir="auto">
                    {chunk.text || 'No transcript text'}
                  </span>
                  {!chunk.enabled && <span className="flag">excluded</span>}
                </span>
              </button>
            </li>
          )
        })}
        {visible.length === 0 && <li className="chunk-empty">No chunks match this filter.</li>}
      </ul>
    </aside>
  )
}
