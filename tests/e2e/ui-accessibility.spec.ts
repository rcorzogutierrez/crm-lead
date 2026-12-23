import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN } from './seed';

// Comprobación automática de accesibilidad (AXE, WCAG 2.x A y AA) en las pantallas principales,
// como admin para que se vean todas. Se llama "ui-…" para correr después de sell-and-invoice
// (un solo trabajador, orden alfabético): así hay un negocio ganado con factura que revisar. Sin
// ese dato también pasa, solo con menos contenido.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

// Sin animaciones: AXE mide el contraste con los colores finales, no a mitad de una transición.
test.use({ reducedMotion: 'reduce' });

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoViolations(page: Page, label: string): Promise<void> {
  // Esperar a que se vaya el esqueleto de carga, para revisar el contenido de verdad.
  await expect(page.locator('main .animate-pulse')).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const report = violations.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.map((n) => n.target.join(' ')).join('\n  ')}`,
  );
  expect(report, `AXE en ${label}`).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
});

test('pantallas públicas sin errores de AXE', async ({ page }) => {
  for (const path of ['/login', '/login?mode=request', '/privacy', '/terms']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expectNoViolations(page, path);
  }
});

test('pantallas de la app sin errores de AXE', async ({ page }) => {
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(
    ({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name),
    ADMIN,
  );
  await expect(page).toHaveURL(/\/today/);

  const paths = [
    '/today',
    '/today?view=week',
    '/today?view=month',
    '/contacts',
    '/contacts/import',
    '/leads',
    '/pipeline',
    '/reports',
    '/reports?view=mine',
    '/services',
    '/team',
    '/company',
    '/fields',
    '/sites',
    '/deletions',
  ];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await expectNoViolations(page, path);
  }

  // Fichas: el primer negocio y el primer contacto, si los hay.
  for (const [list, pattern] of [
    ['/leads', /\/leads\/[^/?]+$/],
    ['/contacts', /\/contacts\/[^/?]+$/],
  ] as const) {
    await page.goto(list);
    const link = page.locator(`main a[href^="${list}/"]`).first();
    if (await link.count()) {
      await link.click();
      await expect(page).toHaveURL(pattern);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expectNoViolations(page, page.url());
    }
  }
});
