import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// Varias personas en un negocio: llamas a Joaquin y te dan el número de Julio. El número que se
// guardó con su nombre pasa a persona, se añade otra con su cargo y Julio pasa a ser el principal.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

const shot = async (page: import('@playwright/test').Page, name: string) => {
  if (process.env['SHOTS_DIR']) await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: true });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });
if (process.env['WIDE']) test.use({ viewport: { width: 2560, height: 1300 } });

test('personas del negocio: pasar un teléfono a persona, añadir otra y cambiar la principal', async ({ page }) => {
  const [main, julio, ana] = [testPhone(), testPhone(), testPhone()];
  const business = `Supermercado E2E ${Date.now()}`;

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name), ADMIN);
  await expect(page).toHaveURL(/\/today/);

  await page.getByRole('button', { name: text('shell.newLead') }).first().click();
  const drawer = page.getByRole('dialog', { name: text('shell.newLead') });
  await drawer.getByRole('combobox', { name: text('capture.who') }).fill('Joaquin');
  await drawer.getByRole('option', { name: text('capture.newContact', { name: 'Joaquin' }) }).click();
  // La app pasa el foco a Teléfono justo después de pintar; escribir antes lo mandaría ahí.
  await expect(drawer.getByLabel(text('field.phoneWa'))).toBeFocused();
  await drawer.getByLabel(text('field.phoneWa')).fill(main.digits);
  await drawer.getByLabel(text('field.company')).fill(business);
  await drawer.getByLabel(text('field.service'), { exact: true }).selectOption(SERVICE.id);
  await drawer.getByRole('button', { name: text('capture.saveOpen') }).click();
  await expect(page).toHaveURL(/\/leads\/[^/]+$/);
  const client = page.getByRole('region', { name: text('client.title') });

  // Como hizo Rafa: el número de Julio como otro teléfono, con su nombre y luego «Móvil».
  await client.getByRole('button', { name: text('phones.add') }).click();
  await client.getByLabel(text('phones.number')).fill(julio.digits);
  await client.getByRole('textbox', { name: text('phones.label') }).fill('Julio');
  await client.getByRole('button', { name: text('phones.tag.mobile'), exact: true }).click();
  // El tipo se suma al nombre en vez de pisarlo.
  await expect(client.getByRole('textbox', { name: text('phones.label') })).toHaveValue('Julio · Móvil');
  await client.getByRole('button', { name: text('common.save') }).click();
  await expect(client.getByText('Julio · Móvil')).toBeVisible();

  // Mientras se edita un número, «Añadir teléfono» sigue a la vista.
  await client.getByRole('button', { name: text('phones.editAria', { number: main.display }) }).click();
  await expect(client.getByRole('button', { name: text('phones.add') })).toBeVisible();
  await client.getByRole('button', { name: text('common.cancel') }).click();
  await shot(page, 'people-phone-with-name');

  // «Pasar a persona»: Julio aparece como persona con ese número.
  await client.getByRole('button', { name: text('people.fromPhoneAria', { number: julio.display, name: 'Julio · Móvil' }) }).click();
  await expect(page.getByText(text('people.fromPhoneDone', { name: 'Julio' }))).toBeVisible();
  const people = client.getByRole('list', { name: text('people.title', { business }) });
  await expect(people.getByText('Julio', { exact: true })).toBeVisible();
  await expect(people.getByRole('link', { name: julio.display })).toBeVisible();

  // Otra persona, con su cargo.
  await client.getByRole('button', { name: text('people.add') }).click();
  await expect(client.getByLabel(text('people.name'))).toBeFocused();
  await client.getByLabel(text('people.name')).fill('Ana');
  await client.getByRole('button', { name: text('people.role.buyer'), exact: true }).click();
  await client.getByLabel(text('phones.number')).fill(ana.digits);
  await shot(page, 'people-add');
  await client.getByRole('button', { name: text('common.save') }).click();
  await expect(people.getByText('· Compras')).toBeVisible();
  await shot(page, 'people-list');

  // Un número que ya es de alguien del contacto no se repite.
  await client.getByRole('button', { name: text('people.add') }).click();
  await client.getByLabel(text('people.name')).fill('Otro');
  await client.getByLabel(text('phones.number')).fill(julio.digits);
  await client.getByRole('button', { name: text('common.save') }).click();
  await expect(client.getByText(text('people.errDuplicate'))).toBeVisible();
  await client.getByRole('button', { name: text('common.cancel') }).click();

  // Julio pasa a ser el principal: el negocio toma su nombre y Joaquin queda en la lista.
  await client.getByRole('button', { name: text('people.editAria', { name: 'Julio' }) }).click();
  await client.getByRole('button', { name: text('people.makePrimary') }).click();
  await expect(page.getByText(text('people.primarySet', { name: 'Julio' }))).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Julio');
  await expect(people.getByText('Joaquin', { exact: true })).toBeVisible();
  await shot(page, 'people-primary');

  // Una acción con Ana: la fila lo dice y Llamar marca su número.
  const next = page.locator('section[aria-labelledby="next-title"]');
  await next.getByRole('button', { name: text('detail.addAnother') }).click();
  await next.getByRole('radiogroup', { name: text('people.with') }).getByRole('radio', { name: 'Ana' }).click();
  await next.getByRole('button', { name: text('common.schedule') }).click();
  await expect(page.getByText(text('next.scheduled'))).toBeVisible();
  const row = next.locator('app-followup-item').filter({ hasText: text('people.withName', { name: 'Ana' }) });
  await expect(row).toHaveCount(1);
  await expect(row.getByRole('link', { name: text('fu.callName', { name: 'Ana' }) })).toHaveAttribute('href', `tel:${ana.e164}`);
  await shot(page, 'people-action-with');

  // «Hecho» pregunta con quién se habló (empieza en Ana) y el historial lo apunta.
  await row.getByRole('button', { name: text('fu.doneBtn') }).click();
  const who = next.getByRole('radiogroup', { name: text('people.withWho') });
  await expect(who.getByRole('radio', { name: 'Ana' })).toHaveAttribute('aria-checked', 'true');
  await next.getByRole('radio', { name: text('fu.nextNone') }).click();
  await next.getByLabel(text('fu.whatHappened')).fill('Pide precios para enero');
  await shot(page, 'people-done-with');
  await next.getByRole('button', { name: text('common.save') }).click();
  await expect(page.getByText(`${text('channel.call')} ${text('people.withName', { name: 'Ana' })}`).first()).toBeVisible();
  await shot(page, 'people-history-with');

  // En la ficha del contacto están las mismas personas, y buscarlas encuentra el negocio.
  await client.getByRole('link', { name: text('client.open') }).click();
  await expect(page.getByRole('list', { name: text('people.title', { business }) }).getByText('Ana', { exact: true })).toBeVisible();
  await shot(page, 'contact-people');
  await page.goto('/contacts?search=Ana');
  await expect(page.getByRole('link', { name: business }).filter({ visible: true }).first()).toBeVisible();
});
