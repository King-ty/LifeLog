import { defineConfig, devices } from '@playwright/test';

// Parallel acceptance branches may be serving a different production build.
// Never attach a test to an unverified server from another checkout.
const port = Number(process.env.LIFELOG_E2E_PORT ?? 4173);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('Invalid LIFELOG_E2E_PORT');
const origin = 'http://127.0.0.1:' + port;

// End-to-end tests run against the real static web build (dist-web) served
// with the default relative base. Rebuild every run so a previous sub-path
// deploy build (TIMEFLOW_WEB_BASE=...) never leaks into tests.
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never' }]]
    : [['list']],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: origin,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    command:
      'npm run build && npx vite preview --host 127.0.0.1 --port ' +
      port +
      ' --strictPort',
    url: origin + '/',
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
