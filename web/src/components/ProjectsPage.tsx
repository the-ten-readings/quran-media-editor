import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import type { ProjectSummary } from '../types'
import { formatDuration, timeAgo } from '../lib/format'
import { TYPE_META } from '../lib/theme'

const SEGMENTS: Array<{ type: keyof typeof TYPE_META; from: number; to: number }> = [
  { type: 'intro', from: 0, to: 9 },
  { type: 'verse', from: 9, to: 21 },
  { type: 'tafsir', from: 21, to: 52 },
  { type: 'verse', from: 52, to: 64 },
  { type: 'tafsir', from: 64, to: 93 },
  { type: 'outro', from: 93, to: 100 },
]

const BAR_COUNT = 104

function typeAt(percent: number) {
  return SEGMENTS.find((segment) => percent >= segment.from && percent < segment.to)?.type ?? 'other'
}

function barHeight(index: number, seed: number) {
  const a = Math.abs(Math.sin(index * 0.63 + seed))
  const b = Math.abs(Math.sin(index * 0.17 + seed * 2.3))
  const edge = Math.sin((Math.PI * ((index % 18) + 1)) / 19)
  return 16 + 72 * a * (0.45 + 0.55 * b) * (0.55 + 0.45 * edge)
}

function HeroLanes() {
  const bars = useMemo(
    () =>
      Array.from({ length: BAR_COUNT }, (_, index) => {
        const percent = (index / BAR_COUNT) * 100
        return {
          type: typeAt(percent),
          height: barHeight(index, 1.7),
          replacementHeight: barHeight(index, 4.1),
        }
      }),
    [],
  )

  return (
    <div className="hero-lanes" aria-hidden="true">
      <div className="lane">
        <div className="lane-label">
          <span>Source</span>
          <span className="lane-variant">Hafs</span>
        </div>
        <div className="lane-bars">
          {bars.map((bar, index) => (
            <span
              key={index}
              className="lane-bar"
              style={{ height: `${bar.height}%`, background: TYPE_META[bar.type].color }}
            />
          ))}
        </div>
      </div>
      <div className="lane lane-replacement">
        <div className="lane-label">
          <span>Replacement</span>
          <span className="lane-variant">Warsh</span>
        </div>
        <div className="lane-bars">
          {bars.map((bar, index) => {
            const isVerse = bar.type === 'verse'
            return (
              <span
                key={index}
                className="lane-bar"
                style={{
                  height: `${isVerse ? bar.replacementHeight : 4}%`,
                  background: isVerse ? TYPE_META.verse.color : 'rgba(231, 228, 217, 0.08)',
                  opacity: isVerse ? 1 : 0.7,
                }}
              />
            )
          })}
        </div>
      </div>
      <div className="lane-legend">
        <span>
          <i style={{ background: TYPE_META.verse.color }} /> Verse
        </span>
        <span>
          <i style={{ background: TYPE_META.tafsir.color }} /> Tafsir
        </span>
      </div>
    </div>
  )
}

export function ProjectsPage({ onOpen }: { onOpen: (id: string) => void }) {
  const [projects, setProjects] = useState<ProjectSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const data = await api.listProjects()
      setProjects(data.projects)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const create = async (event: React.FormEvent) => {
    event.preventDefault()
    if (creating) return
    setCreating(true)
    setError(null)
    try {
      const project = await api.createProject(name)
      onOpen(project.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setCreating(false)
    }
  }

  const remove = async (project: ProjectSummary) => {
    if (!window.confirm(`Delete "${project.name}"? Audio files and builds in this project are removed.`)) return
    try {
      await api.deleteProject(project.id)
      setProjects((current) => current.filter((item) => item.id !== project.id))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <main className="home-main">
      <section className="hero">
        <div className="hero-copy">
          <h1>
            Replace the recitation,
            <br />
            keep the tafsir.
          </h1>
          <p>
            Split the source audio and the replacement reading against their transcripts. Mark verses and
            tafsir, fit each replacement into its slot, then render the finished file. Nothing is cut until
            you build.
          </p>
          <form className="create-form" onSubmit={create}>
            <label className="sr-only" htmlFor="project-name">
              Project name
            </label>
            <input
              id="project-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="New project name"
              autoComplete="off"
            />
            <button type="submit" className="btn primary" disabled={creating}>
              {creating ? 'Creating…' : 'Create project'}
            </button>
          </form>
          {error && <p className="form-error">{error}</p>}
        </div>
        <HeroLanes />
      </section>

      <section className="projects" aria-labelledby="projects-title">
        <header className="section-head">
          <h2 id="projects-title">Projects</h2>
          <span className="count">{projects.length}</span>
        </header>

        {loading ? (
          <div className="project-skeleton" aria-label="Loading projects" />
        ) : projects.length === 0 ? (
          <div className="empty-projects">
            <p>No projects yet.</p>
            <p className="muted">Create one above, then add the source audio from a path or an upload.</p>
          </div>
        ) : (
          <ul className="project-list">
            {projects.map((project) => {
              const chunkCount = project.tracks.reduce((sum, track) => sum + track.chunks, 0)
              return (
                <li key={project.id} className="project-row">
                  <button type="button" className="project-open" onClick={() => onOpen(project.id)}>
                    <span className="project-main">
                      <span className="project-name">{project.name}</span>
                      <span className="project-stat">
                        {project.tracks.length === 0
                          ? 'No audio yet'
                          : `${project.tracks.length} ${project.tracks.length === 1 ? 'track' : 'tracks'} · ${chunkCount} chunks · ${project.outputItems} in sequence`}
                      </span>
                    </span>
                    <span className="project-tracks">
                      {project.tracks.map((track) => {
                        const name = track.variant || track.label || (track.role === 'source' ? 'Source' : 'Replacement')
                        return (
                          <span key={track.id} className={`mini-chip ${track.role}`}>
                            <span className="mini-role">{track.role === 'source' ? 'S' : 'R'}</span>
                            {name}
                            <span className="mini-duration">{formatDuration(track.duration)}</span>
                          </span>
                        )
                      })}
                    </span>
                    <span className="project-updated">{timeAgo(project.updatedAt)}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn project-delete"
                    onClick={() => remove(project)}
                    aria-label={`Delete ${project.name}`}
                    title="Delete project"
                  >
                    ×
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </main>
  )
}
