import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:5188'
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.pw.ts',
  use: { screenshot: 'only-on-failure', baseURL, channel: process.env.PW_CHANNEL, locale: 'vi-VN', timezoneId: 'Asia/Ho_Chi_Minh' },
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 5188 --strictPort',
    url: baseURL,
    env: { VITE_SUPABASE_URL: 'https://fixture.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'fixture-key' },
  },
})
