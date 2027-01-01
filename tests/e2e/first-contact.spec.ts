import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// Lo que un vendedor hace a diario sin pensar en etapas: hablar con el cliente lo pasa de Nuevo a
// Contactado, cerrar está a la vista en la ficha, y un negocio sin próxima acción se programa desde el contacto.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

// Con SHOTS_DIR, guarda capturas de cada paso (para revisar el diseño; la prueba no las necesita).
const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env['SHOTS_DIR']) await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: true });
};

// Con MOBILE, el mismo recorrido en un teléfono (para revisar el diseño).
if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });

test('primer contacto, cerrar a la vista y programar desde el contacto', async ({ page }) => {
  const phone = testPhone();
  const contact = `Contacto E2E ${Date.now()}`;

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

  // Un negocio abierto se gana o se pierde desde arriba, junto a Llamar.
  const stage = (key: keyof typeof es) => page.getByRole('button', { name: text(key), exact: true });
  await expect(stage('stage.new')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('button', { name: text('close.markWon') })).toBeVisible();
  await expect(page.getByRole('button', { name: text('detail.markLost') })).toBeVisible();
  await shot(page, 'deal-header');

  // Registrar una llamada en la ficha: el negocio pasa solo a Contactado.
  await page.getByRole('radio', { name: text('channel.call') }).click();
  await page.locator('#log-body').fill('Contestó, quiere precio.');
  await page.getByRole('button', { name: text('detail.log'), exact: true }).click();
  await expect(page.getByText(text('fu.nowContacted'))).toBeVisible();
  await expect(stage('stage.contacted')).toHaveAttribute('aria-current', 'step');

  // En la ficha del contacto: el negocio abierto, con su valor y sin la categoría de precio.
  await page.getByRole('link', { name: text('client.open') }).click();
  await expect(page).toHaveURL(/\/contacts\/[^/]+$/);
  await expect(page.getByRole('heading', { name: text('contact.openTitle') })).toBeVisible();

  // Si se queda sin próxima acción, se programa ahí mismo.
  const card = page.locator('article').filter({ hasText: SERVICE.name });
  if (await card.getByRole('button', { name: text('fu.change') }).count()) {
    await card.getByRole('button', { name: text('fu.change') }).click();
    await card.getByRole('button', { name: text('fu.discard') }).click();
  }
  const scheduleOne = card.getByRole('button', { name: text('contact.scheduleOne') });
  await expect(scheduleOne).toBeVisible();
  await shot(page, 'contact-orphan');
  await scheduleOne.click();
  await shot(page, 'contact-schedule');
  await card.getByRole('button', { name: text('common.schedule') }).click();
  await expect(scheduleOne).toBeHidden();
  await expect(card.getByRole('button', { name: text('fu.change') })).toBeVisible();
});
