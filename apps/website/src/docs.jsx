import {createRoot} from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import ThemeToggle from './ThemeToggle'
import {DocsSearchTrigger, DocsInstallTabs} from './DocsEnhancements'

createRoot(document.getElementById('docs-theme-toggle')).render(<ThemeToggle/>)

const searchEl = document.getElementById('docs-search-trigger')
if (searchEl) createRoot(searchEl).render(<DocsSearchTrigger/>)

const tabsEl = document.getElementById('docs-install-tabs')
if (tabsEl) createRoot(tabsEl).render(<DocsInstallTabs/>)
