import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ plugins: [react()], worker: { format: 'es' }, server: { port: 5199 },
  // Loaded only when a plan is read, so found late, which would reload the page in the middle of an upload.
  optimizeDeps: { include: ['tesseract.js', 'pdfjs-dist'] },
})
