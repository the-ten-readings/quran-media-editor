import { useSyncExternalStore } from 'react'

export type ThemeMode = 'dark' | 'light'

const STORAGE_KEY = 'riwaya-theme'
const listeners = new Set<() => void>()
let current: ThemeMode = 'dark'

function apply(mode: ThemeMode) {
  current = mode
  const root = document.documentElement
  root.dataset.theme = mode
  root.style.colorScheme = mode
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', mode === 'dark' ? '#0a0a0b' : '#f3efe6')
}

export function initTheme() {
  let stored: string | null = null
  try {
    stored = window.localStorage.getItem(STORAGE_KEY)
  } catch {
    stored = null
  }
  apply(stored === 'light' || stored === 'dark' ? stored : 'dark')
}

export function getTheme(): ThemeMode {
  return current
}

export function setTheme(mode: ThemeMode) {
  apply(mode)
  try {
    window.localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // storage can be unavailable in private windows
  }
  for (const listener of listeners) listener()
}

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(
    (callback) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    getTheme,
    () => 'dark' as ThemeMode,
  )
}
