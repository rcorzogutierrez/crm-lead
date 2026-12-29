import { describe, expect, it } from 'vitest';
import {
  PhoneSet,
  addPhone,
  companyPhoneCleanup,
  companyPhoneFix,
  allPhones,
  editPhone,
  hasPhone,
  makePrimary,
  mapPhoneFields,
  phoneEntries,
  removePhone,
  replacePrimary,
} from './contact-phones';
import { queueMatch, planImport } from './contact-import';

const base: PhoneSet = {
  phone: '+13055550101',
  otherPhones: ['+13055550102'],
  phoneLabels: { '+13055550101': 'Dueño', '+13055550102': 'Oficina' },
};

describe('phoneEntries', () => {
  it('el principal primero, con su etiqueta', () => {
    expect(phoneEntries(base)).toEqual([
      { number: '+13055550101', label: 'Dueño', primary: true },
      { number: '+13055550102', label: 'Oficina', primary: false },
    ]);
  });

  it('un contacto de antes (solo `phone`) tiene un número sin etiqueta; sin teléfono, ninguno', () => {
    expect(phoneEntries({ phone: '+13055550101', otherPhones: [], phoneLabels: {} })).toEqual([{ number: '+13055550101', label: '', primary: true }]);
    expect(phoneEntries({ phone: '', otherPhones: [], phoneLabels: {} })).toEqual([]);
  });
});

describe('addPhone', () => {
  it('normaliza el número y lo añade al final con su etiqueta', () => {
    expect(addPhone(base, '(305) 555-0103', ' Encargado ')).toEqual({
      phone: '+13055550101',
      otherPhones: ['+13055550102', '+13055550103'],
      phoneLabels: { '+13055550101': 'Dueño', '+13055550102': 'Oficina', '+13055550103': 'Encargado' },
    });
  });

  it('sin teléfono, el primero pasa a ser el principal', () => {
    expect(addPhone({ phone: '', otherPhones: [], phoneLabels: {} }, '3055550101', '')).toEqual({ phone: '+13055550101', otherPhones: [], phoneLabels: {} });
  });

  it('rechaza vacío, repetido (escrito de otra forma) y pasar de seis', () => {
    expect(addPhone(base, '  ', '')).toBe('empty');
    expect(addPhone(base, '1 305 555 0102', '')).toBe('duplicate');
    let set: PhoneSet = base;
    for (const n of ['3055550103', '3055550104', '3055550105', '3055550106']) set = addPhone(set, n, '') as PhoneSet;
    expect(allPhones(set)).toHaveLength(6);
    expect(addPhone(set, '3055550107', '')).toBe('full');
  });
});

describe('editPhone / removePhone / makePrimary', () => {
  it('editar cambia número y etiqueta en su sitio; no deja repetir otro', () => {
    expect(editPhone(base, 1, '305 555 0109', 'Móvil')).toEqual({
      phone: '+13055550101',
      otherPhones: ['+13055550109'],
      phoneLabels: { '+13055550101': 'Dueño', '+13055550109': 'Móvil' },
    });
    expect(editPhone(base, 1, '3055550101', '')).toBe('duplicate');
    // El mismo número con otra etiqueta no es repetido.
    expect(editPhone(base, 0, '3055550101', '')).toEqual({ phone: '+13055550101', otherPhones: ['+13055550102'], phoneLabels: { '+13055550102': 'Oficina' } });
  });

  it('quitar el principal sube el siguiente', () => {
    expect(removePhone(base, 0)).toEqual({ phone: '+13055550102', otherPhones: [], phoneLabels: { '+13055550102': 'Oficina' } });
    expect(removePhone(removePhone(base, 0), 0)).toEqual({ phone: '', otherPhones: [], phoneLabels: {} });
  });

  it('hacer principal pone el elegido primero y el anterior segundo', () => {
    const three = addPhone(base, '3055550103', '') as PhoneSet;
    expect(makePrimary(three, 2)).toMatchObject({ phone: '+13055550103', otherPhones: ['+13055550101', '+13055550102'] });
  });
});

describe('replacePrimary (formulario del contacto)', () => {
  it('el número nuevo hereda la etiqueta y los demás se quedan', () => {
    expect(replacePrimary(base, '3055550199')).toEqual({
      phone: '+13055550199',
      otherPhones: ['+13055550102'],
      phoneLabels: { '+13055550199': 'Dueño', '+13055550102': 'Oficina' },
    });
  });

  it('si el nuevo ya estaba entre los demás, no queda repetido', () => {
    expect(replacePrimary(base, '3055550102')).toEqual({ phone: '+13055550102', otherPhones: [], phoneLabels: { '+13055550102': 'Oficina' } });
  });

  it('borrarlo en el formulario sube el siguiente', () => {
    expect(replacePrimary(base, '')).toMatchObject({ phone: '+13055550102', otherPhones: [] });
  });
});

describe('buscar y repetidos con todos los números', () => {
  it('hasPhone mira el principal y los demás', () => {
    expect(hasPhone(base, '(305) 555-0102')).toBe(true);
    expect(hasPhone(base, '3055550199')).toBe(false);
    expect(hasPhone(base, '')).toBe(false);
  });

  it('la búsqueda de la cola encuentra por otro número', () => {
    const c = { name: 'Ana', company: 'Súper Sol', address: '', email: '', ...base };
    expect(queueMatch(c, '0102')).toBe(true);
  });

  it('cargar un listado no repite a quien ya tiene ese número entre los demás', () => {
    const existing = [{ id: 'c1', name: 'Súper Sol', company: '', email: '', address: '', ...base }];
    const row = { line: 1, business: 'Otro nombre', person: '', email: '', phone: '305-555-0102', address: '', notes: '', custom: {} };
    expect(planImport([row], existing)[0].fate).toBe('duplicate');
  });
});

describe('mapPhoneFields', () => {
  it('ignora lo que no tiene la forma esperada', () => {
    expect(mapPhoneFields({})).toEqual({ otherPhones: [], phoneLabels: {} });
    expect(mapPhoneFields({ otherPhones: ['+1305', 3, ''], phoneLabels: { a: 'x', b: 2 } })).toEqual({ otherPhones: ['+1305'], phoneLabels: { a: 'x' } });
  });
});

describe('companyPhoneFix (un teléfono en la empresa)', () => {
  it('sin teléfono, lo pasa al teléfono', () => {
    expect(companyPhoneFix('+17863202915', [])).toBe('move');
    expect(companyPhoneFix('(786) 320-2915', ['', ' '])).toBe('move');
  });
  it('si ya es uno de sus números, sobra', () => {
    expect(companyPhoneFix('+17863202915', ['(786) 320-2915'])).toBe('clear');
    expect(companyPhoneFix('786 320 2915', ['+13055550101', '+17863202915'])).toBe('clear');
  });
  it('otro número distinto o una empresa de verdad: nada automático', () => {
    expect(companyPhoneFix('786 320 2915', ['+13055550101'])).toBeNull();
    expect(companyPhoneFix('Ktrachos Mini Market', [])).toBeNull();
    expect(companyPhoneFix('', [])).toBeNull();
  });
});

describe('companyPhoneCleanup (contactos guardados con un teléfono en la empresa)', () => {
  const base = { company: '+17863202915', phone: '', otherPhones: [] as string[], phoneLabels: {} };
  it('sin teléfono, pasa a principal', () => {
    expect(companyPhoneCleanup(base)).toEqual({ company: '', phone: '+17863202915', otherPhones: [], phoneLabels: {} });
  });
  it('si ya era suyo, solo vacía la empresa', () => {
    expect(companyPhoneCleanup({ ...base, phone: '+17863202915' })).toEqual({ company: '' });
    expect(companyPhoneCleanup({ ...base, phone: '+13055550101', peoplePhones: ['+17863202915'] })).toEqual({ company: '' });
  });
  it('otro número: se añade a los demás', () => {
    expect(companyPhoneCleanup({ ...base, phone: '+13055550101' })).toMatchObject({ company: '', phone: '+13055550101', otherPhones: ['+17863202915'] });
  });
  it('una empresa de verdad no se toca', () => {
    expect(companyPhoneCleanup({ ...base, company: '7-Eleven' })).toBeNull();
  });
});
