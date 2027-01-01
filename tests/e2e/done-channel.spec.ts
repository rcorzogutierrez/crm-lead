import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// Hecho dice cómo se hizo de verdad: una acción agendada como WhatsApp que acabó en llamada
// queda en el historial como Llamada (como el tipo de actividad al completar una tarea en los CRM).
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

// Con SHOTS_DIR, guarda capturas de cada paso (para revisar el diseño; la prueba no las necesita).
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env['SHOTS_DIR']) await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: true });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });

test('Hecho guarda el canal con el que se hizo, no el agendado', async ({ page }) => {
  const phone = testPhone();
  const contact = `Canal E2E ${Date.now()}`;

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

  // La próxima acción pasa a WhatsApp.
  const next = page.locator('app-followup-item').first();
  await next.getByRole('button', { name: text('fu.change') }).click();
  await next.getByRole('button', { name: text('channel.whatsapp'), exact: true }).click();
  await expect(next.getByRole('button', { name: text('channel.whatsapp'), exact: true })).toHaveAttribute('aria-pressed', 'true');
  await next.getByRole('button', { name: text('fu.change') }).click();

  // Hecho: empieza en WhatsApp, se elige Llamada y la próxima acción la sigue.
  await next.getByRole('button', { name: text('fu.doneBtn') }).click();
  const how = next.getByRole('radiogroup', { name: text('fu.doneHow') });
  await expect(how.getByRole('radio', { name: text('channel.whatsapp') })).toHaveAttribute('aria-checked', 'true');
  await how.getByRole('radio', { name: text('channel.call') }).click();
  const nextChannel = next.getByRole('radiogroup', { name: text('fu.nextChannel') });
  await expect(nextChannel.getByRole('radio', { name: text('channel.call') })).toHaveAttribute('aria-checked', 'true');
  await next.getByLabel(text('fu.whatHappened')).fill('Lo llamé, llamar 10:30 o 11:00 am.');
  await shot(page, 'done-how');
  await next.getByRole('button', { name: text('common.save'), exact: true }).click();

  // En el historial queda como Llamada.
  const entry = page.locator('li').filter({ hasText: 'Lo llamé, llamar 10:30 o 11:00 am.' });
  await expect(entry).toContainText(text('channel.call'));
  await expect(entry).not.toContainText(text('channel.whatsapp'));
  await shot(page, 'history');
});
