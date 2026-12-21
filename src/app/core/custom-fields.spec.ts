import {
  FieldDef,
  dueInfo,
  emptyField,
  fieldToDoc,
  fieldsFor,
  formatValue,
  fromInput,
  invalidInput,
  isIsoDate,
  mapFieldDefs,
  mapValues,
  mergeValues,
  missingRequired,
  newFieldId,
  toInput,
} from './custom-fields';

function field(p: Partial<FieldDef>): FieldDef {
  return { ...emptyField('contact', p.id ?? 'fx'), label: 'Campo', ...p };
}

describe('mapFieldDefs', () => {
  it('lee la lista guardada y descarta lo que no es un campo', () => {
    const defs = mapFieldDefs([
      { id: 'a', label: ' Aseguradora ', type: 'select', target: 'sale', options: ['Progressive', '', 3], required: true },
      { id: 'b', label: 'Renovación', type: 'date', target: 'sale', alertDays: 30 },
      { id: 'c', label: 'Sin tipo conocido', type: 'color' },
      { id: 'a', label: 'Repetido' },
      { label: 'Sin clave' },
      { id: 'd', label: '' },
      'basura',
    ]);
    expect(defs.map((d) => d.id)).toEqual(['a', 'b', 'c']);
    expect(defs[0]).toMatchObject({ label: 'Aseguradora', type: 'select', target: 'sale', options: ['Progressive'], required: true });
    expect(defs[1].alertDays).toBe(30);
    expect(defs[2]).toMatchObject({ type: 'text', target: 'contact', alertDays: null });
    expect(mapFieldDefs(undefined)).toEqual([]);
  });

  it('el aviso solo vale en una fecha', () => {
    expect(mapFieldDefs([{ id: 'x', label: 'X', type: 'text', alertDays: 30 }])[0].alertDays).toBeNull();
  });
});

describe('fieldToDoc', () => {
  it('guarda solo lo que aplica al tipo y al destino', () => {
    const doc = fieldToDoc(field({ type: 'text', target: 'contact', options: ['a'], services: ['s1'], alertDays: 5 }));
    expect(doc).toMatchObject({ options: [], services: [], alertDays: null });
    const sale = fieldToDoc(field({ type: 'select', target: 'sale', options: ['A', 'a', ' B ', ''], services: ['s1', 's1'] }));
    expect(sale).toMatchObject({ options: ['A', 'B'], services: ['s1'] });
    expect(fieldToDoc(field({ type: 'date', alertDays: 9999 }))['alertDays']).toBe(365);
  });
});

describe('newFieldId', () => {
  it('no depende del nombre y no se repite fácilmente', () => {
    expect(newFieldId(() => 0)).toBe('faaaaaaaa');
    expect(new Set(Array.from({ length: 50 }, () => newFieldId())).size).toBe(50);
  });
});

describe('fieldsFor', () => {
  const defs = [
    field({ id: 'c', target: 'contact' }),
    field({ id: 'all', target: 'sale' }),
    field({ id: 'auto', target: 'sale', services: ['auto'] }),
    field({ id: 'old', target: 'sale', archived: true }),
  ];
  it('separa contacto y venta, sin los archivados', () => {
    expect(fieldsFor(defs, 'contact').map((f) => f.id)).toEqual(['c']);
    expect(fieldsFor(defs, 'sale').map((f) => f.id)).toEqual(['all', 'auto']);
  });
  it('un campo de ciertos servicios solo aparece en ventas de esos servicios', () => {
    expect(fieldsFor(defs, 'sale', ['vida']).map((f) => f.id)).toEqual(['all']);
    expect(fieldsFor(defs, 'sale', ['vida', 'auto']).map((f) => f.id)).toEqual(['all', 'auto']);
  });
});

describe('de lo escrito al valor', () => {
  it('número y moneda', () => {
    const money = field({ type: 'money' });
    expect(fromInput(money, '$1,250.505')).toBe(1250.51);
    expect(fromInput(field({ type: 'number' }), '2.5')).toBe(2.5);
    expect(fromInput(money, 'mil')).toBeUndefined();
    expect(invalidInput(money, 'mil')).toBe(true);
    expect(invalidInput(money, '')).toBe(false);
  });
  it('sí/no, fecha, lista y texto', () => {
    const yes = field({ type: 'bool' });
    expect(fromInput(yes, 'yes')).toBe(true);
    expect(fromInput(yes, 'no')).toBe(false);
    expect(fromInput(yes, '')).toBeUndefined();
    expect(toInput(yes, false)).toBe('no');
    const date = field({ type: 'date' });
    expect(fromInput(date, '2027-03-14')).toBe('2027-03-14');
    expect(fromInput(date, '2027-02-30')).toBeUndefined();
    expect(invalidInput(date, '2027-02-30')).toBe(true);
    expect(fromInput(field({ type: 'text' }), '  PG-4418  ')).toBe('PG-4418');
    expect(fromInput(field({ type: 'text' }), '   ')).toBeUndefined();
  });
  it('isIsoDate', () => {
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2027-02-29')).toBe(false);
    expect(isIsoDate('14/03/2027')).toBe(false);
  });
});

describe('mapValues y mergeValues', () => {
  it('lee solo valores con forma de valor', () => {
    expect(mapValues({ a: 'x', b: 2, c: false, d: '', e: null, f: { x: 1 }, g: NaN })).toEqual({ a: 'x', b: 2, c: false });
    expect(mapValues('nada')).toEqual({});
  });
  it('cambia los campos editados y conserva los demás', () => {
    const defs = [field({ id: 'a' }), field({ id: 'b' })];
    const prev = { a: 'viejo', b: 'borrar', archivado: 'se queda' };
    expect(mergeValues(prev, defs, { a: 'nuevo', b: undefined })).toEqual({ a: 'nuevo', archivado: 'se queda' });
  });
  it('obligatorios sin valor (un "No" sí es valor)', () => {
    const defs = [field({ id: 'a', required: true }), field({ id: 'b', type: 'bool', required: true }), field({ id: 'c' })];
    expect(missingRequired(defs, { b: false }).map((f) => f.id)).toEqual(['a']);
  });
});

describe('formatValue y dueInfo', () => {
  const now = new Date(2026, 11, 21, 10, 0);
  const renewal = field({ type: 'date', alertDays: 30 });

  it('formatea cada tipo y "—" si no hay valor', () => {
    expect(formatValue(field({ type: 'money' }), 1380)).toMatch(/^\$1[,.]?380/);
    expect(formatValue(field({ type: 'bool' }), true)).toBe('Sí');
    expect(formatValue(field({ type: 'text' }), undefined)).toBe('—');
    expect(formatValue(renewal, '2027-03-14')).toMatch(/14 mar 2027/);
  });

  it('cuánto falta para una fecha con aviso', () => {
    expect(dueInfo(renewal, '2027-03-14', now)).toMatchObject({ days: 83, state: 'later', label: 'en 83 días' });
    expect(dueInfo(renewal, '2026-12-28', now)).toMatchObject({ days: 7, state: 'soon' });
    expect(dueInfo(renewal, '2026-12-21', now)).toMatchObject({ days: 0, state: 'soon', label: 'vence hoy' });
    expect(dueInfo(renewal, '2026-11-02', now)).toMatchObject({ days: -49, state: 'past', label: 'venció hace 49 días' });
    expect(dueInfo(field({ type: 'date' }), '2027-03-14', now)).toBeNull();
  });
});
