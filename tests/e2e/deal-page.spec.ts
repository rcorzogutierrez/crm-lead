import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// La ficha del negocio que no confunde: el título es el cliente, la llamada pendiente pasa a visita
// sin marcar nada como hecho, y el email del cliente se añade ahí mismo.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env['SHOTS_DIR']) await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: true });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });

test('ficha del negocio: cliente arriba, cambiar la acción y editar al cliente', async ({ page }) => {
  const phone = testPhone();
  const contact = `Mercado E2E ${Date.now()}`;

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name), ADMIN);
  await expect(page).toHaveURL(/\/today/);

  await page.getByRole('button', { name: text('shell.newLead') }).first().click();
  const drawer = page.getByRole('dialog', { name: text('shell.newLead') });
  await drawer.getByRole('combobox', { name: text('capture.who') }).fill(contact);
  await drawer.getByRole('option', { name: text('capture.newContact', { name: contact }) }).click();
  // La app pasa el foco a Teléfono justo después de pintar; escribir antes lo mandaría ahí.
  await expect(drawer.getByLabel(text('field.phoneWa'))).toBeFocused();
  await drawer.getByLabel(text('field.phoneWa')).fill(phone.digits);
  await drawer.getByLabel(text('field.service'), { exact: true }).selectOption(SERVICE.id);
  await drawer.getByRole('button', { name: text('capture.saveOpen') }).click();
  await expect(page).toHaveURL(/\/leads\/[^/]+$/);

  // El título es el cliente, no el producto.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(contact);
  await shot(page, 'deal-top');

  // La llamada pendiente pasa a visita desde «Cambiar», sin marcarla como hecha.
  const next = page.locator('section[aria-labelledby="next-title"]');
  await next.getByRole('button', { name: text('fu.change') }).click();
  await next.getByRole('button', { name: text('channel.meeting'), exact: true }).click();
  await expect(page.getByText(text('fu.changed', { channel: text('channel.meeting') }))).toBeVisible();
  await expect(next.getByRole('button', { name: text('channel.meeting'), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await next.getByLabel(text('fu.noteLabel')).fill('Pasar por su local');
  await next.getByRole('button', { name: text('fu.noteSave') }).click();
  await expect(page.getByText(text('fu.noteSaved'))).toBeVisible();
  await expect(next.getByText('Pasar por su local').first()).toBeVisible();
  await expect(next.getByRole('button', { name: text('fu.noAnswer') })).toHaveCount(0);
  await shot(page, 'deal-change');

  // El email del cliente se añade aquí mismo y sale el botón Email arriba.
  const client = page.getByRole('region', { name: text('client.title') });
  await client.getByRole('button', { name: text('client.addEmail') }).click();
  await expect(client.getByLabel(text('field.email'))).toBeFocused();
  await client.getByLabel(text('field.email')).fill('compras@mercado-e2e.test');
  await shot(page, 'deal-client-edit');
  await client.getByRole('button', { name: text('common.save') }).click();
  await expect(client.getByRole('link', { name: 'compras@mercado-e2e.test' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Email', exact: true })).toBeVisible();
  await shot(page, 'deal-client-saved');

  // En la agenda, la misma acción tiene el mismo «Cambiar».
  // «Mañana» en la zona del navegador (playwright.config: America/New_York), no en la de la máquina:
  // de noche en Nueva York la máquina (UTC) ya va un día por delante.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  const day = d.toISOString().slice(0, 10);
  await page.goto(`/today?date=${day}`);
  await page.getByRole('button', { name: text('fu.changeOf', { name: contact }) }).click();
  await expect(page.getByRole('button', { name: text('channel.meeting'), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await shot(page, 'today-change');
});
