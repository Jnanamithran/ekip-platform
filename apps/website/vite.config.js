import {resolve} from 'node:path'
import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

export default defineConfig({
  base: './',
  plugins: [react(), tailwind()],
  input: {
    home: resolve(import.meta.dirname, 'index.html'),
    docs: resolve(import.meta.dirname, 'docs/index.html'),
  },
})
