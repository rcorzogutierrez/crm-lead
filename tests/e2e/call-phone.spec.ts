import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

// Con SHOTS_DIR, guarda capturas de cada paso (para revisar el diseño; la prueba no las necesita).
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env['SHOTS_DIR'])
    await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: true });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });

// En Hoy, una llamada enseña el número del cliente en la fila (como el teléfono junto a la tarea de llamada
// en los CRM): se marca sin abrir «Ver detalles». Las demás acciones no lo repiten.
test('una llamada en Hoy muestra el número para marcarlo', async ({ page }) => {
  const phone = testPhone();
  const contact = `Número E2E ${Date.now()}`;

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(
    ({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name),
    ADMIN,
  );
  await expect(page).toHaveURL(/\/today/);

  // Un negocio nuevo con teléfono: la captura le propone una llamada para mañana.
  await page
    .getByRole('button', { name: text('shell.newLead') })
    .first()
    .click();
  const drawer = page.getByRole('dialog', { name: text('shell.newLead') });
  await drawer.getByRole('combobox', { name: text('capture.who') }).fill(contact);
  await drawer.getByRole('option', { name: text('capture.newContact', { name: contact }) }).click();
  // La app pasa el foco a Teléfono justo después de pintar; escribir antes lo mandaría ahí.
  await expect(drawer.getByLabel(text('field.phoneWa'))).toBeFocused();
  await drawer.getByLabel(text('field.phoneWa')).fill(phone.digits);
  await drawer.getByLabel(text('field.service'), { exact: true }).selectOption(SERVICE.id);
  await drawer.getByRole('button', { name: text('capture.saveOpen') }).click();
  await expect(page).toHaveURL(/\/leads\/[^/]+$/);

  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.goto(`/today?date=${tomorrow}`);
  const row = page.locator('app-followup-item').filter({ hasText: contact });
  const number = row.getByRole('link', { name: phone.display });
  await expect(number).toBeVisible();
  await expect(number).toHaveAttribute('href', `tel:${phone.e164}`);
  await shot(page, 'today-call');

  // Pasada a WhatsApp, la fila ya no enseña el número.
  await row.getByRole('button', { name: text('fu.change') }).click();
  await row.getByRole('button', { name: text('channel.whatsapp'), exact: true }).click();
  await expect(
    row.getByRole('button', { name: text('channel.whatsapp'), exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(number).toHaveCount(0);
});
