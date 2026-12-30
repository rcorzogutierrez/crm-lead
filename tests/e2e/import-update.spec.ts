import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN } from './seed';
import { testPhone } from './phones';

// Volver a cargar un listado (como «actualizar los que ya existen» en los importadores de los CRM):
// completa el teléfono de los que no lo tenían (y pasan a Por llamar), pregunta qué hacer si ya
// tenían otro y pide decidir los posibles repetidos antes de cargar.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string | number> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, String(v)), es[key] as string);

const shot = async (page: import('@playwright/test').Page, name: string, full = true) => {
  if (!process.env['SHOTS_DIR']) return;
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${process.env['SHOTS_DIR']}/${name}.png`, fullPage: full });
};

if (process.env['MOBILE']) test.use({ viewport: { width: 390, height: 844 } });

async function paste(page: import('@playwright/test').Page, rows: string[][]): Promise<void> {
  await page.goto('/contacts/import');
  await page.getByText(text('import.orPaste')).click();
  await page.getByLabel(text('import.pasteLabel')).fill([['Negocio', 'Dirección', 'Teléfono'], ...rows].map((r) => r.join('\t')).join('\n'));
  await page.getByRole('button', { name: text('import.usePaste') }).click();
}

test('recargar un listado completa teléfonos y avisa de posibles repetidos', async ({ page }) => {
  const s = String(Date.now()).slice(-6);
  const gaby = `Gaby Grocery ${s}`;
  const amy = `Amy Market ${s}`;
  const ahorro = `El Ahorro ${s}`;
  const [old, found, other] = [testPhone(), testPhone(), testPhone()];

  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name), ADMIN);
  await expect(page).toHaveURL(/\/today/);

  // Primer listado: dos sin teléfono y uno con teléfono.
  await paste(page, [
    [gaby, `1 W 1st St ${s}, Hialeah`, ''],
    [amy, `908 E 25th St ${s}, Hialeah`, ''],
    [ahorro, `1880 Palm Ave ${s}, Hialeah`, old.digits],
  ]);
  await page.getByRole('button', { name: text('import.doN', { n: 3 }) }).click();
  await expect(page.getByText(text('import.doneN', { n: 3 }))).toBeVisible();

  // El mismo listado, ahora con teléfonos y algún nombre o dirección distinto.
  await paste(page, [
    [gaby, `1 W 1st St ${s}, Hialeah`, found.digits],
    [`${gaby} (E 17th St)`, `70 E 17th St ${s}, Hialeah`, ''],
    [amy, `976 E 25th St ${s}, Hialeah`, ''],
    [ahorro, `1880 Palm Ave ${s}, Hialeah`, other.digits],
  ]);

  // Posibles repetidos: no se carga hasta decidirlos.
  const suspects = page.getByRole('region', { name: new RegExp(text('import.suspectTitle')) });
  await expect(suspects.getByRole('radiogroup')).toHaveCount(2);
  await expect(page.getByText(text('import.decideN', { n: 2 }))).toBeVisible();
  await expect(page.getByRole('button', { name: text('import.doFillN', { n: 2 }) })).toBeDisabled();

  // Teléfono distinto: por defecto se añade, sin reemplazar.
  const phones = page.getByRole('region', { name: new RegExp(text('import.phoneTitle')) });
  const ahorroPhone = phones.getByRole('radiogroup', { name: text('import.phoneAsk', { name: ahorro }) });
  await expect(ahorroPhone.getByRole('radio', { name: text('import.phone.add') })).toHaveAttribute('aria-checked', 'true');
  await expect(phones.getByText(old.display)).toBeVisible();
  await expect(phones.getByText(other.display)).toBeVisible();
  await shot(page, 'recargar-antes');
  const axe = await new AxeBuilder({ page }).include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);

  await suspects.getByRole('radiogroup', { name: text('import.suspectAsk', { name: `${gaby} (E 17th St)` }) }).getByRole('radio', { name: text('import.isSame') }).click();
  await suspects.getByRole('radiogroup', { name: text('import.suspectAsk', { name: amy }) }).getByRole('radio', { name: text('import.isOther') }).click();
  await ahorroPhone.getByRole('radio', { name: text('import.phone.replace') }).click();
  await expect(page.getByText(text('import.decideN', { n: 2 }))).toBeHidden();
  await shot(page, 'recargar-decidido');

  // Amy (otra dirección) entra como nuevo; Gaby recibe teléfono y El Ahorro cambia el suyo.
  await page.getByRole('button', { name: text('import.do1') }).click();
  await expect(page.getByText(text('import.done1'))).toBeVisible();
  await expect(page.getByText(text('import.filledN', { n: 2 }))).toBeVisible();
  await expect(page.getByText(text('import.nowToCall1'))).toBeVisible();
  await shot(page, 'recargar-hecho', false);

  // Gaby ya no está por completar: está en Por llamar con su teléfono.
  await page.goto('/contacts/call');
  await page.getByRole('searchbox').fill(gaby);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: gaby })).toBeVisible();
  await expect(page.getByText(found.display).first()).toBeVisible();
});
