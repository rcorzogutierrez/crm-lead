import { describe, expect, it } from 'vitest';
import {
  addressOf,
  RATE_LIMIT,
  RATE_WINDOW_MS,
  parseToken,
  pickAssignee,
  rateWindow,
  createdNote,
  extraFields,
  humanize,
  followupNote,
  repeatNote,
  secretMatches,
  sha256Hex,
  validatePayload,
} from './intake-core';

const SECRET = 'a'.repeat(20) + 'B1_-'.repeat(4);

describe('parseToken', () => {
  it('lee empresa, clave y secreto', () => {
    expect(parseToken(`Bearer acme.k1.${SECRET}`)).toEqual({ tenantId: 'acme', keyId: 'k1', secret: SECRET });
  });
  it('rechaza cabeceras sin Bearer, con partes de más o secretos cortos', () => {
    expect(parseToken(undefined)).toBeNull();
    expect(parseToken(`acme.k1.${SECRET}`)).toBeNull();
    expect(parseToken(`Bearer acme.k1.x.${SECRET}`)).toBeNull();
    expect(parseToken('Bearer acme.k1.corto')).toBeNull();
    expect(parseToken(`Bearer ac/me.k1.${SECRET}`)).toBeNull();
  });
});

describe('secretMatches', () => {
  it('compara contra el hash SHA-256 guardado', () => {
    const hash = sha256Hex(SECRET);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(secretMatches(SECRET, hash)).toBe(true);
    expect(secretMatches(SECRET + 'x', hash)).toBe(false);
    expect(secretMatches(SECRET, undefined)).toBe(false);
    expect(secretMatches(SECRET, 'abc')).toBe(false);
  });
});

describe('validatePayload', () => {
  const ok = { name: '  Ana Pérez ', email: 'ANA@Ejemplo.com', message: 'Hola\nquiero info' };

  it('limpia espacios, pasa el email a minúsculas y rellena lo que falta', () => {
    const r = validatePayload({ ...ok, extra: 'se ignora' });
    expect(r).toEqual({
      ok: true,
      data: expect.objectContaining({ name: 'Ana Pérez', email: 'ana@ejemplo.com', phone: '', message: 'Hola\nquiero info' }),
    });
    expect(r.ok && 'extra' in r.data).toBe(false);
  });

  it('pide nombre y al menos email o teléfono', () => {
    expect(validatePayload({ name: 'A', email: 'a@b.co' })).toEqual({ ok: false, error: 'name' });
    expect(validatePayload({ name: 'Ana' })).toEqual({ ok: false, error: 'contact' });
    expect(validatePayload({ name: 'Ana', phone: '+1 (305) 555-0101' }).ok).toBe(true);
    // Mismo formato que la app: así se encuentra el contacto por su teléfono.
    const r = validatePayload({ name: 'Ana', phone: '(305) 555-0101' });
    expect(r.ok && r.data.phone).toBe('+13055550101');
  });

  it('un teléfono en la empresa pasa al teléfono (si no vino) y la empresa queda vacía', () => {
    const r = validatePayload({ name: 'Ktrachos', company: '+1 786 320 2915' });
    expect(r.ok && [r.data.company, r.data.phone]).toEqual(['', '+17863202915']);
    const both = validatePayload({ name: 'Ana', company: '786-320-2915', phone: '(305) 555-0101' });
    expect(both.ok && [both.data.company, both.data.phone]).toEqual(['', '+13055550101']);
    const name = validatePayload({ name: 'Ana', company: '7-Eleven', phone: '(305) 555-0101' });
    expect(name.ok && name.data.company).toBe('7-Eleven');
  });

  it('rechaza formatos y tamaños inválidos', () => {
    expect(validatePayload(null)).toEqual({ ok: false, error: 'body' });
    expect(validatePayload([ok])).toEqual({ ok: false, error: 'body' });
    expect(validatePayload({ ...ok, email: 'no-es-email' })).toEqual({ ok: false, error: 'email' });
    expect(validatePayload({ ...ok, phone: '12' })).toEqual({ ok: false, error: 'phone' });
    expect(validatePayload({ ...ok, name: 3 })).toEqual({ ok: false, error: 'name' });
    expect(validatePayload({ ...ok, message: 'x'.repeat(2001) })).toEqual({ ok: false, error: 'message' });
    expect(validatePayload({ ...ok, page: 'javascript:alert(1)' })).toEqual({ ok: false, error: 'page' });
    expect(validatePayload({ ...ok, submissionId: '../x' })).toEqual({ ok: false, error: 'submissionId' });
  });

  it('quita caracteres de control', () => {
    const r = validatePayload({ ...ok, name: 'Ana\u0000 Pérez' });
    expect(r.ok && r.data.name).toBe('Ana  Pérez');
  });
});

describe('rateWindow', () => {
  it('abre ventana nueva y cuenta dentro de ella', () => {
    expect(rateWindow(1000, null, 0)).toEqual({ allowed: true, windowStart: 1000, windowCount: 1 });
    expect(rateWindow(2000, 1000, 1)).toEqual({ allowed: true, windowStart: 1000, windowCount: 2 });
  });
  it('corta al llegar al límite y reabre pasado el minuto', () => {
    expect(rateWindow(2000, 1000, RATE_LIMIT).allowed).toBe(false);
    expect(rateWindow(1000 + RATE_WINDOW_MS, 1000, RATE_LIMIT)).toEqual({
      allowed: true,
      windowStart: 1000 + RATE_WINDOW_MS,
      windowCount: 1,
    });
  });
});

describe('pickAssignee', () => {
  const active = (uid: string) => uid !== 'ines';
  it('prefiere al dueño del contacto, luego al de la clave, luego a un admin', () => {
    expect(pickAssignee('luis', 'pedro', ['ana'], active)).toBe('luis');
    expect(pickAssignee('ines', 'pedro', ['ana'], active)).toBe('pedro');
    expect(pickAssignee(null, null, ['zoe', 'ana'], active)).toBe('ana');
    expect(pickAssignee(null, 'ines', [], active)).toBeNull();
  });
});

describe('repeatNote', () => {
  it('resume interés y mensaje', () => {
    const p = validatePayload({ name: 'Ana', phone: '3055550101', interest: 'Auto', message: 'Llamar tarde' });
    expect(p.ok && repeatNote('Web', p.data)).toBe('Nuevo formulario web (Web): Auto — Llamar tarde');
  });
});

describe('nombres alternativos', () => {
  it('acepta business, service y need si faltan los oficiales', () => {
    const p = validatePayload({ name: 'Ana', email: 'a@b.co', business: 'Bodega Ana', service: 'Fresh produce', need: '10 cajas' });
    expect(p.ok && [p.data.company, p.data.interest, p.data.message]).toEqual(['Bodega Ana', 'Fresh produce', '10 cajas']);
  });
  it('el nombre oficial gana al alternativo', () => {
    const p = validatePayload({ name: 'Ana', email: 'a@b.co', company: 'Oficial', business: 'Otro' });
    expect(p.ok && p.data.company).toBe('Oficial');
  });
  it('un alternativo que no es texto se ignora', () => {
    const p = validatePayload({ name: 'Ana', email: 'a@b.co', business: 5 });
    expect(p.ok && p.data.company).toBe('');
  });
});

describe('notas del negocio nuevo', () => {
  it('historial con interés y mensaje; agenda con el interés', () => {
    const p = validatePayload({ name: 'Ana', phone: '3055550101', interest: 'Fresh produce', message: 'Lunes y jueves' });
    expect(p.ok && createdNote('Elpidio', p.data)).toBe('Formulario web · Elpidio\nLe interesa: Fresh produce\nLunes y jueves');
    expect(p.ok && followupNote('Elpidio', p.data)).toBe('Formulario web · Elpidio · Fresh produce');
  });
  it('sin interés ni mensaje queda solo el sitio', () => {
    const p = validatePayload({ name: 'Ana', phone: '3055550101' });
    expect(p.ok && createdNote('Elpidio', p.data)).toBe('Formulario web · Elpidio');
    expect(p.ok && followupNote('Elpidio', p.data)).toBe('Formulario web · Elpidio');
  });
});

describe('campos propios del formulario', () => {
  it('guarda fields y las claves desconocidas, con etiqueta legible y en orden', () => {
    const p = validatePayload({
      name: 'Ana',
      email: 'a@b.co',
      fields: { 'Días de entrega': 'lunes y jueves', Presupuesto: 500 },
      deliveryZone: 'Miami',
      organic: true,
      products: ['tomate', 'aguacate'],
    });
    expect(p.ok && p.data.fields).toEqual([
      { label: 'Días de entrega', value: 'lunes y jueves' },
      { label: 'Presupuesto', value: '500' },
      { label: 'Delivery zone', value: 'Miami' },
      { label: 'Organic', value: 'Sí' },
      { label: 'Products', value: 'tomate, aguacate' },
    ]);
  });
  it('no guarda antispam, alias usados, utm_ ni vacíos', () => {
    const p = validatePayload({
      name: 'Ana', email: 'a@b.co', business: 'Bodega', website: '', startedAt: 123,
      'cf-turnstile-response': 'x', utm_source: 'g', vacio: '  ', objeto: { a: 1 },
    });
    expect(p.ok && p.data.fields).toEqual([]);
  });
  it('recorta: máximo 20 campos y valores largos con …', () => {
    const src: Record<string, unknown> = {};
    for (let i = 0; i < 30; i++) src[`campo${i}`] = 'x';
    src['campo0'] = 'y'.repeat(2000);
    const f = extraFields(src, new Set());
    expect(f).toHaveLength(20);
    expect(f[0].value).toHaveLength(1000);
    expect(f[0].value.endsWith('…')).toBe(true);
  });
  it('no repite una etiqueta', () => {
    const p = validatePayload({ name: 'Ana', email: 'a@b.co', fields: { Zona: 'Norte' }, zona: 'Sur' });
    expect(p.ok && p.data.fields).toEqual([{ label: 'Zona', value: 'Norte' }]);
  });
  it('humanize', () => {
    expect(humanize('deliveryDays')).toBe('Delivery days');
    expect(humanize('policy_number')).toBe('Policy number');
  });
  it('el historial lleva los campos propios', () => {
    const p = validatePayload({ name: 'Ana', phone: '3055550101', message: 'Hola', fields: { Zona: 'Norte' } });
    expect(p.ok && createdNote('Web', p.data)).toBe('Formulario web · Web\nHola\nZona: Norte');
    expect(p.ok && repeatNote('Web', p.data)).toBe('Nuevo formulario web (Web): Hola\nZona: Norte');
  });
});

describe('addressOf', () => {
  const f = (o: Record<string, string>) => Object.entries(o).map(([label, value]) => ({ label, value }));
  it('toma la dirección del formulario, con ciudad, estado y código postal si vienen aparte', () => {
    expect(addressOf(f({ Address: '6767 Pembroke Rd', City: 'Pembroke Pines', State: 'FL', Zip: '33023' }))).toBe('6767 Pembroke Rd, Pembroke Pines, FL, 33023');
    expect(addressOf(f({ 'Dirección del negocio': '971 SW 8th St, Miami, FL 33130', Ciudad: 'Miami' }))).toBe('971 SW 8th St, Miami, FL 33130');
  });
  it('no confunde el email ni la IP con una dirección, y sin dirección no inventa', () => {
    expect(addressOf(f({ 'Email address': 'a@b.co', 'IP address': '1.2.3.4' }))).toBe('');
    expect(addressOf(f({ City: 'Miami' }))).toBe('');
  });
});
