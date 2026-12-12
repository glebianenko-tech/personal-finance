import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  // A local dev server and Playwright can start at the same time.
  cacheDir: mode === 'e2e' ? 'node_modules/.vite-e2e' : 'node_modules/.vite',
  server: { watch: { ignored: ['**/.vite/**'] } },
  optimizeDeps: {
    entries: mode === 'e2e' ? ['index.html', 'tests/fixtures/ui.html'] : ['index.html'],
    include: ['react', 'react-dom/client', 'lucide-react', 'cn'],
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
}))
