import { useEffect, useLayoutEffect, useState } from 'react'
import { Moon, Sun } from 'lucide-react'

const storageKey = 'ekip-website-theme'
const systemThemeQuery = '(prefers-color-scheme: dark)'

function getSavedTheme() {
  try {
    const saved = localStorage.getItem(storageKey)
    return saved === 'dark' || saved === 'light' ? saved : null
  } catch {
    return null
  }
}

export default function ThemeToggle() {
  const [preference, setPreference] = useState(getSavedTheme)
  const [systemDark, setSystemDark] = useState(() => matchMedia(systemThemeQuery).matches)
  const theme = preference ?? (systemDark ? 'dark' : 'light')
  const dark = theme === 'dark'

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    const media = matchMedia(systemThemeQuery)
    function syncSystem() {
      setSystemDark(media.matches)
    }
    function syncPreference(event) {
      if (event.key === storageKey || event.key === null) setPreference(getSavedTheme())
    }
    media.addEventListener('change', syncSystem)
    window.addEventListener('storage', syncPreference)
    return () => {
      media.removeEventListener('change', syncSystem)
      window.removeEventListener('storage', syncPreference)
    }
  }, [])

  function toggleTheme() {
    const next = dark ? 'light' : 'dark'
    setPreference(next)
    try {
      localStorage.setItem(storageKey, next)
    } catch {
      // Keep the selection for this visit when storage is unavailable.
    }
  }

  const Icon = dark ? Sun : Moon
  return (
    <button
      type="button"
      aria-label="Dark mode"
      aria-pressed={dark}
      title={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={toggleTheme}
      className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-full border border-site-outline bg-site-surface text-site-ink hover:bg-site-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-site-ink"
    >
      <Icon size={19} aria-hidden="true" />
    </button>
  )
}
