import { describe, expect, it } from 'vitest';
import {
  ACCESS_LIMIT,
  ACCESS_WINDOW_MS,
  REPEAT_QUIET_MS,
  accessEmail,
  accessWindow,
  requestPage,
  salesPayload,
  shouldNotify,
  validateAccessRequest,
} from './access-core';

const ok = { name: ' Ana  Pérez ', company: 'Tienda Alba', email: 'Ana@Alba.com ', elapsedMs: 9000 };

describe('validateAccessRequest', () => {
  it('limpia y acepta lo mínimo', () => {
    expect(validateAccessRequest(ok)).toEqual({
      ok: true,
      data: { name: 'Ana Pérez', company: 'Tienda Alba', email: 'ana@alba.com', phone: '', message: '', lang: 'es', from: 'login' },
    });
  });
  it('pide el nombre y un email o un teléfono; la empresa es opcional', () => {
    expect(validateAccessRequest({ ...ok, name: ' ' })).toEqual({ ok: false, error: 'name' });
    expect(validateAccessRequest({ ...ok, company: '' })).toMatchObject({ ok: true, data: { company: '' } });
    expect(validateAccessRequest({ ...ok, company: 7 })).toEqual({ ok: false, error: 'company' });
    expect(validateAccessRequest({ ...ok, email: 'ana' })).toEqual({ ok: false, error: 'email' });
    expect(validateAccessRequest({ ...ok, email: '' })).toEqual({ ok: false, error: 'contact' });
    expect(validateAccessRequest({ ...ok, email: '', phone: '305 558 9114', from: 'landing' })).toMatchObject({
      ok: true,
      data: { email: '', phone: '+13055589114', from: 'landing' },
    });
    expect(validateAccessRequest({ ...ok, phone: 'llámame' })).toEqual({ ok: false, error: 'phone' });
    expect(validateAccessRequest({ ...ok, message: 'x'.repeat(1001) })).toEqual({ ok: false, error: 'message' });
    expect(validateAccessRequest([])).toEqual({ ok: false, error: 'body' });
    expect(validateAccessRequest({ ...ok, name: 5 })).toEqual({ ok: false, error: 'name' });
  });
  it('trata como spam la trampa, el envío instantáneo y los enlaces', () => {
    expect(validateAccessRequest({ ...ok, website: 'http://x.co' })).toEqual({ ok: true, spam: true });
    expect(validateAccessRequest({ ...ok, elapsedMs: 800 })).toEqual({ ok: true, spam: true });
    expect(validateAccessRequest({ ...ok, elapsedMs: undefined })).toEqual({ ok: true, spam: true });
    expect(validateAccessRequest({ ...ok, company: 'www.seo-barato.com' })).toEqual({ ok: true, spam: true });
    expect(validateAccessRequest({ ...ok, message: 'http://a http://b https://c' })).toEqual({ ok: true, spam: true });
    // Dos veces seguidas: la expresión no guarda estado entre llamadas.
    expect(validateAccessRequest({ ...ok, name: 'http://a' })).toEqual({ ok: true, spam: true });
    expect(validateAccessRequest({ ...ok, name: 'http://a' })).toEqual({ ok: true, spam: true });
  });
  it('guarda teléfono, mensaje con saltos e idioma', () => {
    const r = validateAccessRequest({ ...ok, phone: '(305) 555-0101', message: 'Somos 3\r\n\r\n\r\nvendedores', lang: 'en' });
    expect(r).toMatchObject({ ok: true, data: { phone: '+13055550101', message: 'Somos 3\n\nvendedores', lang: 'en' } });
  });
});

describe('accessWindow', () => {
  it(`acepta ${ACCESS_LIMIT} por hora`, () => {
    expect(accessWindow(1000, null, 0)).toEqual({ allowed: true, windowStart: 1000, windowCount: 1 });
    expect(accessWindow(2000, 1000, ACCESS_LIMIT - 1).allowed).toBe(true);
    expect(accessWindow(2000, 1000, ACCESS_LIMIT).allowed).toBe(false);
    expect(accessWindow(1000 + ACCESS_WINDOW_MS, 1000, ACCESS_LIMIT)).toEqual({ allowed: true, windowStart: 1000 + ACCESS_WINDOW_MS, windowCount: 1 });
  });
});

describe('shouldNotify', () => {
  it('avisa de lo nuevo y no repite el mismo día', () => {
    const now = 10 * REPEAT_QUIET_MS;
    expect(shouldNotify(null, now)).toBe(true);
    expect(shouldNotify({ status: 'new', lastAt: now - 1000 }, now)).toBe(false);
    expect(shouldNotify({ status: 'new', lastAt: now - REPEAT_QUIET_MS }, now)).toBe(true);
    expect(shouldNotify({ status: 'done', lastAt: now - 1000 }, now)).toBe(true);
  });
});

describe('accessEmail', () => {
  it('escapa el HTML y responde a quien pidió', () => {
    const r = validateAccessRequest({ ...ok, name: 'Ana <b>', message: 'Hola\nequipo', phone: '305 555 0101' });
    if (!r.ok || 'spam' in r) throw new Error('inválido');
    const m = accessEmail(r.data, 2, 'https://crm.app/platform/inbox');
    expect(m.subject).toBe('Solicitud de contacto: Ana <b> · Tienda Alba');
    expect(m.html).toContain('Ana &lt;b&gt;');
    expect(m.html).not.toContain('<b>');
    expect(m.html).toContain('Hola<br>equipo');
    expect(m.text).toContain('(2 veces)');
    expect(m.text).toContain('Ver solicitudes: https://crm.app/platform/inbox');
    expect(m.replyTo).toBe('ana@alba.com');
  });
});

describe('accessEmail sin email', () => {
  it('no ofrece responder y dice de dónde vino', () => {
    const r = validateAccessRequest({ name: 'Luis', email: '', phone: '3055589114', from: 'landing', elapsedMs: 9000 });
    if (!r.ok || 'spam' in r) throw new Error('inválido');
    const m = accessEmail(r.data, 1, 'https://crm.app/platform/inbox');
    expect(m.subject).toBe('Solicitud de contacto: Luis');
    expect(m.replyTo).toBeNull();
    expect(m.text).toContain('desde la landing');
    expect(m.text).toContain('(305) 558-9114');
  });
});

describe('salesPayload', () => {
  it('lleva origen, idioma y si ya usa la app', () => {
    const r = validateAccessRequest({ ...ok, from: 'landing', lang: 'en', message: 'Hola' });
    if (!r.ok || 'spam' in r) throw new Error('inválido');
    expect(salesPayload(r.data, 'req-x-1', requestPage('landing', 'https://app.crmlead.app/'), ['Danaidy'])).toEqual({
      submissionId: 'req-x-1',
      name: 'Ana Pérez',
      email: 'ana@alba.com',
      phone: '',
      company: 'Tienda Alba',
      message: 'Hola',
      page: 'https://crmlead.app/',
      fields: { Origen: 'Landing', Idioma: 'Inglés', 'Ya usa CRM Lead': 'Danaidy' },
    });
    expect(requestPage('login', 'https://app.crmlead.app/')).toBe('https://app.crmlead.app/login');
  });
});
