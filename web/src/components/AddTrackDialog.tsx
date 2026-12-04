import { useState } from 'react'
import { api } from '../api'
import type { Project, TrackRole } from '../types'
import { Modal } from './Modal'

export function AddTrackDialog({
  projectId,
  role,
  onClose,
  onAdded,
}: {
  projectId: string
  role: TrackRole
  onClose: () => void
  onAdded: (project: Project) => void
}) {
  const [mode, setMode] = useState<'path' | 'upload'>('path')
  const [path, setPath] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [variant, setVariant] = useState('')
  const [label, setLabel] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setError(null)

    if (mode === 'path' && !path.trim()) {
      setError('Enter the path to an audio file.')
      return
    }
    if (mode === 'upload' && !file) {
      setError('Choose an audio file to upload.')
      return
    }

    setBusy(true)
    try {
      let project: Project
      if (mode === 'path') {
        project = await api.addTrackFromPath(projectId, {
          path: path.trim(),
          role,
          variant: variant.trim(),
          label: label.trim(),
          notes,
        })
      } else if (file) {
        const form = new FormData()
        form.append('file', file)
        form.append('role', role)
        form.append('variant', variant)
        form.append('label', label)
        form.append('notes', notes)
        project = await api.addTrackUpload(projectId, form)
      } else {
        throw new Error('No file selected')
      }
      onAdded(project)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={role === 'source' ? 'Add source audio' : 'Add replacement audio'}
      subtitle="The file is copied into the project folder. Waveform and loudness are measured once."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" form="add-track-form" className="btn primary" disabled={busy}>
            {busy ? 'Reading audio…' : 'Add track'}
          </button>
        </>
      }
    >
      <form id="add-track-form" className="form-stack" onSubmit={submit}>
        <div className="segmented">
          <button
            type="button"
            className={mode === 'path' ? 'active' : ''}
            onClick={() => setMode('path')}
            disabled={busy}
          >
            File path
          </button>
          <button
            type="button"
            className={mode === 'upload' ? 'active' : ''}
            onClick={() => setMode('upload')}
            disabled={busy}
          >
            Upload
          </button>
        </div>

        {mode === 'path' ? (
          <label>
            <span>Audio file path</span>
            <input
              value={path}
              onChange={(event) => setPath(event.target.value)}
              placeholder="/home/you/audio/episode-01.mp3"
              autoFocus
              disabled={busy}
            />
          </label>
        ) : (
          <label className="file-field">
            <span>Audio file</span>
            <input
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              disabled={busy}
            />
            {file && <span className="muted">{file.name}</span>}
          </label>
        )}

        <div className="two-col">
          <label>
            <span>Variant</span>
            <input
              value={variant}
              onChange={(event) => setVariant(event.target.value)}
              placeholder="Hafs, Warsh, Qalun…"
              disabled={busy}
            />
          </label>
          <label>
            <span>Reciter / label</span>
            <input
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Optional"
              disabled={busy}
            />
          </label>
        </div>

        <label>
          <span>Notes</span>
          <textarea
            value={notes}
            rows={2}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Episode, source link, anything useful"
            disabled={busy}
          />
        </label>

        {busy && (
          <p className="hint">
            Reading audio, measuring loudness and building the waveform. Long episodes can take a minute.
          </p>
        )}
        {error && <p className="form-error">{error}</p>}
      </form>
    </Modal>
  )
}
