import { useState } from 'react'
import type { Build, Job, Project } from '../types'
import { buildDownloadUrl } from '../api'
import { formatBytes, formatDuration, timeAgo } from '../lib/format'
import { BUILD_TOKENS, DEFAULT_BUILD_TEMPLATE, renderBuildName } from '../lib/build-name'
import { Modal } from './Modal'

interface BuildOptions {
  fileName: string
  bitrate: number
  exportMode: 'single' | 'types'
  template: string
}

export function BuildDialog({
  project,
  job,
  result,
  onClose,
  onStart,
  onDeleteBuild,
  onTemplateChange,
}: {
  project: Project
  job: Job | null
  result: Build[] | null
  onClose: () => void
  onStart: (options: BuildOptions) => void
  onDeleteBuild: (build: Build) => void
  onTemplateChange: (template: string) => void
}) {
  const initialTemplate = project.settings.buildTemplate || DEFAULT_BUILD_TEMPLATE
  const [template, setTemplate] = useState(initialTemplate)
  const [fileName, setFileName] = useState('')
  const [bitrate, setBitrate] = useState(project.settings.buildBitrate)
  const [exportMode, setExportMode] = useState<'single' | 'types'>('single')
  const [copied, setCopied] = useState<string | null>(null)

  const running = Boolean(job && (job.status === 'running' || job.status === 'queued'))
  const builds = project.builds || []

  const updateTemplate = (value: string) => {
    setTemplate(value)
  }

  const insertToken = (token: string) => {
    setTemplate(`${template}${token}`)
  }

  const hasTypeToken = /\{type\}/i.test(template)
  const previewType = exportMode === 'types' ? project.output.items[0]?.type || 'verse' : null
  const previewName = `${renderBuildName(fileName.trim() || template, project, {
    type: previewType,
    bitrate,
  })}${exportMode === 'types' && !hasTypeToken ? `-<type>` : ''}.mp3`

  const copyPath = async (build: Build) => {
    try {
      await navigator.clipboard.writeText(build.path)
      setCopied(build.id)
      window.setTimeout(() => setCopied(null), 1600)
    } catch {
      setCopied(null)
    }
  }

  return (
    <Modal
      title="Build the result"
      subtitle="Cuts, fits and merges are applied now. The result timeline is a live preview; builds are kept in the project."
      onClose={onClose}
      width={620}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={running}>
            {running ? 'Building…' : 'Close'}
          </button>
          <button
            type="submit"
            form="build-form"
            className="btn primary"
            disabled={running || !project.output.items.length}
          >
            {running ? 'Building…' : 'Start build'}
          </button>
        </>
      }
    >
      <form
        id="build-form"
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (running) return
          onTemplateChange(template)
          onStart({
            fileName: fileName.trim(),
            bitrate,
            exportMode,
            template,
          })
        }}
      >
        <label>
          <span>File name template</span>
          <input
            value={template}
            onChange={(event) => updateTemplate(event.target.value)}
            onBlur={() => onTemplateChange(template)}
            disabled={running}
            spellCheck={false}
          />
        </label>
        <div className="token-row" aria-label="Template tokens">
          {BUILD_TOKENS.map((item) => (
            <button
              key={item.token}
              type="button"
              className="chip sm"
              onClick={() => insertToken(item.token)}
              disabled={running}
              title={`Insert ${item.token}`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="two-col">
          <label>
            <span>File name override</span>
            <input
              value={fileName}
              onChange={(event) => setFileName(event.target.value)}
              placeholder={renderBuildName(template, project, { bitrate })}
              disabled={running}
            />
          </label>
          <label>
            <span>Bitrate</span>
            <select value={bitrate} onChange={(event) => setBitrate(Number(event.target.value))} disabled={running}>
              {[128, 192, 256, 320].map((value) => (
                <option key={value} value={value}>
                  {value} kbps
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="hint">
          Preview: <code>{previewName}</code>
          {exportMode === 'types' ? ' · one file per type' : ''}
        </p>
        <label>
          <span>Export</span>
          <select
            value={exportMode}
            onChange={(event) => setExportMode(event.target.value as 'single' | 'types')}
            disabled={running}
          >
            <option value="single">One merged file</option>
            <option value="types">One file per chunk type</option>
          </select>
        </label>
        <p className="hint">
          {project.output.items.length} items ·{' '}
          {formatDuration(
            project.output.items.reduce(
              (sum, item) => sum + (item.fit && item.fitTarget ? item.fitTarget : item.end - item.start),
              0,
            ),
          )}{' '}
          expected. MP3 at {bitrate} kbps.
        </p>
      </form>

      {job && (running || job.status === 'error') && (
        <div className={`job-box ${job.status === 'error' ? 'error' : ''}`}>
          <div className="job-line">
            <span>{job.status === 'error' ? job.error : job.phase}</span>
            <span>{Math.round(job.progress * 100)}%</span>
          </div>
          <div className="progress">
            <span style={{ width: `${Math.round(job.progress * 100)}%` }} />
          </div>
          {job.detail && job.status !== 'error' && <span className="muted">{job.detail}</span>}
        </div>
      )}

      {result && result.length > 0 && (
        <div className="build-result">
          <h3>Just built</h3>
          {result.map((build) => (
            <BuildRow
              key={build.id}
              projectId={project.id}
              build={build}
              copied={copied === build.id}
              onCopy={() => copyPath(build)}
            />
          ))}
        </div>
      )}

      <div className="build-list">
        <h3>Builds</h3>
        {builds.length === 0 ? (
          <p className="hint">No builds yet.</p>
        ) : (
          builds.map((build) => (
            <div key={build.id} className="build-row">
              <BuildRow
                projectId={project.id}
                build={build}
                copied={copied === build.id}
                onCopy={() => copyPath(build)}
              />
              <button
                type="button"
                className="icon-btn"
                onClick={() => onDeleteBuild(build)}
                aria-label={`Delete ${build.fileName}`}
                title="Delete build"
              >
                ×
              </button>
            </div>
          ))
        )}
      </div>
    </Modal>
  )
}

function BuildRow({
  projectId,
  build,
  copied,
  onCopy,
}: {
  projectId: string
  build: Build
  copied: boolean
  onCopy: () => void
}) {
  return (
    <div className="build-item">
      <div className="build-main">
        <a className="build-name" href={buildDownloadUrl(projectId, build)} download={build.fileName}>
          {build.fileName}
        </a>
        <span className="build-meta">
          {formatDuration(build.duration)} · {formatBytes(build.size)} · {build.bitrate} kbps
          {build.type ? ` · ${build.type}` : ''} · {timeAgo(build.createdAt)}
        </span>
        <span className="build-path" title={build.path}>
          {build.path}
        </span>
      </div>
      <button type="button" className="btn xs" onClick={onCopy}>
        {copied ? 'Copied' : 'Copy path'}
      </button>
    </div>
  )
}
