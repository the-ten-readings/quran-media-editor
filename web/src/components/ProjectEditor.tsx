import { useEffect, useRef, useState } from 'react'
import { api, trackAudioUrl, watchJob } from '../api'
import type {
  Build,
  Chunk,
  ChunkType,
  Job,
  OutputItem,
  PeaksData,
  PlayEndMode,
  Project,
  ToastMessage,
  Track,
  TrackRole,
} from '../types'
import { clamp, formatTime, round } from '../lib/format'
import { TYPE_META, TYPE_ORDER } from '../lib/theme'
import { Brand } from './Brand'
import { ThemeToggle } from './ThemeToggle'
import { WaveformTrack, type WaveformApi } from './WaveformTrack'
import { ChunkList } from './ChunkList'
import { Inspector } from './Inspector'
import { OutputPanel } from './OutputPanel'
import { AddTrackDialog } from './AddTrackDialog'
import { SplitDialog } from './SplitDialog'
import { BuildDialog } from './BuildDialog'

type DialogState =
  | { kind: 'add'; role: TrackRole }
  | { kind: 'split'; trackId: string }
  | { kind: 'build' }
  | null

type SaveState = 'saved' | 'saving' | 'error'

interface HistoryEntry {
  trackId: string
  chunks: Chunk[]
  time: number
}

function placeholderJob(projectId: string): Job {
  return {
    id: '',
    projectId,
    kind: 'build',
    status: 'running',
    progress: 0,
    phase: 'Preparing',
    detail: '',
    error: null,
    result: null,
    createdAt: new Date().toISOString(),
    finishedAt: null,
  }
}

export function ProjectEditor({ id, onBack }: { id: string; onBack: () => void }) {
  const [project, setProjectState] = useState<Project | null>(null)
  const projectRef = useRef<Project | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')

  const [peaks, setPeaks] = useState<Record<string, PeaksData>>({})
  const peaksRef = useRef<Record<string, PeaksData>>({})
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null)
  const [selectedChunk, setSelectedChunk] = useState<{ trackId: string; chunkId: string } | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [selectionStep, setSelectionStep] = useState(2)
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null)
  const [activePlayTrack, setActivePlayTrack] = useState<string | null>(null)
  const [zooms, setZooms] = useState<Record<string, number | null>>({})
  const [speeds, setSpeeds] = useState<Record<string, number>>({})
  const [playingArea, setPlayingArea] = useState<{ trackId: string; start: number; end: number } | null>(null)
  const [playEndMode, setPlayEndMode] = useState<PlayEndMode>('area')
  const [playFixedSeconds, setPlayFixedSeconds] = useState(1)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])
  const [nameDraft, setNameDraft] = useState('')
  const [leftOpen, setLeftOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('riwaya.sidebar.left') !== 'false'
    } catch {
      return true
    }
  })
  const [rightOpen, setRightOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('riwaya.sidebar.right') !== 'false'
    } catch {
      return true
    }
  })

  useEffect(() => {
    try {
      window.localStorage.setItem('riwaya.sidebar.left', String(leftOpen))
    } catch {
      // ignore storage errors
    }
  }, [leftOpen])

  useEffect(() => {
    try {
      window.localStorage.setItem('riwaya.sidebar.right', String(rightOpen))
    } catch {
      // ignore storage errors
    }
  }, [rightOpen])

  const [buildJob, setBuildJob] = useState<Job | null>(null)
  const [buildResult, setBuildResult] = useState<Build[] | null>(null)

  const toastCounter = useRef(0)
  const waveApis = useRef(new Map<string, WaveformApi>())
  const playheads = useRef<Record<string, number>>({})
  const lastClickedRef = useRef<string | null>(null)
  const historyRef = useRef<HistoryEntry[]>([])
  const activeTrackIdRef = useRef<string | null>(null)
  const activePlayTrackRef = useRef<string | null>(null)
  const playingAreaRef = useRef<{ trackId: string; start: number; end: number } | null>(null)
  const dialogRef = useRef<DialogState>(null)
  const resultTransportRef = useRef<{ toggle: () => void; isPlaying: () => boolean } | null>(null)
  const selectStepRef = useRef<(direction: 'end' | 'start') => void>(() => {})
  const extendSelectionRef = useRef<(direction: -1 | 1) => void>(() => {})
  const toggleFocusRef = useRef<() => void>(() => {})

  const dirtyTracks = useRef(new Set<string>())
  const saveTimers = useRef(new Map<string, number>())
  const saveInflight = useRef(new Map<string, Promise<void>>())
  const outputDirty = useRef(false)
  const outputTimer = useRef<number | null>(null)

  function setProject(next: Project | null) {
    projectRef.current = next
    setProjectState(next)
  }

  function pushToast(message: string, kind: ToastMessage['kind'] = 'info') {
    const toastId = ++toastCounter.current
    setToasts((current) => [...current, { id: toastId, message, kind }])
    window.setTimeout(
      () => setToasts((current) => current.filter((item) => item.id !== toastId)),
      kind === 'error' ? 7000 : 4200,
    )
  }

  function reportError(err: unknown) {
    pushToast(err instanceof Error ? err.message : String(err), 'error')
  }

  /* ------------------------------------------------------------------ load */

  useEffect(() => {
    let alive = true
    setLoading(true)
    api
      .getProject(id)
      .then((data) => {
        if (!alive) return
        setProject(data)
        setNameDraft(data.name)
        setActiveTrackId(data.tracks.find((track) => track.role === 'source')?.id || data.tracks[0]?.id || null)
        setLoading(false)
      })
      .catch((err) => {
        if (!alive) return
        setLoadError(err instanceof Error ? err.message : String(err))
        setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [id])

  useEffect(() => {
    if (project) setNameDraft(project.name)
  }, [project?.id, project?.name])

  const trackKey = project?.tracks.map((track) => track.id).join('|') ?? ''

  useEffect(() => {
    if (!project) return
    for (const track of project.tracks) {
      if (peaksRef.current[track.id]) continue
      api
        .getPeaks(project.id, track.id)
        .then((data) => {
          peaksRef.current = { ...peaksRef.current, [track.id]: data }
          setPeaks(peaksRef.current)
        })
        .catch((err) => reportError(err))
    }
  }, [trackKey, project?.id])

  useEffect(() => {
    if (!project) return
    if (!activeTrackId || !project.tracks.some((track) => track.id === activeTrackId)) {
      setActiveTrackId(project.tracks.find((track) => track.role === 'source')?.id || project.tracks[0]?.id || null)
    }
  }, [project, activeTrackId])

  useEffect(() => {
    if (!project || !selectedChunk) return
    const track = project.tracks.find((item) => item.id === selectedChunk.trackId)
    if (!track || !track.chunks.some((chunk) => chunk.id === selectedChunk.chunkId)) {
      setSelectedChunk(null)
    }
  }, [project, selectedChunk])

  useEffect(() => {
    if (!project || !selectedItemId) return
    if (!project.output.items.some((item) => item.id === selectedItemId)) {
      setSelectedItemId(null)
    }
  }, [project, selectedItemId])

  useEffect(() => {
    if (!playingArea) return
    if (!project?.tracks.some((track) => track.id === playingArea.trackId)) {
      setPlayingArea(null)
    }
  }, [project, playingArea])

  const activeTrack = project?.tracks.find((track) => track.id === activeTrackId) ?? null
  const selectedTrack = project?.tracks.find((track) => track.id === selectedChunk?.trackId) ?? null
  const selectedChunkValue = selectedTrack?.chunks.find((chunk) => chunk.id === selectedChunk?.chunkId) ?? null
  const selectedItem = project?.output.items.find((item) => item.id === selectedItemId) ?? null

  activeTrackIdRef.current = activeTrackId
  activePlayTrackRef.current = activePlayTrack
  playingAreaRef.current = playingArea
  dialogRef.current = dialog

  /* --------------------------------------------------------------- saving */

  function mutate(updater: (current: Project) => Project): Project | null {
    const current = projectRef.current
    if (!current) return null
    const next = updater(current)
    if (next === current) return null
    projectRef.current = next
    setProjectState(next)
    return next
  }

  function saveTrackSoon(trackId: string) {
    dirtyTracks.current.add(trackId)
    setSaveState('saving')
    const timer = saveTimers.current.get(trackId)
    if (timer) window.clearTimeout(timer)
    saveTimers.current.set(
      trackId,
      window.setTimeout(() => {
        void flushTrack(trackId)
      }, 500),
    )
  }

  async function flushTrack(trackId: string) {
    const timer = saveTimers.current.get(trackId)
    if (timer) {
      window.clearTimeout(timer)
      saveTimers.current.delete(trackId)
    }
    if (!dirtyTracks.current.has(trackId)) return
    const current = projectRef.current
    const track = current?.tracks.find((item) => item.id === trackId)
    if (!current || !track) return

    dirtyTracks.current.delete(trackId)
    const chunks = track.chunks
    const request = api
      .putChunks(current.id, trackId, chunks)
      .then((saved) => {
        const latest = projectRef.current
        if (!latest) return
        const next = {
          ...latest,
          updatedAt: saved.updatedAt,
          output: { ...latest.output, stale: saved.output.stale },
        }
        projectRef.current = next
        setProjectState(next)
        setSaveState('saved')
        if (dirtyTracks.current.has(trackId)) saveTrackSoon(trackId)
      })
      .catch((err) => {
        dirtyTracks.current.add(trackId)
        setSaveState('error')
        reportError(err)
      })
      .finally(() => {
        saveInflight.current.delete(trackId)
      })
    saveInflight.current.set(trackId, request)
    await request
  }

  function saveOutputSoon() {
    outputDirty.current = true
    setSaveState('saving')
    if (outputTimer.current) window.clearTimeout(outputTimer.current)
    outputTimer.current = window.setTimeout(() => {
      void flushOutput()
    }, 500)
  }

  async function flushOutput() {
    if (outputTimer.current) {
      window.clearTimeout(outputTimer.current)
      outputTimer.current = null
    }
    if (!outputDirty.current) return
    const current = projectRef.current
    if (!current) return
    outputDirty.current = false
    try {
      const saved = await api.putOutput(current.id, current.output.items)
      const latest = projectRef.current
      if (!latest) return
      const next = {
        ...latest,
        output: {
          ...latest.output,
          createdAt: saved.output.createdAt,
          stale: saved.output.stale,
          fallbackCount: saved.output.fallbackCount,
        },
      }
      projectRef.current = next
      setProjectState(next)
      setSaveState('saved')
    } catch (err) {
      outputDirty.current = true
      setSaveState('error')
      reportError(err)
    }
  }

  async function flushAllSaves() {
    for (let pass = 0; pass < 4 && dirtyTracks.current.size > 0; pass++) {
      for (const trackId of [...dirtyTracks.current]) {
        await flushTrack(trackId)
      }
    }
    if (saveInflight.current.size > 0) {
      await Promise.all([...saveInflight.current.values()])
    }
    await flushOutput()
  }

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyTracks.current.size || outputDirty.current || saveInflight.current.size) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  function receiveProject(next: Project) {
    setProject(next)
    setSaveState('saved')
  }

  /* -------------------------------------------------------------- history */

  function pushHistory(trackId: string) {
    const current = projectRef.current
    const track = current?.tracks.find((item) => item.id === trackId)
    if (!track) return
    const last = historyRef.current[historyRef.current.length - 1]
    if (last && last.trackId === trackId && Date.now() - last.time < 900) return
    historyRef.current.push({ trackId, chunks: track.chunks.map((chunk) => ({ ...chunk })), time: Date.now() })
    if (historyRef.current.length > 40) historyRef.current.shift()
  }

  function undo() {
    const entry = historyRef.current.pop()
    if (!entry) {
      pushToast('Nothing to undo yet.')
      return
    }
    const next = mutate((current) => ({
      ...current,
      tracks: current.tracks.map((track) => (track.id === entry.trackId ? { ...track, chunks: entry.chunks } : track)),
    }))
    if (next) {
      saveTrackSoon(entry.trackId)
      pushToast('Undid the last cut change.')
    }
  }

  const undoRef = useRef(undo)
  undoRef.current = undo
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        undoRef.current()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* --------------------------------------------------------------- chunks */

  function activateChunk(trackId: string, chunkId: string, shift: boolean) {
    const current = projectRef.current
    const track = current?.tracks.find((item) => item.id === trackId)
    if (!current || !track) return
    const index = track.chunks.findIndex((chunk) => chunk.id === chunkId)
    if (index < 0) return

    if (shift && lastClickedRef.current) {
      const lastIndex = track.chunks.findIndex((chunk) => chunk.id === lastClickedRef.current)
      if (lastIndex >= 0) {
        const from = Math.min(index, lastIndex)
        const to = Math.max(index, lastIndex)
        setSelectedIds(new Set(track.chunks.slice(from, to + 1).map((chunk) => chunk.id)))
      } else {
        setSelectedIds(new Set([chunkId]))
      }
    } else {
      setSelectedIds(new Set([chunkId]))
    }

    lastClickedRef.current = chunkId
    setActiveTrackId(trackId)
    setSelectedChunk({ trackId, chunkId })
    setSelectedItemId(null)
  }

  function toggleSelected(chunkId: string) {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(chunkId)) next.delete(chunkId)
      else next.add(chunkId)
      return next
    })
  }

  function selectionAnchor() {
    const current = projectRef.current
    const trackId = selectedChunk?.trackId ?? activeTrackIdRef.current
    const track = current?.tracks.find((item) => item.id === trackId)
    if (!track) return null
    const chunkId = selectedChunk?.chunkId ?? lastClickedRef.current
    const index = chunkId ? track.chunks.findIndex((chunk) => chunk.id === chunkId) : -1
    if (index < 0) return null
    return { track, index }
  }

  function selectStep(direction: 'end' | 'start') {
    const anchor = selectionAnchor()
    if (!anchor) return
    const step = Math.max(1, Math.min(50, Math.floor(selectionStep) || 1))
    const ids: string[] = []
    if (direction === 'end') {
      for (let index = anchor.index; index < anchor.track.chunks.length; index += step) {
        ids.push(anchor.track.chunks[index].id)
      }
    } else {
      for (let index = anchor.index; index >= 0; index -= step) {
        ids.push(anchor.track.chunks[index].id)
      }
    }
    setSelectedIds(new Set(ids))
    setActiveTrackId(anchor.track.id)
    lastClickedRef.current = anchor.track.chunks[anchor.index].id
    setSelectedChunk({ trackId: anchor.track.id, chunkId: anchor.track.chunks[anchor.index].id })
    setSelectedItemId(null)
  }

  function extendSelection(direction: -1 | 1) {
    const anchor = selectionAnchor()
    if (!anchor) return
    const target = anchor.index + direction
    if (target < 0 || target >= anchor.track.chunks.length) return
    const from = Math.min(anchor.index, target)
    const to = Math.max(anchor.index, target)
    const range = anchor.track.chunks.slice(from, to + 1).map((chunk) => chunk.id)
    setSelectedIds((current) => new Set([...current, ...range]))
    setActiveTrackId(anchor.track.id)
    setSelectedChunk({ trackId: anchor.track.id, chunkId: anchor.track.chunks[target].id })
    setSelectedItemId(null)
  }

  selectStepRef.current = selectStep
  extendSelectionRef.current = extendSelection

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return
      if (dialogRef.current) return
      if (event.defaultPrevented) return

      if (event.key === 'Escape' && playingAreaRef.current) {
        event.preventDefault()
        setPlayingArea(null)
        return
      }

      if ((event.code === 'Space' || event.key === ' ') && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (tag === 'BUTTON') return
        event.preventDefault()
        const playing = [...waveApis.current.entries()].find(([, api]) => api.isPlaying())
        if (playing) {
          playing[1].toggle()
          return
        }
        const transport = resultTransportRef.current
        if (transport?.isPlaying()) {
          transport.toggle()
          return
        }
        const trackId = activePlayTrackRef.current || activeTrackIdRef.current
        const inResult = Boolean(target?.closest?.('.program-timeline'))
        if (inResult) transport?.toggle()
        else if (trackId) waveApis.current.get(trackId)?.toggle()
        else transport?.toggle()
        return
      }

      if (event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        selectStepRef.current(event.key === 'ArrowDown' ? 'end' : 'start')
        return
      }

      if (event.shiftKey && !event.altKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        extendSelectionRef.current(event.key === 'ArrowDown' ? 1 : -1)
        return
      }

      if ((event.metaKey || event.ctrlKey) && event.key === '\\') {
        event.preventDefault()
        toggleFocusRef.current()
        return
      }

      if (event.key === 'PageDown' || event.key === 'PageUp') {
        const trackId = activeTrackIdRef.current
        if (!trackId) return
        event.preventDefault()
        waveApis.current.get(trackId)?.page(event.key === 'PageDown' ? 1 : -1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function changeBoundary(trackId: string, chunkId: string, side: 'start' | 'end', value: number) {
    pushHistory(trackId)
    const next = mutate((current) => {
      const track = current.tracks.find((item) => item.id === trackId)
      if (!track) return current
      const chunks = [...track.chunks]
      const index = chunks.findIndex((chunk) => chunk.id === chunkId)
      if (index < 0) return current
      const chunk = { ...chunks[index] }

      if (side === 'start') {
        const previous = chunks[index - 1]
        const min = previous ? previous.start + 0.02 : 0
        const max = chunk.end - 0.02
        const nextStart = round(clamp(value, min, Math.max(min, max)))
        if (Math.abs(nextStart - chunk.start) < 0.0005) return current
        chunk.start = nextStart
        if (previous) chunks[index - 1] = { ...previous, end: nextStart }
      } else {
        const following = chunks[index + 1]
        const min = chunk.start + 0.02
        const max = following ? following.end - 0.02 : track.duration
        const nextEnd = round(clamp(value, min, Math.max(min, max)))
        if (Math.abs(nextEnd - chunk.end) < 0.0005) return current
        chunk.end = nextEnd
        if (following) chunks[index + 1] = { ...following, start: nextEnd }
      }

      chunks[index] = chunk
      return {
        ...current,
        tracks: current.tracks.map((item) => (item.id === trackId ? { ...item, chunks } : item)),
      }
    })
    if (next) saveTrackSoon(trackId)
  }

  function updateChunks(trackId: string, updater: (chunks: Chunk[]) => Chunk[]) {
    const next = mutate((current) => {
      const track = current.tracks.find((item) => item.id === trackId)
      if (!track) return current
      return {
        ...current,
        tracks: current.tracks.map((item) =>
          item.id === trackId ? { ...item, chunks: updater(item.chunks) } : item,
        ),
      }
    })
    if (next) saveTrackSoon(trackId)
    return next
  }

  function bulkType(type: ChunkType) {
    if (!activeTrackId || selectedIds.size === 0) return
    pushHistory(activeTrackId)
    updateChunks(activeTrackId, (chunks) =>
      chunks.map((chunk) => (selectedIds.has(chunk.id) ? { ...chunk, type } : chunk)),
    )
  }

  function bulkToggle(enabled: boolean) {
    if (!activeTrackId || selectedIds.size === 0) return
    pushHistory(activeTrackId)
    updateChunks(activeTrackId, (chunks) =>
      chunks.map((chunk) => (selectedIds.has(chunk.id) ? { ...chunk, enabled } : chunk)),
    )
  }

  function bulkShift(delta: number) {
    if (!activeTrackId || selectedIds.size === 0) return
    pushHistory(activeTrackId)
    updateChunks(activeTrackId, (chunks) => {
      const copy = chunks.map((chunk) => ({ ...chunk }))
      for (let index = 0; index < copy.length; index++) {
        if (!selectedIds.has(copy[index].id)) continue
        const chunk = copy[index]
        const previous = copy[index - 1]
        const following = copy[index + 1]
        const startMin = previous ? previous.start + 0.02 : 0
        const startMax = chunk.end - 0.02
        const start = round(clamp(chunk.start + delta, startMin, Math.max(startMin, startMax)))
        const endMin = start + 0.02
        const endMax = following ? following.end - 0.02 : Number.POSITIVE_INFINITY
        const end = round(clamp(chunk.end + delta, endMin, Math.max(endMin, endMax)))
        chunk.start = start
        chunk.end = end
        if (previous) copy[index - 1] = { ...previous, end: start }
        if (following) copy[index + 1] = { ...following, start: end }
      }
      return copy
    })
  }

  function bulkDelete() {
    if (!activeTrackId || selectedIds.size === 0) return
    if (selectedIds.size > 3 && !window.confirm(`Remove ${selectedIds.size} chunk boundaries?`)) return
    pushHistory(activeTrackId)
    updateChunks(activeTrackId, (chunks) => {
      const out: Chunk[] = []
      let pendingStart: number | null = null
      for (const chunk of chunks) {
        if (selectedIds.has(chunk.id)) {
          if (out.length > 0) out[out.length - 1] = { ...out[out.length - 1], end: chunk.end }
          else pendingStart = pendingStart ?? chunk.start
        } else {
          out.push({ ...chunk, start: pendingStart ?? chunk.start })
          pendingStart = null
        }
      }
      return out
    })
    setSelectedIds(new Set())
    setSelectedChunk(null)
    pushToast(`Removed ${selectedIds.size} boundaries.`, 'success')
  }

  function bulkMerge() {
    if (!activeTrackId || selectedIds.size < 2) return
    const current = projectRef.current
    const track = current?.tracks.find((item) => item.id === activeTrackId)
    if (!current || !track) return
    const indexes = [...selectedIds]
      .map((chunkId) => track.chunks.findIndex((chunk) => chunk.id === chunkId))
      .filter((index) => index >= 0)
      .sort((a, b) => a - b)
    if (indexes.length < 2 || !indexes.every((value, index) => index === 0 || value === indexes[index - 1] + 1)) {
      pushToast('Select consecutive chunks to merge.', 'error')
      return
    }
    pushHistory(activeTrackId)
    updateChunks(activeTrackId, (chunks) => {
      const firstIndex = indexes[0]
      const lastIndex = indexes[indexes.length - 1]
      const selected = chunks.filter((chunk) => selectedIds.has(chunk.id))
      const merged: Chunk = {
        ...chunks[firstIndex],
        end: chunks[lastIndex].end,
        text: selected
          .map((chunk) => chunk.text)
          .filter(Boolean)
          .join(' '),
      }
      const out: Chunk[] = []
      for (let index = 0; index < chunks.length; index++) {
        if (index === firstIndex) out.push(merged)
        if (selectedIds.has(chunks[index].id)) continue
        out.push(chunks[index])
      }
      return out
    })
    setSelectedIds(new Set())
    setSelectedChunk(null)
    pushToast('Merged chunks.', 'success')
  }

  function splitAt(trackId: string, time: number) {
    const current = projectRef.current
    const track = current?.tracks.find((item) => item.id === trackId)
    if (!current || !track) return
    if (track.chunks.length === 0) {
      if (!(time > 0.03 && time < track.duration - 0.03)) {
        pushToast('Place the playhead inside the track first.', 'error')
        return
      }
      const newId = crypto.randomUUID()
      pushHistory(trackId)
      updateChunks(trackId, () => [
        { id: crypto.randomUUID(), start: 0, end: round(time), type: 'other', text: '', enabled: true },
        { id: newId, start: round(time), end: round(track.duration), type: 'other', text: '', enabled: true },
      ])
      lastClickedRef.current = newId
      setSelectedIds(new Set([newId]))
      setSelectedChunk({ trackId, chunkId: newId })
      setSelectedItemId(null)
      return
    }
    const index = track.chunks.findIndex((chunk) => time > chunk.start + 0.03 && time < chunk.end - 0.03)
    if (index < 0) {
      pushToast('Place the playhead inside a chunk first.', 'error')
      return
    }
    const newId = crypto.randomUUID()
    pushHistory(trackId)
    updateChunks(trackId, (chunks) => {
      const copy = [...chunks]
      const target = copy[index]
      copy[index] = { ...target, end: round(time) }
      copy.splice(index + 1, 0, {
        ...target,
        id: newId,
        start: round(time),
        text: '',
      })
      return copy
    })
    lastClickedRef.current = newId
    setSelectedIds(new Set([newId]))
    setSelectedChunk({ trackId, chunkId: newId })
    setSelectedItemId(null)
  }

  function splitAtPlayhead() {
    if (!activeTrackId) return
    if (!(activeTrackId in playheads.current)) {
      pushToast('Click on the waveform to place the playhead first.', 'error')
      return
    }
    splitAt(activeTrackId, playheads.current[activeTrackId])
  }

  function setChunkText(text: string) {
    if (!selectedChunk) return
    pushHistory(selectedChunk.trackId)
    updateChunks(selectedChunk.trackId, (chunks) =>
      chunks.map((chunk) => (chunk.id === selectedChunk.chunkId ? { ...chunk, text } : chunk)),
    )
  }

  function toggleChunkEnabled() {
    if (!selectedChunk || !selectedChunkValue) return
    pushHistory(selectedChunk.trackId)
    updateChunks(selectedChunk.trackId, (chunks) =>
      chunks.map((chunk) =>
        chunk.id === selectedChunk.chunkId ? { ...chunk, enabled: !selectedChunkValue.enabled } : chunk,
      ),
    )
  }

  function mergeWithNext() {
    if (!selectedChunk || !selectedTrack) return
    const index = selectedTrack.chunks.findIndex((chunk) => chunk.id === selectedChunk.chunkId)
    const next = selectedTrack.chunks[index + 1]
    if (!next) return
    setSelectedIds(new Set([selectedChunk.chunkId, next.id]))
    bulkMergeFor(selectedChunk.trackId, [selectedChunk.chunkId, next.id])
  }

  function bulkMergeFor(trackId: string, ids: string[]) {
    pushHistory(trackId)
    updateChunks(trackId, (chunks) => {
      const indexes = ids
        .map((chunkId) => chunks.findIndex((chunk) => chunk.id === chunkId))
        .filter((index) => index >= 0)
        .sort((a, b) => a - b)
      if (indexes.length < 2) return chunks
      const firstIndex = indexes[0]
      const lastIndex = indexes[indexes.length - 1]
      const merged: Chunk = {
        ...chunks[firstIndex],
        end: chunks[lastIndex].end,
        text: chunks[firstIndex].text,
      }
      const out: Chunk[] = []
      for (let index = 0; index < chunks.length; index++) {
        if (index === firstIndex) out.push(merged)
        if (indexes.includes(index)) continue
        out.push(chunks[index])
      }
      return out
    })
    setSelectedIds(new Set([ids[0]]))
    setSelectedChunk({ trackId, chunkId: ids[0] })
  }

  function deleteSelectedChunk() {
    if (!selectedChunk) return
    pushHistory(selectedChunk.trackId)
    updateChunks(selectedChunk.trackId, (chunks) => {
      const out: Chunk[] = []
      let pendingStart: number | null = null
      for (const chunk of chunks) {
        if (chunk.id === selectedChunk.chunkId) {
          if (out.length > 0) out[out.length - 1] = { ...out[out.length - 1], end: chunk.end }
          else pendingStart = pendingStart ?? chunk.start
        } else {
          out.push({ ...chunk, start: pendingStart ?? chunk.start })
          pendingStart = null
        }
      }
      return out
    })
    setSelectedChunk(null)
    setSelectedIds(new Set())
  }

  /* -------------------------------------------------------------- mappings */

  async function setMapping(chunkId: string, replacementChunkId: string | null) {
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      const mappings = { ...current.mappings }
      if (replacementChunkId) mappings[chunkId] = replacementChunkId
      else delete mappings[chunkId]
      const saved = await api.putMappings(current.id, mappings)
      receiveProject(saved)
    } catch (err) {
      reportError(err)
    }
  }

  /* --------------------------------------------------------------- project */

  async function patchProject(patch: Record<string, unknown>) {
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      const saved = await api.patchProject(current.id, patch)
      receiveProject(saved)
    } catch (err) {
      reportError(err)
    }
  }

  async function patchTrack(trackId: string, patch: Record<string, unknown>) {
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      const saved = await api.patchTrack(current.id, trackId, patch)
      receiveProject(saved)
    } catch (err) {
      reportError(err)
    }
  }

  async function deleteTrack(trackId: string) {
    const track = projectRef.current?.tracks.find((item) => item.id === trackId)
    if (!track) return
    if (!window.confirm(`Remove the ${track.role} track and its chunks? The copied audio file is deleted.`)) return
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      const saved = await api.deleteTrack(current.id, trackId)
      receiveProject(saved)
      setSelectedChunk(null)
      setSelectedIds(new Set())
      setSelectedItemId(null)
      pushToast('Track removed.')
    } catch (err) {
      reportError(err)
    }
  }

  /* ---------------------------------------------------------------- output */

  function addSelectedToOutput() {
    if (!activeTrackId || !activeTrack) return
    const chosen = activeTrack.chunks.filter((chunk) => selectedIds.has(chunk.id))
    if (chosen.length === 0) return
    mutate((current) => ({
      ...current,
      output: {
        ...current.output,
        stale: false,
        items: [
          ...current.output.items,
          ...chosen.map(
            (chunk): OutputItem => ({
              id: crypto.randomUUID(),
              trackId: activeTrackId,
              chunkId: chunk.id,
              start: chunk.start,
              end: chunk.end,
              type: chunk.type,
              text: chunk.text,
              fit: false,
              fitTarget: null,
              fallback: false,
              sourceIndex: activeTrack.chunks.indexOf(chunk),
            }),
          ),
        ],
      },
    }))
    saveOutputSoon()
    pushToast(`Added ${chosen.length} chunks to the sequence.`, 'success')
  }

  async function autoOutput(mode: 'replace' | 'source' | 'types', types?: ChunkType[]) {
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      const saved = await api.autoOutput(current.id, { mode, types })
      receiveProject(saved)
      setSelectedItemId(null)
      if (mode === 'types' && (!types || types.length === 0)) return
      pushToast(
        mode === 'replace'
          ? `Sequence rebuilt, replacing ${saved.settings.replaceTypes.length} chunk types.`
          : mode === 'types'
            ? 'Sequence built from the selected types.'
            : 'Sequence rebuilt from the source order.',
        'success',
      )
    } catch (err) {
      reportError(err)
    }
  }

  async function clearOutput() {
    if (!project) return
    if (!window.confirm('Clear the output sequence? The chunks stay untouched.')) return
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      const saved = await api.clearOutput(current.id)
      receiveProject(saved)
      setSelectedItemId(null)
    } catch (err) {
      reportError(err)
    }
  }

  function reorderOutput(from: number, to: number) {
    mutate((current) => {
      const items = [...current.output.items]
      const [moved] = items.splice(from, 1)
      if (!moved) return current
      const target = Math.max(0, Math.min(to, items.length))
      items.splice(target, 0, moved)
      return { ...current, output: { ...current.output, items } }
    })
    saveOutputSoon()
  }

  function changeOutputItem(itemId: string, patch: Partial<OutputItem>) {
    mutate((current) => ({
      ...current,
      output: {
        ...current.output,
        items: current.output.items.map((item) => {
          if (item.id !== itemId) return item
          const next = { ...item, ...patch }
          if (patch.fit && next.fit && (!next.fitTarget || next.fitTarget <= 0.02)) {
            next.fitTarget = round(next.end - next.start)
          }
          return next
        }),
      },
    }))
    saveOutputSoon()
  }

  function setOutputFit(fit: boolean) {
    mutate((current) => {
      const replacementIds = new Set(
        current.tracks.filter((track) => track.role === 'replacement').map((track) => track.id),
      )
      if (!replacementIds.size) return current
      const source = current.tracks.find((track) => track.role === 'source')
      const sourceSlots = source
        ? [...source.chunks].filter((chunk) => chunk.enabled).sort((a, b) => a.start - b.start)
        : []
      return {
        ...current,
        output: {
          ...current.output,
          items: current.output.items.map((item) => {
            if (!replacementIds.has(item.trackId)) return item
            const slot = sourceSlots[item.sourceIndex ?? -1]
            const fallbackTarget = slot ? round(slot.end - slot.start) : item.fitTarget
            return {
              ...item,
              fit,
              fitTarget: fit ? item.fitTarget ?? fallbackTarget ?? null : item.fitTarget,
            }
          }),
        },
      }
    })
    saveOutputSoon()
  }

  function removeOutputItem(itemId: string) {
    mutate((current) => ({
      ...current,
      output: {
        ...current.output,
        items: current.output.items.filter((item) => item.id !== itemId),
      },
    }))
    saveOutputSoon()
    if (selectedItemId === itemId) setSelectedItemId(null)
  }

  function moveOutputItem(direction: -1 | 1) {
    if (!selectedItemId || !project) return
    const index = project.output.items.findIndex((item) => item.id === selectedItemId)
    const target = index + direction
    if (index < 0 || target < 0 || target >= project.output.items.length) return
    reorderOutput(index, target)
  }

  function openItemChunk() {
    if (!selectedItem) return
    setActiveTrackId(selectedItem.trackId)
    setSelectedChunk({ trackId: selectedItem.trackId, chunkId: selectedItem.chunkId || '' })
    setSelectedItemId(null)
  }

  /* ----------------------------------------------------------------- build */

  async function startBuild(options: {
    fileName: string
    bitrate: number
    exportMode: 'single' | 'types' | 'grouped'
    template?: string
    versesPerFile?: number
    includeIntro?: 'first' | 'all' | 'none'
    includeOutro?: 'last' | 'all' | 'none'
    includeTafsir?: boolean
  }) {
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      setBuildResult(null)
      setBuildJob(placeholderJob(current.id))
      const response = await api.build(current.id, options)
      const result = await watchJob(response.jobId, (job) => setBuildJob(job))
      if (result?.builds) {
        setBuildResult(result.builds)
        mutate((latest) => ({ ...latest, builds: [...(result.builds || []), ...latest.builds] }))
        pushToast(`Built ${result.builds.length} file${result.builds.length === 1 ? '' : 's'}.`, 'success')
      }
    } catch (err) {
      reportError(err)
      setBuildJob((previous) =>
        previous ? { ...previous, status: 'error', phase: 'Failed', error: err instanceof Error ? err.message : String(err) } : previous,
      )
    }
  }

  async function deleteBuild(build: Build) {
    if (!project) return
    if (!window.confirm(`Delete ${build.fileName}?`)) return
    try {
      await flushAllSaves()
      const current = projectRef.current
      if (!current) return
      const saved = await api.deleteBuild(current.id, build.id)
      receiveProject(saved)
    } catch (err) {
      reportError(err)
    }
  }

  /* ------------------------------------------------------------------ misc */

  function commitName() {
    if (!project) return
    const trimmed = nameDraft.trim()
    if (!trimmed || trimmed === project.name) {
      setNameDraft(project.name)
      return
    }
    void patchProject({ name: trimmed })
  }

  function playChunk() {
    if (!selectedChunk) return
    waveApis.current.get(selectedChunk.trackId)?.playChunk(selectedChunk.chunkId)
  }

  function setTrackZoom(trackId: string, value: number | null) {
    setZooms((current) => ({ ...current, [trackId]: value }))
  }

  async function regeneratePeaks(trackId: string) {
    const current = projectRef.current
    if (!current) return
    try {
      await flushAllSaves()
      pushToast('Rebuilding the waveform…')
      const data = await api.regeneratePeaks(current.id, trackId)
      peaksRef.current = {
        ...peaksRef.current,
        [trackId]: { duration: data.duration, peaks: data.peaks, peaksPerSecond: data.peaksPerSecond },
      }
      setPeaks(peaksRef.current)
      receiveProject(data.project)
      pushToast('Waveform rebuilt from the audio file.', 'success')
    } catch (err) {
      reportError(err)
    }
  }

  function setTrackSpeed(trackId: string, value: number) {
    setSpeeds((current) => ({ ...current, [trackId]: value }))
  }

  function handleTrackTime(trackId: string, time: number) {
    playheads.current[trackId] = time
  }

  const bothSidebarsClosed = !leftOpen && !rightOpen

  function toggleFocusMode() {
    if (leftOpen || rightOpen) {
      setLeftOpen(false)
      setRightOpen(false)
    } else {
      setLeftOpen(true)
      setRightOpen(true)
    }
  }
  toggleFocusRef.current = toggleFocusMode

  function openProjectSetup() {
    setRightOpen(true)
    setSelectedChunk(null)
    setSelectedIds(new Set())
    setSelectedItemId(null)
    window.setTimeout(() => {
      document.querySelector('.inspector')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 0)
  }

  function splitTrackAtPlayhead(trackId: string) {
    const time = playheads.current[trackId]
    if (time == null) {
      pushToast('Click the waveform to place the playhead first.', 'error')
      return
    }
    splitAt(trackId, time)
  }

  function setSelectedChunkType(type: ChunkType) {
    if (!selectedChunk) return
    pushHistory(selectedChunk.trackId)
    updateChunks(selectedChunk.trackId, (chunks) =>
      chunks.map((chunk) => (chunk.id === selectedChunk.chunkId ? { ...chunk, type } : chunk)),
    )
  }

  function scrollToResult() {
    document.querySelector('.output-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  if (loading) {
    return (
      <div className="editor-loading">
        <Brand />
        <div className="skeleton wide" />
        <div className="skeleton" />
        <div className="skeleton" />
      </div>
    )
  }

  if (loadError || !project) {
    return (
      <div className="editor-error">
        <Brand onClick={onBack} />
        <h1>Project could not be opened</h1>
        <p>{loadError || 'Unknown error'}</p>
        <button type="button" className="btn" onClick={onBack}>
          Back to projects
        </button>
      </div>
    )
  }

  const tracksByRole = (role: TrackRole): Track | null =>
    project.tracks.find((track) => track.role === role) ?? null
  const sourceTrack = tracksByRole('source')
  const replacementTrack = tracksByRole('replacement')
  const trackForDialog = dialog?.kind === 'split' ? project.tracks.find((t) => t.id === dialog.trackId) : null

  return (
    <div className="editor">
      <header className="editor-bar">
        <Brand onClick={onBack} />
        <span className="bar-divider" aria-hidden="true" />
        <div className="editor-title">
          <input
            className="project-name-input"
            value={nameDraft}
            onChange={(event) => setNameDraft(event.target.value)}
            onBlur={commitName}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
            aria-label="Project name"
          />
          <span className={`save-state ${saveState}`}>
            <span className="save-dot" aria-hidden="true" />
            {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Save failed' : 'Saved'}
          </span>
        </div>
        <div className="editor-actions">
          <div className="panel-toggles" role="group" aria-label="Workspace panels">
            <button
              type="button"
              className={`panel-toggle-btn ${leftOpen ? 'active' : ''}`}
              onClick={() => setLeftOpen((v) => !v)}
              aria-pressed={leftOpen}
              title={leftOpen ? 'Hide chunks sidebar' : 'Show chunks sidebar'}
              aria-label={leftOpen ? 'Hide chunks sidebar' : 'Show chunks sidebar'}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <line x1="6" y1="2.5" x2="6" y2="13.5" stroke="currentColor" strokeWidth="1.4" />
                {leftOpen && <rect x="2.5" y="3.5" width="2.5" height="9" rx="0.5" fill="currentColor" opacity="0.45" />}
              </svg>
              <span>Chunks</span>
            </button>
            <button
              type="button"
              className={`panel-toggle-btn ${bothSidebarsClosed ? 'active' : ''}`}
              onClick={toggleFocusMode}
              aria-pressed={bothSidebarsClosed}
              title={bothSidebarsClosed ? 'Restore sidebars (Ctrl+\\)' : 'Expand center workspace (Ctrl+\\)'}
              aria-label={bothSidebarsClosed ? 'Restore sidebars' : 'Expand center workspace'}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M2.5 5.5V2.5h3M13.5 5.5V2.5h-3M2.5 10.5v3h3M13.5 10.5v3h-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span>Expand</span>
            </button>
            <button
              type="button"
              className={`panel-toggle-btn ${rightOpen ? 'active' : ''}`}
              onClick={() => setRightOpen((v) => !v)}
              aria-pressed={rightOpen}
              title={rightOpen ? 'Hide inspector sidebar' : 'Show inspector sidebar'}
              aria-label={rightOpen ? 'Hide inspector sidebar' : 'Show inspector sidebar'}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <rect x="1.5" y="2.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <line x1="10" y1="2.5" x2="10" y2="13.5" stroke="currentColor" strokeWidth="1.4" />
                {rightOpen && <rect x="11" y="3.5" width="2.5" height="9" rx="0.5" fill="currentColor" opacity="0.45" />}
              </svg>
              <span>Inspector</span>
            </button>
          </div>
          <span className="bar-divider" aria-hidden="true" />
          <button type="button" className="btn sm" onClick={onBack}>
            Projects
          </button>
          <button type="button" className="btn sm" onClick={undo} title="Undo last cut change (Ctrl+Z)">
            Undo
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={openProjectSetup}
            title="Open project setup"
          >
            Setup
          </button>
          <button
            type="button"
            className="btn sm"
            onClick={scrollToResult}
            disabled={!project.output.items.length}
            title="Jump to the result timeline"
          >
            Result
          </button>
          <button
            type="button"
            className="btn sm primary"
            onClick={() => {
              setBuildJob(null)
              setBuildResult(null)
              setDialog({ kind: 'build' })
            }}
            disabled={!project.output.items.length}
          >
            Build
          </button>
          <ThemeToggle />
        </div>
      </header>

      <div className={`editor-grid${!leftOpen ? ' left-closed' : ''}${!rightOpen ? ' right-closed' : ''}`}>
        <ChunkList
          tracks={project.tracks}
          activeTrackId={activeTrackId}
          onTrackChange={setActiveTrackId}
          selectedIds={selectedIds}
          activeChunkId={selectedChunk?.chunkId ?? null}
          onActivate={(chunkId, shift) => {
            if (activeTrackId) activateChunk(activeTrackId, chunkId, shift)
          }}
          onToggleSelected={toggleSelected}
          onSelectAll={(ids) => setSelectedIds(new Set(ids))}
          onClearSelection={() => {
            setSelectedIds(new Set())
            setSelectedChunk(null)
          }}
          onBulkType={bulkType}
          onBulkShift={bulkShift}
          onBulkDelete={bulkDelete}
          onBulkToggle={bulkToggle}
          onBulkMerge={bulkMerge}
          onAddToOutput={addSelectedToOutput}
          selectionStep={selectionStep}
          onSelectionStepChange={setSelectionStep}
          onStepSelect={selectStep}
          onOpenSplit={() => {
            if (activeTrackId) setDialog({ kind: 'split', trackId: activeTrackId })
          }}
          onCollapse={() => setLeftOpen(false)}
        />

        <main className="editor-main">
          <div className="editor-toolbar">
            <div className="toolbar-left">
              <span className="hint toolbar-hint">
                <kbd>Ctrl</kbd>+<kbd>Scroll</kbd> zoom · <kbd>Ctrl</kbd>+<kbd>Drag</kbd> play area ·{' '}
                <kbd>Ctrl</kbd>+<kbd>Dbl-Click</kbd> split · <kbd>Ctrl</kbd>+<kbd>\</kbd> expand center
              </span>
            </div>
            <div className="type-legend" aria-label="Chunk type colors">
              {TYPE_ORDER.map((type) => (
                <span key={type}>
                  <i className="dot" style={{ background: TYPE_META[type].color }} />
                  {TYPE_META[type].label}
                </span>
              ))}
            </div>
          </div>

          <div className="tracks">
            {(['source', 'replacement'] as TrackRole[]).map((role) => {
              const track = role === 'source' ? sourceTrack : replacementTrack
              if (!track) {
                return (
                  <section key={role} className="empty-track">
                    <div>
                      <span className={`role-chip ${role}`}>{role === 'source' ? 'Source' : 'Replacement'}</span>
                      <h3>{role === 'source' ? 'Add the episode audio' : 'Add the replacement reading'}</h3>
                      <p>
                        {role === 'source'
                          ? 'The file with the tafsir and the original recitation.'
                          : 'The other riwaya. Its verses will be fitted into the source slots.'}
                      </p>
                    </div>
                    <button type="button" className="btn" onClick={() => setDialog({ kind: 'add', role })}>
                      Add audio
                    </button>
                  </section>
                )
              }
              return (
                <div key={track.id} className="track-wrap">
                  <WaveformTrack
                    track={track}
                    peaks={peaks[track.id] ?? null}
                    audioUrl={trackAudioUrl(project.id, track.id)}
                    chunks={track.chunks}
                    selectedId={selectedChunk?.trackId === track.id ? selectedChunk.chunkId : null}
                    activePlayTrack={activePlayTrack}
                    zoom={zooms[track.id] ?? null}
                    speed={speeds[track.id] ?? 1}
                    playingArea={playingArea?.trackId === track.id ? playingArea : null}
                    playEndMode={playEndMode}
                    playFixedSeconds={playFixedSeconds}
                    onZoom={(value) => setTrackZoom(track.id, value)}
                    onSpeedChange={(value) => setTrackSpeed(track.id, value)}
                    onSplit={() => splitTrackAtPlayhead(track.id)}
                    onSplitAt={(time) => splitAt(track.id, time)}
                    onImport={() => setDialog({ kind: 'split', trackId: track.id })}
                    onRegeneratePeaks={() => void regeneratePeaks(track.id)}
                    onSelectChunk={(chunkId) => activateChunk(track.id, chunkId, false)}
                    onBoundary={(chunkId, side, value) => changeBoundary(track.id, chunkId, side, value)}
                    onPlayStart={(trackId) => setActivePlayTrack(trackId)}
                    onApi={(trackId, apiValue) => {
                      if (apiValue) waveApis.current.set(trackId, apiValue)
                      else waveApis.current.delete(trackId)
                    }}
                    onTime={handleTrackTime}
                    onPlayingAreaChange={(area) =>
                      setPlayingArea(area ? { trackId: track.id, ...area } : null)
                    }
                    onPlayEndModeChange={setPlayEndMode}
                    onPlayFixedSecondsChange={setPlayFixedSeconds}
                    onClearPlayingArea={() => setPlayingArea(null)}
                  />
                  {selectedChunk?.trackId === track.id && selectedChunkValue && (
                    <div className="track-actionbar">
                      <div className="tab-id">
                        <span className="tab-index">
                          {track.chunks.findIndex((chunk) => chunk.id === selectedChunkValue.id) + 1}
                        </span>
                        <span className="tab-meta">
                          {TYPE_META[selectedChunkValue.type].label} ·{' '}
                          {formatTime(selectedChunkValue.start, { ms: false })} –{' '}
                          {formatTime(selectedChunkValue.end, { ms: false })}
                        </span>
                      </div>
                      <div className="tab-types">
                        {TYPE_ORDER.map((type) => (
                          <button
                            key={type}
                            type="button"
                            className={`type-btn sm ${selectedChunkValue.type === type ? 'active' : ''}`}
                            style={{ '--type-color': TYPE_META[type].color } as React.CSSProperties}
                            onClick={() => setSelectedChunkType(type)}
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
                          onClick={() => waveApis.current.get(track.id)?.playChunk(selectedChunkValue.id)}
                        >
                          Play
                        </button>
                        <button type="button" className="btn xs" onClick={toggleChunkEnabled}>
                          {selectedChunkValue.enabled ? 'Exclude' : 'Include'}
                        </button>
                        <button
                          type="button"
                          className="btn xs"
                          onClick={mergeWithNext}
                          disabled={track.chunks.findIndex((chunk) => chunk.id === selectedChunkValue.id) >= track.chunks.length - 1}
                        >
                          Merge
                        </button>
                        <button type="button" className="btn xs" onClick={addSelectedToOutput}>
                          + Sequence
                        </button>
                        <button type="button" className="btn xs danger" onClick={deleteSelectedChunk}>
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          <OutputPanel
            project={project}
            selectedItemId={selectedItemId}
            onSelectItem={(itemId) => {
              setSelectedItemId(itemId)
              setSelectedChunk(null)
            }}
            onAuto={autoOutput}
            onClear={clearOutput}
            onReorder={reorderOutput}
            onItemChange={(patch) => {
              if (selectedItemId) changeOutputItem(selectedItemId, patch)
            }}
            onItemRemove={() => {
              if (selectedItemId) removeOutputItem(selectedItemId)
            }}
            onItemMove={moveOutputItem}
            onItemOpenChunk={openItemChunk}
            onFitAll={setOutputFit}
            onTransport={(transport) => {
              resultTransportRef.current = transport
            }}
            onBuild={() => {
              setBuildJob(null)
              setBuildResult(null)
              setDialog({ kind: 'build' })
            }}
          />
        </main>

        <Inspector
          project={project}
          chunk={selectedChunkValue}
          chunkTrack={selectedTrack}
          item={selectedItem}
          onType={setSelectedChunkType}
          onBoundary={(side, value) => {
            if (selectedChunk) changeBoundary(selectedChunk.trackId, selectedChunk.chunkId, side, value)
          }}
          onSnapToPlayhead={(side) => {
            if (!selectedChunk) return
            const targetTime =
              playheads.current[selectedChunk.trackId] ?? waveApis.current.get(selectedChunk.trackId)?.getTime()
            if (typeof targetTime === 'number' && Number.isFinite(targetTime)) {
              changeBoundary(selectedChunk.trackId, selectedChunk.chunkId, side, targetTime)
            }
          }}
          onText={setChunkText}
          onDelete={deleteSelectedChunk}
          onMergeNext={mergeWithNext}
          onSplit={splitAtPlayhead}
          onToggleEnabled={toggleChunkEnabled}
          onPlayChunk={playChunk}
          onSetMapping={setMapping}
          onItemChange={(patch) => {
            if (selectedItemId) changeOutputItem(selectedItemId, patch)
          }}
          onItemRemove={() => {
            if (selectedItemId) removeOutputItem(selectedItemId)
          }}
          onItemMove={moveOutputItem}
          onItemOpenChunk={openItemChunk}
          onPatchProject={patchProject}
          onPatchTrack={patchTrack}
          onDeleteTrack={deleteTrack}
          onOpenAddTrack={(role) => setDialog({ kind: 'add', role })}
          onCollapse={() => setRightOpen(false)}
        />
      </div>

      {dialog?.kind === 'add' && (
        <AddTrackDialog
          projectId={project.id}
          role={dialog.role}
          onClose={() => setDialog(null)}
          onAdded={(saved) => {
            receiveProject(saved)
            const added = saved.tracks.find((track) => track.role === dialog.role)
            if (added) setActiveTrackId(added.id)
            setDialog(null)
            pushToast(`${dialog.role === 'source' ? 'Source' : 'Replacement'} track added.`, 'success')
          }}
        />
      )}

      {dialog?.kind === 'split' && trackForDialog && (
        <SplitDialog
          projectId={project.id}
          track={trackForDialog}
          onClose={() => setDialog(null)}
          onApplied={(saved) => {
            receiveProject(saved)
            setActiveTrackId(trackForDialog.id)
            setSelectedChunk(null)
            setSelectedIds(new Set())
            setDialog(null)
            pushToast('Splits applied.', 'success')
          }}
        />
      )}

      {dialog?.kind === 'build' && (
        <BuildDialog
          project={project}
          job={buildJob}
          result={buildResult}
          onClose={() => setDialog(null)}
          onStart={startBuild}
          onDeleteBuild={(build) => void deleteBuild(build)}
          onTemplateChange={(template) =>
            void patchProject({ settings: { ...project.settings, buildTemplate: template } })
          }
        />
      )}

      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.kind}`}>
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  )
}
