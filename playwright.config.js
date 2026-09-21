import { defineConfig } from '@playwright/test';
const port = Number(process.env.PAGES_TEST_PORT || 4173);

export default defineConfig({
  testDir: './tests/browser',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    headless: true,
  },
  webServer: {
    command: 'python3 scripts/serve_pages.py',
    url: `http://127.0.0.1:${port}/browser_jockey/`,
    // A pre-existing server may serve an old copied build, giving false passes.
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
