import { useState } from 'react'
import { api } from '../api'
import type { ChunkType, Project, Track } from '../types'
import { TYPE_META, TYPE_ORDER } from '../lib/theme'
import { Modal } from './Modal'

export function SplitDialog({
  projectId,
  track,
  onClose,
  onApplied,
}: {
  projectId: string
  track: Track
  onClose: () => void
  onApplied: (project: Project) => void
}) {
  const [tab, setTab] = useState<'transcript' | 'silence'>('transcript')
  const [file, setFile] = useState<File | null>(null)
  const [type, setType] = useState<ChunkType>('verse')
  const [threshold, setThreshold] = useState(-35)
  const [minSilence, setMinSilence] = useState(0.6)
  const [preserveTypes, setPreserveTypes] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const runTranscript = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!file) {
      setError('Choose a transcript file first.')
      return
    }
    if (!window.confirm('Replace the current chunks on this track with the transcript cues?')) return
    setBusy(true)
    setError(null)
    try {
      const project = await api.importTranscript(projectId, track.id, file, type, preserveTypes)
      onApplied(project)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const runSavedTranscript = async () => {
    if (!window.confirm('Re-apply the saved transcript cues? Existing chunk types are kept where they overlap.')) return
    setBusy(true)
    setError(null)
    try {
      const project = await api.applyTranscript(projectId, track.id, type, preserveTypes)
      onApplied(project)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const runSilence = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!window.confirm('Replace the current chunks on this track with pause-based splits?')) return
    setBusy(true)
    setError(null)
    try {
      const project = await api.silenceSplit(projectId, track.id, {
        thresholdDb: threshold,
        minSilence,
        type,
      })
      onApplied(project)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  const typePicker = (
    <label>
      <span>Type for every new chunk</span>
      <select value={type} onChange={(event) => setType(event.target.value as ChunkType)} disabled={busy}>
        {TYPE_ORDER.map((item) => (
          <option key={item} value={item}>
            {TYPE_META[item].label}
          </option>
        ))}
      </select>
    </label>
  )

  return (
    <Modal
      title={`Split ${track.variant || track.label || 'track'}`}
      subtitle={`${track.chunks.length} chunks currently on this track. Splitting replaces them.`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            form={tab === 'transcript' ? 'split-transcript-form' : 'split-silence-form'}
            className="btn primary"
            disabled={busy}
          >
            {busy ? 'Splitting…' : tab === 'transcript' ? 'Split from transcript' : 'Split on pauses'}
          </button>
        </>
      }
    >
      <div className="segmented modal-tabs">
        <button type="button" className={tab === 'transcript' ? 'active' : ''} onClick={() => setTab('transcript')}>
          Transcript
        </button>
        <button type="button" className={tab === 'silence' ? 'active' : ''} onClick={() => setTab('silence')}>
          Pauses
        </button>
      </div>

      {tab === 'transcript' ? (
        <form id="split-transcript-form" className="form-stack" onSubmit={runTranscript}>
          {track.transcript && track.transcript.cues.length > 0 && (
            <div className="saved-transcript">
              <div>
                <strong>Saved transcript</strong>
                <span className="muted">
                  {track.transcript.fileName} · {track.transcript.cues.length} cues
                </span>
              </div>
              <button type="button" className="btn sm" onClick={runSavedTranscript} disabled={busy}>
                Re-apply saved cues
              </button>
            </div>
          )}
          <label className="file-field">
            <span>Transcript file</span>
            <input
              type="file"
              accept=".srt,.vtt,.json,.txt"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              disabled={busy}
            />
            {file && <span className="muted">{file.name}</span>}
          </label>
          <p className="hint">
            Accepts SRT, WebVTT, Whisper JSON, or a JSON array with start/end cues. Each cue becomes one chunk, and
            cuts land in the middle of the silence between cues. The cues are stored on the track, so you can re-apply
            them later without uploading the file again.
          </p>
          {typePicker}
          <label className="check-inline">
            <input
              type="checkbox"
              checked={preserveTypes}
              onChange={(event) => setPreserveTypes(event.target.checked)}
              disabled={busy}
            />
            Keep the types and exclusions of chunks that overlap the new cuts
          </label>
        </form>
      ) : (
        <form id="split-silence-form" className="form-stack" onSubmit={runSilence}>
          <label>
            <span>
              Silence threshold <strong>{threshold} dB</strong>
            </span>
            <input
              type="range"
              min={-60}
              max={-15}
              step={1}
              value={threshold}
              onChange={(event) => setThreshold(Number(event.target.value))}
              disabled={busy}
            />
          </label>
          <label>
            <span>
              Minimum pause <strong>{minSilence.toFixed(2)}s</strong>
            </span>
            <input
              type="range"
              min={0.2}
              max={3}
              step={0.05}
              value={minSilence}
              onChange={(event) => setMinSilence(Number(event.target.value))}
              disabled={busy}
            />
          </label>
          <p className="hint">
            Useful for the replacement reading when no transcript exists. Lower the threshold if quiet recitation is
            being missed; raise it if breaths create false cuts.
          </p>
          {typePicker}
        </form>
      )}

      {error && <p className="form-error">{error}</p>}
    </Modal>
  )
}
