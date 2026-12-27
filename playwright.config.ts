import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './tests/e2e', fullyParallel: false,
  workers: 1,
  use: { baseURL: 'http://localhost:3000', trace: 'off' },
  projects: [
    { name: 'setup', testMatch: /clerk\.setup\.ts/ },
    { name: 'chromium', testIgnore: /clerk\.setup\.ts/, dependencies: ['setup'] },
  ],
  webServer: {
    command: process.env.E2E_PRODUCTION === '1' ? 'npm run build && npm run start' : 'npm run dev',
    url: 'http://localhost:3000', reuseExistingServer: false,
  },
});
