import { defineConfig } from '@playwright/test'

const browser = process.env.PW_BROWSER ?? (process.env.CI || process.platform !== 'win32' ? 'chromium' : 'msedge')
if (browser !== 'msedge' && browser !== 'chromium') {
  throw new Error('PW_BROWSER must be msedge or chromium')
}

const dev = 'http://127.0.0.1:5176'
const preview = 'http://127.0.0.1:4176'

export default defineConfig({
  testDir: './tests/e2e',
  forbidOnly: true,
  reporter: 'list',
  use: {
    browserName: 'chromium',
    ...(browser === 'msedge' ? { channel: 'msedge' } : {}),
  },
  projects: [
    { name: 'dev', use: { baseURL: dev }, testIgnore: /production\.spec\.ts$/ },
    { name: 'preview', use: { baseURL: preview }, testIgnore: /components\.spec\.ts$/ },
  ],
  webServer: [
    { command: 'npm run dev -- --mode e2e --host 127.0.0.1 --port 5176 --strictPort', url: dev },
    { command: 'npm run preview -- --mode e2e --host 127.0.0.1 --port 4176 --strictPort', url: preview },
  ],
})
