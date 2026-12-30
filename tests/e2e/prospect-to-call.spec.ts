import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN } from './seed';
import { testPhone } from './phones';

// Un prospecto agregado a mano antes de hablar con él (p. ej. sacado de Google Maps): «Aún no
// contactado» lo deja en Por llamar sin abrir negocio, como el lead sin calificar de los CRM.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

// Con SHOTS_DIR, guarda capturas de cada paso (para revisar el diseño; la prueba no las necesita).
const shot = async (page: import('@playwright/test').Page, name: string, full = true) => {
  if (!process.env['SHOTS_DIR']) return;
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: full });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });

test('aún no contactado: va a Por llamar sin abrir negocio', async ({ page }) => {
  const phone = testPhone();
  const contact = `Prospecto E2E ${Date.now()}`;

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name), ADMIN);
  await expect(page).toHaveURL(/\/today/);

  await page.getByRole('button', { name: text('shell.newLead') }).first().click();
  // El título pasa a «Nuevo contacto» al elegir «Aún no contactado»: se busca el panel sin nombre.
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('combobox', { name: text('capture.who') }).fill(contact);
  await drawer.getByRole('option', { name: text('capture.newContact', { name: contact }) }).click();
  // La app pasa el foco a Teléfono justo después de pintar; escribir antes lo mandaría ahí.
  await expect(drawer.getByLabel(text('field.phoneWa'))).toBeFocused();
  await drawer.getByLabel(text('field.address')).fill('2900 W 12th Ave, Hialeah, FL 33012');

  // Sin teléfono no se puede llamar: iría a Por completar.
  await drawer.getByText(text('capture.prospect'), { exact: true }).click();
  await expect(drawer.getByRole('radio', { name: new RegExp(text('capture.prospect')) })).toBeChecked();
  await expect(drawer.getByRole('heading', { name: text('capture.newProspect') })).toBeVisible();
  await expect(drawer.getByText(text('capture.prospectComplete'))).toBeVisible();
  await expect(drawer.getByText(text('capture.whatTitle'))).toBeHidden();
  await expect(drawer.getByRole('button', { name: text('capture.saveToComplete') })).toBeVisible();

  // Con teléfono, a Por llamar.
  await drawer.getByLabel(text('field.phoneWa')).fill(phone.digits);
  await expect(drawer.getByText(text('capture.prospectCall'))).toBeVisible();
  await shot(page, 'drawer-prospect', false);
  await drawer.getByRole('button', { name: text('capture.saveOpen') }).click();

  await expect(page).toHaveURL(/\/contacts\/call\?id=/);
  await expect(page.getByRole('heading', { level: 2, name: contact })).toBeVisible();
  await shot(page, 'por-llamar');

  // No abrió negocio: Negocios no lo lista.
  await page.goto(`/leads?search=${encodeURIComponent(contact)}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText(contact)).toHaveCount(0);
});
