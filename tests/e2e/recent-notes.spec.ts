import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// Lo que se anotó de un negocio se relee en Hoy, antes de volver a llamar, sin abrir la ficha:
// la última nota en la fila y las últimas tres en «Ver detalles».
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

test('las últimas notas del negocio se ven desde Hoy', async ({ page }) => {
  const phone = testPhone();
  const contact = `Notas E2E ${Date.now()}`;

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(
    ({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name),
    ADMIN,
  );
  await expect(page).toHaveURL(/\/today/);

  // Un negocio nuevo, con su llamada para mañana (lo que propone la captura).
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

  // Se anota en la ficha: una llamada y luego una nota.
  await page.getByRole('radio', { name: text('channel.call') }).click();
  await page.locator('#log-body').fill('Se le mandó el catálogo por WhatsApp.');
  await page.getByRole('button', { name: text('detail.log'), exact: true }).click();
  await expect(page.getByText('Se le mandó el catálogo por WhatsApp.')).toBeVisible();
  await expect(page.locator('#log-body')).toHaveValue('');
  await page.getByRole('radio', { name: text('act.note') }).click();
  await page.locator('#log-body').fill('Prefiere que lo llamen por la mañana, antes de las 11.');
  await page.getByRole('button', { name: text('detail.log'), exact: true }).click();
  await expect(page.getByText('Prefiere que lo llamen por la mañana')).toBeVisible();

  // En Hoy, el día de la llamada: la fila ya dice lo último que se anotó.
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await page.goto(`/today?date=${tomorrow}`);
  const row = page.locator('app-followup-item').filter({ hasText: contact });
  await expect(
    row.getByText('Prefiere que lo llamen por la mañana, antes de las 11.'),
  ).toBeVisible();
  await shot(page, 'today-row');

  // «Ver detalles» enseña las últimas notas, la más nueva primero.
  await row.getByRole('button', { name: text('fu.detailsOf', { name: contact }) }).click();
  const notes = row.getByRole('region', { name: text('fu.recentNotes') });
  await expect(notes.getByRole('listitem')).toHaveCount(2);
  await expect(notes.getByRole('listitem').first()).toContainText('Prefiere que lo llamen');
  await expect(notes.getByRole('listitem').nth(1)).toContainText('Se le mandó el catálogo');
  await shot(page, 'today-details');
});
