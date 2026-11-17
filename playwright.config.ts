import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4397',
    headless: true,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://127.0.0.1:4397/api/config',
    reuseExistingServer: false,
    env: {
      PORT: '4397',
      DEEPSEEK_API_KEY: '',
      LOCAL_READ_ALLOWLIST: '["http://localhost:4399/status"]',
    },
  },
});
