import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Copy, Search, X } from 'lucide-react'

function injectCopyButtons() {
  document.querySelectorAll('.docs-article pre').forEach((pre) => {
    if (pre.dataset.copyReady) return
    pre.dataset.copyReady = '1'
    pre.style.position = 'relative'
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'docs-copy-btn'
    btn.setAttribute('aria-label', 'Copy code')
    btn.textContent = 'Copy'
    btn.addEventListener('click', async () => {
      const code = pre.querySelector('code')?.textContent || pre.textContent || ''
      try {
        await navigator.clipboard.writeText(code.trim())
        btn.textContent = 'Copied!'
        btn.dataset.copied = 'true'
        setTimeout(() => {
          btn.textContent = 'Copy'
          delete btn.dataset.copied
        }, 1600)
      } catch {
        btn.textContent = 'Failed'
      }
    })
    pre.appendChild(btn)
  })
}

function injectPrevNextNav() {
  const sections = [...document.querySelectorAll('.docs-article > section[id]')]
  sections.forEach((section, index) => {
    if (section.querySelector('.docs-pager')) return
    const prev = sections[index - 1]
    const next = sections[index + 1]
    if (!prev && !next) return

    const nav = document.createElement('nav')
    nav.className = 'docs-pager'
    nav.setAttribute('aria-label', 'Section navigation')

    const makeLink = (target, dir) => {
      const label = target.querySelector('h2')?.textContent?.trim() || target.id
      const a = document.createElement('a')
      a.href = `#${target.id}`
      a.className = `docs-pager-card ${dir === 'next' ? 'docs-pager-next' : ''}`
      a.innerHTML = `<span class="docs-pager-dir">${dir === 'prev' ? '← Previous' : 'Next →'}</span><span class="docs-pager-title"></span>`
      a.querySelector('.docs-pager-title').textContent = label
      return a
    }

    if (prev) nav.appendChild(makeLink(prev, 'prev'))
    else nav.appendChild(document.createElement('span'))
    if (next) nav.appendChild(makeLink(next, 'next'))
    section.appendChild(nav)
  })
}

function buildSearchIndex() {
  const items = []
  document.querySelectorAll('.docs-article > section[id]').forEach((section) => {
    const id = section.id
    const heading = section.querySelector('h2')?.textContent?.trim() || id
    items.push({ id, title: heading, kind: 'Section', snippet: section.querySelector('p')?.textContent?.trim().slice(0, 120) || '' })
    section.querySelectorAll('h3').forEach((h3) => {
      items.push({ id, title: h3.textContent.trim(), kind: heading, snippet: '' })
    })
    section.querySelectorAll('code').forEach((code) => {
      const text = code.textContent.trim()
      if (/^[A-Z][A-Z0-9_]{3,}$/.test(text) && !items.some((i) => i.title === text)) {
        items.push({ id, title: text, kind: 'Env var', snippet: `In ${heading}` })
      }
    })
  })
  return items
}

export function DocsSearchTrigger() {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState([])

  useEffect(() => {
    injectCopyButtons()
    injectPrevNextNav()
    setIndex(buildSearchIndex())
  }, [])

  useEffect(() => {
    const onKey = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((v) => !v)
      } else if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return index.slice(0, 10)
    return index.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.kind.toLowerCase().includes(q) ||
        item.snippet.toLowerCase().includes(q)
    ).slice(0, 12)
  }, [query, index])

  function jump(id) {
    setOpen(false)
    setQuery('')
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    window.history.replaceState(null, '', `#${id}`)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-site-line bg-site-subtle px-3 text-xs text-site-copy transition-colors hover:border-site-ink/30 hover:text-site-ink"
        aria-label="Search documentation"
      >
        <Search className="size-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Search docs…</span>
        <kbd className="hidden rounded border border-site-line bg-site-page px-1.5 py-0.5 font-mono text-[10px] text-site-muted sm:inline">
          Ctrl K
        </kbd>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[100] flex items-start justify-center bg-black/50 p-4 pt-20 backdrop-blur-xs"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search documentation"
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-site-line bg-site-page shadow-2xl"
          >
            <div className="flex items-center gap-2.5 border-b border-site-line px-4 py-3">
              <Search className="size-4 shrink-0 text-site-muted" aria-hidden="true" />
              <input
                autoFocus
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search sections, headings, or env vars…"
                className="min-w-0 flex-1 bg-transparent text-sm text-site-ink outline-none placeholder:text-site-muted"
              />
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close search"
                className="rounded-md p-1 text-site-muted hover:bg-site-subtle hover:text-site-ink"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <ul className="max-h-80 divide-y divide-site-line overflow-y-auto">
              {matches.length ? matches.map((item, i) => (
                <li key={`${item.id}-${item.title}-${i}`}>
                  <button
                    type="button"
                    onClick={() => jump(item.id)}
                    className="flex w-full flex-col gap-0.5 px-4 py-3 text-left transition-colors hover:bg-site-subtle"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-site-ink">{item.title}</span>
                      <span className="rounded border border-site-line bg-site-subtle px-1.5 py-0.5 font-mono text-[10px] text-site-muted">
                        {item.kind}
                      </span>
                    </div>
                    {item.snippet && (
                      <span className="truncate text-xs text-site-copy">{item.snippet}</span>
                    )}
                  </button>
                </li>
              )) : (
                <li className="px-4 py-8 text-center text-sm text-site-muted">No matching sections found.</li>
              )}
            </ul>
          </div>
        </div>
      )}
    </>
  )
}

export function DocsInstallTabs() {
  const [tab, setTab] = useState('cpu')
  const [copied, setCopied] = useState(false)

  const commands = {
    cpu: `docker compose -f docker-compose.yml -f docker-compose.cpu.yml up --build -d
docker compose exec ollama ollama pull qwen3.5:4b
docker compose exec ollama ollama pull llama3.2:3b`,
    gpu: `docker compose --profile ai up --build -d frontend ai-service ai-service-visual
docker compose --profile ai exec ollama ollama pull qwen3.5:4b
docker compose --profile ai exec ollama ollama pull llama3.2:3b`,
    win: `git clone https://github.com/Jnanamithran/ekip-platform.git
cd ekip-platform
# Start with Docker Desktop (Linux/WSL 2 engine)
docker compose -f docker-compose.yml -f docker-compose.cpu.yml up --build -d`,
  }

  async function copy() {
    await navigator.clipboard.writeText(commands[tab])
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="my-4 overflow-hidden rounded-xl border border-site-line bg-site-subtle">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-site-line px-3 py-2">
        <div className="flex flex-wrap gap-1" role="tablist" aria-label="Deployment stack">
          {[
            ['cpu', 'CPU Text Stack'],
            ['gpu', 'GPU Visual Stack'],
            ['win', 'Windows / WSL 2'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => {
                setTab(id)
                setCopied(false)
              }}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                tab === id
                  ? 'bg-site-page text-site-ink shadow-xs ring-1 ring-site-line'
                  : 'text-site-copy hover:text-site-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-md border border-site-line bg-site-page px-2 py-1 text-[11px] font-medium text-site-copy hover:text-site-ink"
        >
          {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
      <pre className="!m-0 !rounded-none !border-0"><code>{commands[tab]}</code></pre>
    </div>
  )
}

export { ArrowLeft, ArrowRight }
