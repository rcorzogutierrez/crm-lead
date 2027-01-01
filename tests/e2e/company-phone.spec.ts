import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// Un teléfono en Empresa (pasó con Ktrachos Mini Market, 29 dic 2026): no se guarda, y el aviso lo
// arregla de un toque: lo pasa a Teléfono si no había, o lo quita si ya es uno de sus números.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env['SHOTS_DIR']) await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png` });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });
if (process.env['WIDE']) test.use({ viewport: { width: 2560, height: 1300 } });

test('un teléfono en Empresa no se guarda: se pasa a Teléfono o se quita', async ({ page }) => {
  const phone = testPhone();
  const name = `Ktrachos Mini Market ${Date.now()}`;

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name), ADMIN);
  await expect(page).toHaveURL(/\/today/);

  // Captura: el número escrito en Empresa, sin teléfono.
  await page.getByRole('button', { name: text('shell.newLead') }).first().click();
  const drawer = page.getByRole('dialog', { name: text('shell.newLead') });
  await drawer.getByRole('combobox', { name: text('capture.who') }).fill(name);
  await drawer.getByRole('option', { name: text('capture.newContact', { name }) }).click();
  // La app pasa el foco a Teléfono justo después de pintar; escribir antes lo mandaría ahí.
  await expect(drawer.getByLabel(text('field.phoneWa'))).toBeFocused();
  await drawer.getByLabel(text('field.company')).fill(phone.e164);
  await expect(drawer.getByText(text('form.companyIsPhone'))).toBeVisible();
  await expect(drawer.getByLabel(text('field.company'))).toHaveAttribute('aria-invalid', 'true');
  await shot(page, 'capture-company-phone');

  await drawer.getByRole('button', { name: text('form.companyToPhone') }).click();
  await expect(drawer.getByLabel(text('field.phoneWa'))).toHaveValue(phone.display);
  await expect(drawer.getByLabel(text('field.company'))).toHaveValue('');
  await expect(drawer.getByText(text('form.companyIsPhone'))).toBeHidden();
  await shot(page, 'capture-moved');

  await drawer.getByLabel(text('field.service'), { exact: true }).selectOption(SERVICE.id);
  await drawer.getByRole('button', { name: text('capture.saveOpen') }).click();
  await expect(page).toHaveURL(/\/leads\/[^/]+$/);

  // Ficha del negocio: el mismo número otra vez en Empresa sobra, y no deja guardar.
  const client = page.getByRole('region', { name: text('client.title') });
  await client.getByRole('button', { name: text('client.editOf', { name }) }).click();
  await client.getByLabel(text('field.company')).fill(phone.digits);
  await client.getByRole('button', { name: text('common.save') }).click();
  await expect(client.getByText(text('form.companyIsPhone'))).toBeVisible();
  await shot(page, 'deal-company-phone');

  await client.getByRole('button', { name: text('form.companyClear') }).click();
  await expect(client.getByLabel(text('field.company'))).toHaveValue('');
  await expect(client.getByLabel(text('field.company'))).toBeFocused();
  await client.getByLabel(text('field.company')).fill('Ktrachos Mini Market');
  await client.getByRole('button', { name: text('common.save') }).click();
  await expect(client.getByText('Ktrachos Mini Market', { exact: true })).toBeVisible();
});
