import { useMemo, useState } from 'react'
import type { ChunkType, Job, Project } from '../types'
import { TYPE_META, TYPE_ORDER } from '../lib/theme'
import { formatDuration, formatTime } from '../lib/format'

interface Props {
  project: Project
  selectedItemId: string | null
  previewJob: Job | null
  onSelectItem: (itemId: string | null) => void
  onAuto: (mode: 'replace' | 'source' | 'types', types?: ChunkType[]) => void
  onClear: () => void
  onReorder: (from: number, to: number) => void
  onPreview: () => void
  onBuild: () => void
}

export function OutputPanel({
  project,
  selectedItemId,
  previewJob,
  onSelectItem,
  onAuto,
  onClear,
  onReorder,
  onPreview,
  onBuild,
}: Props) {
  const items = project.output.items
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [typeSelection, setTypeSelection] = useState<ChunkType[]>(['verse', 'tafsir'])

  const total = useMemo(
    () => items.reduce((sum, item) => sum + (item.fit && item.fitTarget ? item.fitTarget : item.end - item.start), 0),
    [items],
  )

  const replaceLabel = project.settings.replaceTypes.length
    ? project.settings.replaceTypes.map((type) => TYPE_META[type].label.toLowerCase()).join(' + ')
    : 'nothing'

  const reorder = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0) return
    onReorder(from, to)
  }

  const jobRunning = Boolean(previewJob && (previewJob.status === 'running' || previewJob.status === 'queued'))
  const sourceTrack = project.tracks.find((track) => track.role === 'source')
  const hasSourceChunks = Boolean(sourceTrack && sourceTrack.chunks.length > 0)
  const hasReplacement = project.tracks.some((track) => track.role === 'replacement')

  return (
    <section className="output-panel" aria-labelledby="output-title">
      <header className="output-head">
        <div className="output-title">
          <h2 id="output-title">Output sequence</h2>
          <span className="count">{items.length}</span>
          <span className="muted">{formatDuration(total)}</span>
          {project.output.stale && <span className="flag warn">needs rebuild</span>}
        </div>
        <div className="output-actions">
          {jobRunning && previewJob && (
            <span className="job-inline">
              {previewJob.phase} {Math.round(previewJob.progress * 100)}%
            </span>
          )}
          <button type="button" className="btn sm" onClick={onPreview} disabled={!items.length || jobRunning}>
            {jobRunning ? 'Previewing…' : 'Preview'}
          </button>
          <button type="button" className="btn sm primary" onClick={onBuild} disabled={!items.length}>
            Build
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
        <div className="seq-scroll">
          <div className="seq-track">
            {items.map((item, index) => {
              const meta = TYPE_META[item.type]
              const length = item.fit && item.fitTarget ? item.fitTarget : item.end - item.start
              const track = project.tracks.find((candidate) => candidate.id === item.trackId)
              return (
                <div key={item.id} className={`seq-slot ${dragOver === index ? 'drop-target' : ''}`}>
                  <button
                    type="button"
                    className={`seq-item ${selectedItemId === item.id ? 'active' : ''} ${
                      dragFrom === index ? 'dragging' : ''
                    }`}
                    style={{
                      '--type-color': meta.color,
                      width: `${Math.max(68, Math.min(216, length * 4))}px`,
                    } as React.CSSProperties}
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
                    onClick={() => onSelectItem(item.id)}
                  >
                    <span className="seq-top">
                      <span className="seq-index">{index + 1}</span>
                      <span className="seq-role">{track?.role === 'replacement' ? 'R' : 'S'}</span>
                      {item.fit && <span className="seq-fit">fit</span>}
                      {item.fallback && <span className="seq-warn">!</span>}
                    </span>
                    <span className="seq-type">{meta.label}</span>
                    <span className="seq-bottom">
                      <span>{length.toFixed(2)}s</span>
                      <span>{formatTime(item.start, { ms: false })}</span>
                    </span>
                  </button>
                </div>
              )
            })}
            <div
              className={`seq-slot end-slot ${dragOver === items.length ? 'drop-target' : ''}`}
              onDragOver={(event) => {
                event.preventDefault()
                setDragOver(items.length)
              }}
              onDrop={(event) => {
                event.preventDefault()
                if (dragFrom !== null) reorder(dragFrom, items.length - 1)
                setDragFrom(null)
                setDragOver(null)
              }}
            >
              <span className="seq-end">end</span>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
