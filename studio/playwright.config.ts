import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:5199',
    viewport: { width: 1440, height: 900 },
    colorScheme: 'light',
    browserName: 'chromium',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.BASE_URL ? undefined : { command: 'pnpm vite --port 5199 --strictPort', port: 5199, reuseExistingServer: true },
})
