import { defineConfig, devices } from '@playwright/test';

// Pruebas de punta a punta (tests/e2e/): la app de verdad en Chromium, contra los emuladores de
// Firebase (proyecto demo-crm-lead), nunca contra la nube. `npm run e2e` arranca los emuladores
// con `emulators:exec` y este archivo arranca `ng serve -c emulator`.
const port = 4300;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: 'test-results',
  globalSetup: './tests/e2e/global-setup.ts',
  // Un solo trabajador: las pruebas comparten la empresa sembrada en el emulador.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env['CI'],
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'es-US',
    timezoneId: 'America/New_York',
    trace: process.env['CI'] ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
    actionTimeout: 10_000,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Para usar un Chromium ya instalado en la máquina (otro que el de esta versión de Playwright).
        launchOptions: process.env['PLAYWRIGHT_CHROMIUM_PATH']
          ? { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] }
          : {},
      },
    },
  ],
  webServer: {
    command: `npx ng serve -c emulator --host 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env['CI'],
    timeout: 180_000,
  },
});
