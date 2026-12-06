import { useEffect, useState } from 'react'
import type { Chunk, ChunkType, OutputItem, Project, Track, TrackRole } from '../types'
import { TYPE_META, TYPE_ORDER } from '../lib/theme'
import { clamp, formatDuration, formatTime } from '../lib/format'

interface Props {
  project: Project
  chunk: Chunk | null
  chunkTrack: Track | null
  item: OutputItem | null
  onType: (type: ChunkType) => void
  onBoundary: (side: 'start' | 'end', value: number) => void
  onSnapToPlayhead: (side: 'start' | 'end') => void
  onText: (text: string) => void
  onDelete: () => void
  onMergeNext: () => void
  onSplit: () => void
  onToggleEnabled: () => void
  onPlayChunk: () => void
  onSetMapping: (chunkId: string, replacementChunkId: string | null) => void
  onItemChange: (patch: Partial<OutputItem>) => void
  onItemRemove: () => void
  onItemMove: (direction: -1 | 1) => void
  onItemOpenChunk: () => void
  onPatchProject: (patch: Record<string, unknown>) => void
  onPatchTrack: (trackId: string, patch: Record<string, unknown>) => void
  onDeleteTrack: (trackId: string) => void
  onOpenAddTrack: (role: TrackRole) => void
  onCollapse?: () => void
}

function TimeInput({
  value,
  min,
  max,
  onCommit,
  label,
}: {
  value: number
  min: number
  max: number
  onCommit: (value: number) => void
  label: string
}) {
  const [text, setText] = useState(value.toFixed(3))
  useEffect(() => setText(value.toFixed(3)), [value])

  const commit = () => {
    const parsed = Number(text)
    if (!Number.isFinite(parsed)) {
      setText(value.toFixed(3))
      return
    }
    onCommit(clamp(parsed, min, max))
  }

  return (
    <input
      className="time-input"
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      inputMode="decimal"
      aria-label={label}
    />
  )
}

function NumberField({
  value,
  min,
  max,
  step = 1,
  onCommit,
  suffix,
}: {
  value: number
  min: number
  max: number
  step?: number
  onCommit: (value: number) => void
  suffix?: string
}) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  return (
    <span className="number-field">
      <input
        type="number"
        value={text}
        min={min}
        max={max}
        step={step}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          const parsed = Number(text)
          if (Number.isFinite(parsed)) onCommit(clamp(parsed, min, max))
          else setText(String(value))
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {suffix && <span className="suffix">{suffix}</span>}
    </span>
  )
}

function ChunkDetails({
  project,
  chunk,
  track,
  onType,
  onBoundary,
  onSnapToPlayhead,
  onText,
  onDelete,
  onMergeNext,
  onSplit,
  onToggleEnabled,
  onPlayChunk,
  onSetMapping,
}: Pick<
  Props,
  | 'project'
  | 'onType'
  | 'onBoundary'
  | 'onSnapToPlayhead'
  | 'onText'
  | 'onDelete'
  | 'onMergeNext'
  | 'onSplit'
  | 'onToggleEnabled'
  | 'onPlayChunk'
  | 'onSetMapping'
> & { chunk: Chunk; track: Track }) {
  const index = track.chunks.findIndex((item) => item.id === chunk.id)
  const previous = track.chunks[index - 1]
  const next = track.chunks[index + 1]
  const startMin = previous ? previous.start + 0.02 : 0
  const endMax = next ? next.end - 0.02 : track.duration
  const meta = TYPE_META[chunk.type]

  const replacement = project.tracks.find((item) => item.role === 'replacement')
  const mappedId = project.mappings[chunk.id] || ''
  const isReplaceable =
    track.role === 'source' && project.settings.replaceTypes.includes(chunk.type) && Boolean(replacement)
  const mappingOptions = (replacement?.chunks || []).filter(
    (candidate) => candidate.type === chunk.type || candidate.id === mappedId,
  )
  const mappedChunk = mappingOptions.find((candidate) => candidate.id === mappedId)
  const chunkLength = chunk.end - chunk.start

  return (
    <div className="inspector-body">
      <header className="inspector-head">
        <div>
          <span className="inspector-kicker">
            {track.role === 'source' ? 'Source' : 'Replacement'} · #{index + 1} · {chunkLength.toFixed(2)}s
          </span>
          <span className="inspector-title">
            <i className="dot" style={{ background: meta.color }} />
            {meta.label}
            {!chunk.enabled && <span className="flag">excluded</span>}
          </span>
        </div>
        <button type="button" className="btn sm primary" onClick={onPlayChunk}>
          Play
        </button>
      </header>

      <div className="type-picker" role="group" aria-label="Chunk type">
        {TYPE_ORDER.map((type) => (
          <button
            key={type}
            type="button"
            className={`type-btn ${chunk.type === type ? 'active' : ''}`}
            style={{ '--type-color': TYPE_META[type].color } as React.CSSProperties}
            onClick={() => onType(type)}
          >
            <i className="dot" />
            {TYPE_META[type].label}
          </button>
        ))}
      </div>

      <section className="control-block">
        <div className="control-head">
          <span>Transcript text</span>
          <span className="control-value">{chunk.text.length} chars</span>
        </div>
        <textarea
          value={chunk.text}
          rows={3}
          dir="auto"
          className={/[\u0600-\u06ff]/.test(chunk.text) ? 'arabic' : ''}
          onChange={(event) => onText(event.target.value)}
          placeholder="Optional text for this chunk"
        />
      </section>

      <section className="control-block">
        <div className="control-head">
          <span>Start</span>
          <div className="inline-row">
            <span className="control-value">{formatTime(chunk.start)}</span>
            <button
              type="button"
              className="btn xs"
              onClick={() => onSnapToPlayhead('start')}
              title="Snap start boundary to current playhead"
            >
              Snap to playhead
            </button>
          </div>
        </div>
        <input
          type="range"
          min={startMin}
          max={Math.max(startMin, chunk.end - 0.02)}
          step={0.001}
          value={chunk.start}
          onChange={(event) => onBoundary('start', Number(event.target.value))}
          aria-label="Chunk start"
        />
        <div className="inline-row">
          <TimeInput
            value={chunk.start}
            min={startMin}
            max={chunk.end - 0.02}
            onCommit={(value) => onBoundary('start', value)}
            label="Chunk start in seconds"
          />
          <span className="muted">seconds</span>
          <div className="nudge-group">
            {[-0.1, -0.01, 0.01, 0.1].map((delta) => (
              <button
                key={delta}
                type="button"
                className="btn xs"
                onClick={() => onBoundary('start', chunk.start + delta)}
              >
                {delta > 0 ? '+' : '−'}
                {Math.abs(delta * 1000)}ms
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="control-block">
        <div className="control-head">
          <span>End</span>
          <div className="inline-row">
            <span className="control-value">{formatTime(chunk.end)}</span>
            <button
              type="button"
              className="btn xs"
              onClick={() => onSnapToPlayhead('end')}
              title="Snap end boundary to current playhead"
            >
              Snap to playhead
            </button>
          </div>
        </div>
        <input
          type="range"
          min={Math.min(chunk.start + 0.02, endMax)}
          max={endMax}
          step={0.001}
          value={chunk.end}
          onChange={(event) => onBoundary('end', Number(event.target.value))}
          aria-label="Chunk end"
        />
        <div className="inline-row">
          <TimeInput
            value={chunk.end}
            min={chunk.start + 0.02}
            max={endMax}
            onCommit={(value) => onBoundary('end', value)}
            label="Chunk end in seconds"
          />
          <span className="muted">seconds</span>
          <div className="nudge-group">
            {[-0.1, -0.01, 0.01, 0.1].map((delta) => (
              <button
                key={delta}
                type="button"
                className="btn xs"
                onClick={() => onBoundary('end', chunk.end + delta)}
              >
                {delta > 0 ? '+' : '−'}
                {Math.abs(delta * 1000)}ms
              </button>
            ))}
          </div>
        </div>
      </section>

      <div className="duration-line">
        Length <strong>{chunkLength.toFixed(3)}s</strong>
        {previous && <span>Previous ends at {formatTime(previous.end)}</span>}
        {next && <span>Next starts at {formatTime(next.start)}</span>}
      </div>

      {isReplaceable && replacement && (
        <section className="control-block">
          <div className="control-head">
            <span>Replacement chunk</span>
            {mappedChunk && <span className="control-value">{formatDuration(mappedChunk.end - mappedChunk.start)}</span>}
          </div>
          <select
            value={mappedId}
            onChange={(event) => onSetMapping(chunk.id, event.target.value || null)}
            aria-label="Replacement chunk"
          >
            <option value="">Auto · next unused {TYPE_META[chunk.type].label.toLowerCase()}</option>
            {mappingOptions.map((candidate, candidateIndex) => (
              <option key={candidate.id} value={candidate.id}>
                {formatTime(candidate.start)} · {(candidate.end - candidate.start).toFixed(2)}s · chunk {candidateIndex + 1}
              </option>
            ))}
          </select>
          <p className="hint">
            {mappedChunk
              ? `Slots into ${chunkLength.toFixed(2)}s. ${
                  project.settings.defaultFit ? 'Fit is applied on build.' : 'Fit is off, so the timeline grows.'
                }`
              : 'Auto-pairing uses the next unused chunk of the same type.'}
          </p>
          {mappedChunk && Math.abs(mappedChunk.end - mappedChunk.start - chunkLength) > 0.4 && (
            <p className="hint warn">
              Length differs by {(mappedChunk.end - mappedChunk.start - chunkLength).toFixed(2)}s.
            </p>
          )}
        </section>
      )}

      {track.role === 'source' && !project.settings.replaceTypes.includes(chunk.type) && (
        <p className="hint">
          This type stays from the source. Add it to “Replace types” in project settings to swap it.
        </p>
      )}

      <div className="action-grid">
        <button type="button" className="btn sm" onClick={onSplit}>
          Split at playhead
        </button>
        <button type="button" className="btn sm" onClick={onToggleEnabled}>
          {chunk.enabled ? 'Exclude chunk' : 'Include chunk'}
        </button>
        <button type="button" className="btn sm" onClick={onMergeNext} disabled={!next}>
          Merge with next
        </button>
        <button type="button" className="btn sm danger" onClick={onDelete}>
          Delete chunk
        </button>
      </div>
      <p className="hint">
        Delete removes the boundary and gives the audio to the neighbouring chunk. Exclude keeps it but skips it in
        the sequence.
      </p>
    </div>
  )
}

function ItemDetails({
  project,
  item,
  onItemChange,
  onItemRemove,
  onItemMove,
  onItemOpenChunk,
}: Pick<Props, 'project' | 'onItemChange' | 'onItemRemove' | 'onItemMove' | 'onItemOpenChunk'> & {
  item: OutputItem
}) {
  const index = project.output.items.findIndex((candidate) => candidate.id === item.id)
  const track = project.tracks.find((candidate) => candidate.id === item.trackId)
  const meta = TYPE_META[item.type]
  const length = item.end - item.start

  return (
    <div className="inspector-body">
      <header className="inspector-head">
        <div>
          <span className="inspector-kicker">
            Sequence item {index + 1} of {project.output.items.length}
          </span>
          <span className="inspector-title">
            <i className="dot" style={{ background: meta.color }} />
            {meta.label}
            <span className={`mini-role ${track?.role || 'source'}`}>{track?.role === 'replacement' ? 'R' : 'S'}</span>
          </span>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={onItemRemove}
          aria-label="Remove from sequence"
          title="Remove from sequence"
        >
          ×
        </button>
      </header>

      {item.fallback && (
        <p className="hint warn">
          No replacement chunk was available, so this verse still uses the source audio.
        </p>
      )}

      <div className="stat-grid">
        <div>
          <span>Starts</span>
          <strong>{formatTime(item.start)}</strong>
        </div>
        <div>
          <span>Ends</span>
          <strong>{formatTime(item.end)}</strong>
        </div>
        <div>
          <span>Source length</span>
          <strong>{length.toFixed(2)}s</strong>
        </div>
        <div>
          <span>In sequence</span>
          <strong>{formatDuration(item.fit && item.fitTarget ? item.fitTarget : length)}</strong>
        </div>
      </div>

      <section className="control-block">
        <div className="control-head">
          <span>Fit to slot</span>
          <label className="check-inline">
            <input
              type="checkbox"
              checked={item.fit}
              onChange={(event) => onItemChange({ fit: event.target.checked })}
            />
            Enabled
          </label>
        </div>
        <div className="inline-row">
          <TimeInput
            value={item.fitTarget ?? length}
            min={0.05}
            max={project.tracks.find((candidate) => candidate.id === item.trackId)?.duration || length}
            onCommit={(value) => onItemChange({ fit: true, fitTarget: value })}
            label="Fit target in seconds"
          />
          <span className="muted">seconds</span>
        </div>
        <p className="hint">Fit stretches or squeezes the replacement so the result keeps the source timing.</p>
      </section>

      {item.text && (
        <section className="control-block">
          <div className="control-head">
            <span>Text</span>
          </div>
          <p className={`item-text ${/[\u0600-\u06ff]/.test(item.text) ? 'arabic' : ''}`} dir="auto">
            {item.text}
          </p>
        </section>
      )}

      <div className="action-grid">
        <button type="button" className="btn sm" onClick={() => onItemMove(-1)} disabled={index <= 0}>
          Move earlier
        </button>
        <button
          type="button"
          className="btn sm"
          onClick={() => onItemMove(1)}
          disabled={index >= project.output.items.length - 1}
        >
          Move later
        </button>
        <button type="button" className="btn sm" onClick={onItemOpenChunk}>
          Open source chunk
        </button>
        <button type="button" className="btn sm danger" onClick={onItemRemove}>
          Remove
        </button>
      </div>
    </div>
  )
}

function TrackDetails({
  track,
  onPatch,
  onDelete,
}: {
  track: Track
  onPatch: (patch: Record<string, unknown>) => void
  onDelete: () => void
}) {
  const [label, setLabel] = useState(track.label)
  const [variant, setVariant] = useState(track.variant)
  const [notes, setNotes] = useState(track.notes)

  useEffect(() => {
    setLabel(track.label)
    setVariant(track.variant)
    setNotes(track.notes)
  }, [track.id, track.label, track.variant, track.notes])

  const dirty = label !== track.label || variant !== track.variant || notes !== track.notes

  return (
    <div className="track-details">
      <div className="track-details-head">
        <span className={`role-chip ${track.role}`}>{track.role === 'source' ? 'Source' : 'Replacement'}</span>
        <span className="muted">{formatDuration(track.duration)}</span>
      </div>
      <label>
        <span>Variant</span>
        <input value={variant} onChange={(event) => setVariant(event.target.value)} placeholder="Hafs, Warsh…" />
      </label>
      <label>
        <span>Reciter / label</span>
        <input value={label} onChange={(event) => setLabel(event.target.value)} />
      </label>
      <label>
        <span>Notes</span>
        <textarea value={notes} rows={2} onChange={(event) => setNotes(event.target.value)} />
      </label>
      <div className="inline-row spread">
        <button type="button" className="btn sm" disabled={!dirty} onClick={() => onPatch({ label, variant, notes })}>
          Save details
        </button>
        <button type="button" className="btn sm danger" onClick={onDelete}>
          Remove track
        </button>
      </div>
    </div>
  )
}

function SettingsPanel({ project, onPatchProject }: Pick<Props, 'project' | 'onPatchProject'>) {
  return (
    <div className="settings-panel">
      <h3>Replace types</h3>
      <p className="hint">When a source chunk has one of these types, the sequence uses a replacement chunk.</p>
      <div className="check-list">
        {TYPE_ORDER.map((type) => (
          <label key={type} className="check-inline">
            <input
              type="checkbox"
              checked={project.settings.replaceTypes.includes(type)}
              onChange={(event) => {
                const next = event.target.checked
                  ? [...project.settings.replaceTypes, type]
                  : project.settings.replaceTypes.filter((item) => item !== type)
                onPatchProject({ settings: { ...project.settings, replaceTypes: next } })
              }}
            />
            <i className="dot" style={{ background: TYPE_META[type].color }} />
            {TYPE_META[type].label}
          </label>
        ))}
      </div>

      <h3>Rendering</h3>
      <label className="check-inline">
        <input
          type="checkbox"
          checked={project.settings.defaultFit}
          onChange={(event) =>
            onPatchProject({ settings: { ...project.settings, defaultFit: event.target.checked } })
          }
        />
        Fit replacements to their slot by default
      </label>
      <div className="settings-row">
        <span>Fade at cuts</span>
        <NumberField
          value={project.settings.fadeMs}
          min={0}
          max={200}
          onCommit={(value) => onPatchProject({ settings: { ...project.settings, fadeMs: value } })}
          suffix="ms"
        />
      </div>
      <div className="settings-row">
        <span>Build bitrate</span>
        <select
          value={project.settings.buildBitrate}
          onChange={(event) =>
            onPatchProject({ settings: { ...project.settings, buildBitrate: Number(event.target.value) } })
          }
        >
          {[128, 192, 256, 320].map((bitrate) => (
            <option key={bitrate} value={bitrate}>
              {bitrate} kbps
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

export function Inspector(props: Props) {
  const { project, chunk, chunkTrack, item } = props
  const tracks = project.tracks
  const missingRoles: TrackRole[] = (['source', 'replacement'] as TrackRole[]).filter(
    (role) => !tracks.some((track) => track.role === role),
  )

  const panelTitle = chunk && chunkTrack ? 'Chunk inspector' : item ? 'Sequence item' : 'Project setup'

  return (
    <aside className="inspector">
      <div className="inspector-topbar">
        <span className="inspector-topbar-title">{panelTitle}</span>
        {props.onCollapse && (
          <button
            type="button"
            className="pane-collapse-btn"
            onClick={props.onCollapse}
            title="Hide inspector sidebar"
            aria-label="Hide inspector sidebar"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M6 3.5 10.5 8 6 12.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
      </div>

      {chunk && chunkTrack ? (
        <ChunkDetails
          project={project}
          chunk={chunk}
          track={chunkTrack}
          onType={props.onType}
          onBoundary={props.onBoundary}
          onSnapToPlayhead={props.onSnapToPlayhead}
          onText={props.onText}
          onDelete={props.onDelete}
          onMergeNext={props.onMergeNext}
          onSplit={props.onSplit}
          onToggleEnabled={props.onToggleEnabled}
          onPlayChunk={props.onPlayChunk}
          onSetMapping={props.onSetMapping}
        />
      ) : item ? (
        <ItemDetails
          project={project}
          item={item}
          onItemChange={props.onItemChange}
          onItemRemove={props.onItemRemove}
          onItemMove={props.onItemMove}
          onItemOpenChunk={props.onItemOpenChunk}
        />
      ) : (
        <div className="inspector-body">
        <header className="inspector-head">
          <div>
            <span className="inspector-kicker">Nothing selected</span>
            <span className="inspector-title">Project setup</span>
          </div>
        </header>

        <p className="hint">
          Select a chunk on a waveform or in the list to trim it. Drag a region edge for coarse cuts, then use the
          sliders and nudge buttons for sample-accurate boundaries.
        </p>

        {missingRoles.length > 0 && (
          <div className="missing-tracks">
            {missingRoles.map((role) => (
              <button
                key={role}
                type="button"
                className="btn sm"
                onClick={() => props.onOpenAddTrack(role)}
              >
                Add {role === 'source' ? 'source' : 'replacement'} audio
              </button>
            ))}
          </div>
        )}

        <SettingsPanel project={project} onPatchProject={props.onPatchProject} />

        <h3 className="section-title">Tracks</h3>
        {tracks.map((track) => (
          <TrackDetails
            key={track.id}
            track={track}
            onPatch={(patch) => props.onPatchTrack(track.id, patch)}
            onDelete={() => props.onDeleteTrack(track.id)}
          />
        ))}
        {tracks.length === 0 && <p className="hint">No tracks yet.</p>}
        </div>
      )}
    </aside>
  )
}
