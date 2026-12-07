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
  const isFiltered = filter !== 'all' || query.trim().length > 0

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

      <div className="list-filterbar">
        <label className="search-field">
          <span className="sr-only">Search chunks</span>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="m10.2 10.2 3 3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search"
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              title="Clear search"
            >
              ×
            </button>
          )}
        </label>
        <select
          className="list-filter"
          value={filter}
          onChange={(event) => setFilter(event.target.value as ChunkType | 'all')}
          aria-label="Filter chunks by type"
          title="Filter the list by chunk type"
        >
          <option value="all">All types · {counts.all}</option>
          {TYPE_ORDER.map((type) => (
            <option key={type} value={type}>
              {TYPE_META[type].label} · {counts[type]}
            </option>
          ))}
        </select>
      </div>

      <div className="list-tools">
        <button
          type="button"
          className="btn xs ghost"
          onClick={() => onSelectAll(visible.map((item) => item.chunk.id))}
          disabled={visible.length === 0}
          title={isFiltered ? 'Select the chunks currently shown' : 'Select every chunk in this track'}
          aria-label={isFiltered ? 'Select the chunks currently shown' : 'Select every chunk in this track'}
        >
          {isFiltered ? 'Select shown' : 'Select all'}
        </button>
        <span className="auto-sep" />
        <label className="step-inline" title="Select every Nth chunk from the active chunk">
          <span>Every</span>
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
        </label>
        <button
          type="button"
          className="btn xs ghost step-arrow"
          onClick={() => onStepSelect('start')}
          title="Select every Nth chunk back to the start (Alt+↑)"
          aria-label="Select stepped chunks to the start"
        >
          ↑
        </button>
        <button
          type="button"
          className="btn xs ghost step-arrow"
          onClick={() => onStepSelect('end')}
          title="Select every Nth chunk to the end (Alt+↓)"
          aria-label="Select stepped chunks to the end"
        >
          ↓
        </button>
      </div>

      {isFiltered && (
        <p className="list-status">
          Showing {visible.length} of {counts.all}
        </p>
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
                  <span
                    className="chunk-time"
                    title={`${formatTime(chunk.start)} – ${formatTime(chunk.end)}`}
                  >
                    {formatTime(chunk.start, { ms: false })} – {formatTime(chunk.end, { ms: false })}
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

      {selectedCount > 0 && (
        <div className="bulk-bar">
          <div className="bulk-head">
            <div className="bulk-title">
              <strong>Bulk edit</strong>
              <span className="bulk-count">{selectedCount} selected</span>
            </div>
            <button
              type="button"
              className="bulk-close"
              onClick={onClearSelection}
              aria-label="Clear selection"
              title="Clear selection"
            >
              ×
            </button>
          </div>
          <div className="bulk-row">
            <span className="bar-label">Type</span>
            <select
              className="bulk-type-select"
              value=""
              onChange={(event) => {
                const value = event.target.value
                if (value) onBulkType(value as ChunkType)
              }}
              aria-label="Set the type of the selected chunks"
              title="Set the type of the selected chunks"
            >
              <option value="">Set type…</option>
              {TYPE_ORDER.map((type) => (
                <option key={type} value={type}>
                  {TYPE_META[type].label}
                </option>
              ))}
            </select>
          </div>
          <div className="bulk-row">
            <span className="bar-label">Nudge</span>
            <div className="bulk-nudge-grid">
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
          </div>
          <div className="bulk-actions">
            <button type="button" className="btn xs primary bulk-primary" onClick={onAddToOutput}>
              Add to sequence
            </button>
            <button type="button" className="btn xs danger bulk-delete" onClick={onBulkDelete}>
              Delete
            </button>
            <button type="button" className="btn xs" onClick={() => onBulkToggle(false)}>
              Exclude
            </button>
            <button type="button" className="btn xs" onClick={() => onBulkToggle(true)}>
              Include
            </button>
            <button type="button" className="btn xs" onClick={onBulkMerge} disabled={selectedCount < 2}>
              Merge
            </button>
          </div>
        </div>
      )}
    </aside>
  )
}
