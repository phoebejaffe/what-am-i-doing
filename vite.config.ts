import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const port = Number(process.env.PORT) || 3470

export default defineConfig({
  // GitHub Pages serves the repo at /<repo>/; local dev stays at /.
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  server: { port, strictPort: true },
  preview: { port, strictPort: true },
})
