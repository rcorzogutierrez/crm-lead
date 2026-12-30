import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// Un negocio creado a mano no sale como «Formulario web», y la ficha del contacto dice por dónde llegó.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env['SHOTS_DIR']) await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: true });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });

test('origen: lo creado a mano es «Agregado a mano» y se ve en la ficha del contacto', async ({ page }) => {
  const name = `Mercado Origen ${Date.now()}`;

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name), ADMIN);
  await expect(page).toHaveURL(/\/today/);

  await page.getByRole('button', { name: text('shell.newLead') }).first().click();
  const drawer = page.getByRole('dialog', { name: text('shell.newLead') });
  await drawer.getByRole('combobox', { name: text('capture.who') }).fill(name);
  await drawer.getByRole('option', { name: text('capture.newContact', { name }) }).click();
  // La app pasa el foco a Teléfono justo después de pintar; escribir antes lo mandaría ahí.
  await expect(drawer.getByLabel(text('field.phoneWa'))).toBeFocused();
  await drawer.getByLabel(text('field.phoneWa')).fill(testPhone().digits);
  await drawer.getByLabel(text('field.service'), { exact: true }).selectOption(SERVICE.id);
  // «Formulario web» no se ofrece al crear a mano.
  await drawer.getByText(text('capture.more')).click();
  const source = drawer.getByLabel(text('field.source'));
  await expect(source).toHaveValue('manual');
  await expect(source.locator('option[value="web"]')).toHaveCount(0);
  await drawer.getByRole('button', { name: text('capture.saveOpen') }).click();
  await expect(page).toHaveURL(/\/leads\/[^/]+$/);

  await page.goto(`/contacts?search=${encodeURIComponent(name)}`);
  await page.getByRole('link', { name }).first().click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  const manual = text('source.manual');
  // En los datos del contacto (su primer negocio) y en la tarjeta del negocio abierto.
  await expect(page.getByText(text('contact.firstSource'), { exact: true }).locator('xpath=following-sibling::dd')).toHaveText(manual);
  await expect(page.locator('article').getByText(new RegExp(`abierta .*· ${manual}`))).toBeVisible();
  await shot(page, 'contact-source');
});
