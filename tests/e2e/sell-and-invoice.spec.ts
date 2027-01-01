import { expect, test } from '@playwright/test';
import { es } from '../../src/app/core/i18n/es';
import { ADMIN, SERVICE } from './seed';
import { testPhone } from './phones';

// Recorrido principal del CRM: un negocio nuevo con su próxima acción, se gana y se factura.
// Los textos salen de es.ts para que cambiar una etiqueta no rompa la prueba.
type EmulatorWindow = Window & {
  __emulatorSignIn: (email: string, name: string) => Promise<unknown>;
};

const text = (key: keyof typeof es, params: Record<string, string> = {}) =>
  Object.entries(params).reduce((s, [k, v]) => s.replace(`{${k}}`, v), es[key] as string);

test('crear un negocio, ganarlo y facturarlo', async ({ page }) => {
  const phone = testPhone();
  const contact = `Cliente E2E ${Date.now()}`;

  // Entrar: en el emulador, sin la ventana de Google. La invitación sembrada lo hace admin.
  await page.addInitScript(() => localStorage.setItem('crm-lead.lang', 'es'));
  await page.goto('/login');
  await page.waitForFunction(() => '__emulatorSignIn' in window);
  await page.evaluate(
    ({ email, name }) => (window as unknown as EmulatorWindow).__emulatorSignIn(email, name),
    ADMIN,
  );
  await expect(page).toHaveURL(/\/today/);

  // 1. Capturar el negocio (panel "Nuevo negocio") con su próxima acción.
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
  await drawer.getByLabel(text('field.address')).fill('6767 Pembroke Rd, Pembroke Pines, FL 33023');
  await drawer.getByLabel(text('field.service'), { exact: true }).selectOption(SERVICE.id);
  await expect(drawer.getByText(text('capture.interested'))).toBeVisible();
  await drawer.getByRole('button', { name: text('capture.saveOpen') }).click();

  // Se abre la ficha del negocio.
  await expect(page).toHaveURL(/\/leads\/[^/]+$/);
  // El título es el cliente; lo que compra va debajo, como etiqueta.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(contact);
  await expect(page.getByText(SERVICE.name).first()).toBeVisible();
  // La dirección del contacto, para visitarlo o llevarle el pedido, con su enlace al mapa.
  await expect(page.getByText('6767 Pembroke Rd, Pembroke Pines, FL 33023')).toBeVisible();
  await expect(page.getByRole('link', { name: text('address.mapOf', { name: contact }) })).toHaveAttribute('href', /google\.com\/maps/);

  // 2. Ganarlo: la etapa "Ganado" abre el cierre en línea.
  await page
    .getByRole('navigation', { name: text('detail.stageNav') })
    .getByRole('button', { name: text('stage.won') })
    .click();
  await page.getByRole('button', { name: text('close.markWon') }).click();
  // `exact`: mientras se cierra el panel, «Marcar ganado» también contiene «Ganado».
  await expect(page.getByRole('button', { name: text('stage.won'), exact: true })).toHaveAttribute(
    'aria-current',
    'step',
  );

  // 3. Facturar: abrir la vista previa y emitir.
  await page.getByRole('button', { name: text('invoice.issue') }).click();
  const form = page.getByRole('form', { name: text('invoice.issue') });
  // Bronce (+3 %) sobre 1000 = 1030; impuesto 7 % = 72,10; total 1102,10.
  await expect(form.getByRole('row', { name: new RegExp(text('invoice.total')) })).toContainText(
    /1[,.]?102[.,]10/,
  );
  await form.getByRole('button', { name: text('invoice.issueNow') }).click();

  // La factura impresa: número, cliente y total.
  await expect(page).toHaveURL(/\/invoices\/[^/]+$/);
  await expect(page.getByText(contact).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText(/1[,.]?102[.,]10/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: text('invoice.print') })).toBeVisible();
});
