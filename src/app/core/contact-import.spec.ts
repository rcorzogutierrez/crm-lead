import { emptyField } from './custom-fields';
import { describe, expect, it } from 'vitest';
import {
  buildRows,
  customFromRow,
  contactMissing,
  guessFields,
  looksLikeHeader,
  missingKey,
  parseDelimited,
  planImport,
  nameCore,
  phonePatch,
  queueMatch,
  who,
} from './contact-import';

describe('parseDelimited', () => {
  it('lee filas pegadas de Excel (tabuladores)', () => {
    expect(parseDelimited('Nombre\tDirección\nPanadería Sol\t120 Main St\n\n')).toEqual([
      ['Nombre', 'Dirección'],
      ['Panadería Sol', '120 Main St'],
    ]);
  });

  it('lee CSV con comillas, comas dentro y saltos de línea', () => {
    const csv = '\uFEFFname,address\r\n"Sol, Inc.","120 Main St\nMiami"\r\n"Dice ""hola""",x';
    expect(parseDelimited(csv)).toEqual([
      ['name', 'address'],
      ['Sol, Inc.', '120 Main St Miami'],
      ['Dice "hola"', 'x'],
    ]);
  });

  it('elige punto y coma si es el separador (Excel en español)', () => {
    expect(parseDelimited('Nombre;Dirección\nSol;Calle 1, Miami')).toEqual([
      ['Nombre', 'Dirección'],
      ['Sol', 'Calle 1, Miami'],
    ]);
  });

  it('iguala el número de columnas', () => {
    expect(parseDelimited('a,b,c\nx')).toEqual([
      ['a', 'b', 'c'],
      ['x', '', ''],
    ]);
  });
});

describe('guessFields / looksLikeHeader', () => {
  it('reconoce encabezados en español e inglés', () => {
    expect(guessFields(['Nombre del negocio', 'Dirección', 'Ciudad', 'ZIP', 'Teléfono', 'Persona de contacto', 'Otra'])).toEqual([
      'business',
      'address',
      'address',
      'address',
      'phone',
      'person',
      'skip',
    ]);
    expect(guessFields(['Business Name', 'Street Address', 'Phone', 'Email'])).toEqual(['business', 'address', 'phone', 'email']);
  });

  it('distingue encabezado de una fila de datos', () => {
    expect(looksLikeHeader(['Nombre', 'Dirección'])).toBe(true);
    expect(looksLikeHeader(['Panadería Sol', '120 Main St'])).toBe(false);
    expect(looksLikeHeader(['Nombre', '305 555 0101'])).toBe(false);
  });
});

describe('buildRows / planImport', () => {
  const table = [
    ['Nombre', 'Dirección', 'Ciudad', 'Teléfono', 'Contacto'],
    ['Panadería Sol', '120 Main St', 'Miami', '', ''],
    ['Taller Luna', '5 Ocean Dr', 'Miami', '305 555 0101', 'Marta'],
    ['', 'Sin nombre', '', '', ''],
    ['Panadería Sol', '120 Main St', 'Miami', '', ''],
    ['Café Mar', '9 Bay Rd', 'Tampa', '305-555-0199', ''],
  ];
  const fields = guessFields(table[0]);
  const rows = buildRows(table, fields, true);

  it('junta la dirección de varias columnas', () => {
    expect(rows[0]).toMatchObject({ line: 1, business: 'Panadería Sol', address: '120 Main St, Miami', phone: '', person: '' });
    expect(rows[1]).toMatchObject({ business: 'Taller Luna', person: 'Marta', phone: '305 555 0101' });
  });

  it('un teléfono en la columna del negocio pasa al teléfono (o a las notas si ya hay otro)', () => {
    const f = guessFields(['Negocio', 'Contacto', 'Teléfono']);
    const [a, b] = buildRows([['Negocio', 'Contacto', 'Teléfono'], ['+17863202915', 'Ktrachos Mini Market', ''], ['786-320-2915', 'Luis', '305 555 0101']], f, true);
    expect(a).toMatchObject({ business: 'Ktrachos Mini Market', person: '', phone: '+17863202915' });
    expect(b).toMatchObject({ business: 'Luis', person: '', phone: '305 555 0101' });
    expect(b.notes).toContain('786-320-2915');
  });

  it('decide qué entra listo, qué falta, qué se repite y qué no tiene nombre', () => {
    const existing = [{ id: 'c1', name: 'Juan', company: 'Café Mar', email: '', phone: '+1 305 555 0199', address: '' }];
    const plan = planImport(rows, existing);
    expect(plan.map((p) => p.fate)).toEqual(['toComplete', 'ready', 'empty', 'duplicate', 'duplicate']);
    expect(plan[4].match?.id).toBe('c1');
  });

  it('a un contacto que ya existe sin dirección le añade la del listado, una vez y sin pisar ninguna', () => {
    const existing = [
      { id: 'c1', name: 'Bravo Supermarket', company: '', email: '', phone: '', address: '' },
      { id: 'c2', name: 'Key Food', company: '', email: '', phone: '', address: '1 Old Rd' },
    ];
    const plan = planImport(
      buildRows(
        [['Bravo Supermarket', '6767 Pembroke Rd'], ['bravo  supermarket', '6767 Pembroke Rd'], ['Key Food', ''], ['Nuevo Market', '9 New St'], ['Nuevo Market', '9 New St']],
        ['business', 'address'],
        false,
      ),
      existing,
    );
    expect(plan.map((p) => p.fate)).toEqual(['duplicate', 'duplicate', 'duplicate', 'toComplete', 'duplicate']);
    expect(plan.map((p) => p.fillAddress ?? '')).toEqual(['6767 Pembroke Rd', '', '', '', '']);
  });

  it('con teléfono ya está listo para llamar aunque falte la persona', () => {
    const plan = planImport(buildRows([['Joe Market', '305 555 0111'], ['Happy Wine', '']], ['business', 'phone'], false), []);
    expect(plan.map((p) => p.fate)).toEqual(['ready', 'toComplete']);
  });

  it('el mismo nombre en otra dirección no es un repetido', () => {
    const plan = planImport(buildRows([['Subway', '1 A St'], ['Subway', '2 B St']], ['business', 'address'], false), []);
    expect(plan.map((p) => p.fate)).toEqual(['toComplete', 'toComplete']);
  });

  it('a un contacto que ya existe le pone el teléfono si no tenía, o pregunta si tenía otro', () => {
    const existing = [
      { id: 'c1', name: '100 Fuegos Minimarket', company: '', email: '', phone: '', address: '2116 Palm Ave, Hialeah, FL 33010', toComplete: true },
      { id: 'c2', name: 'El Ahorro', company: '', email: '', phone: '+13055550100', address: '1880 Palm Ave' },
      { id: 'c3', name: 'Lleno', company: '', email: '', phone: '+13055550001', otherPhones: ['+13055550002', '+13055550003', '+13055550004', '+13055550005', '+13055550006'], address: '' },
    ];
    const plan = planImport(
      buildRows(
        [
          ['100 Fuegos Minimarket', '2116 Palm Ave, Hialeah, FL 33010', '(305) 805-5899'],
          ['El Ahorro', '1880 Palm Ave', '305 555 0100'],
          ['El Ahorro', '1880 Palm Ave', '305 555 0199'],
          ['Lleno', '', '305 555 0777'],
        ],
        ['business', 'address', 'phone'],
        false,
      ),
      existing,
    );
    expect(plan.map((p) => p.fate)).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate']);
    expect(plan[0].phone).toEqual({ kind: 'fill', incoming: '+13058055899', current: '', canAdd: true });
    expect(plan[1].phone).toBeUndefined();
    expect(plan[2].phone).toEqual({ kind: 'conflict', incoming: '+13055550199', current: '+13055550100', canAdd: true });
    expect(plan[3].phone?.canAdd).toBe(false);
  });

  it('avisa de los posibles repetidos y respeta lo que se decide', () => {
    const existing = [
      { id: 'g', name: 'Gaby Grocery Discount', company: '', email: '', phone: '', address: '1 W 1st St, Hialeah' },
      { id: 'p', name: 'Presidente Supermarket', company: '', email: '', phone: '', address: '5 W 49th St, Hialeah' },
      { id: 'a', name: 'Amy Supermarket', company: '', email: '', phone: '', address: '908 E 25th St, Hialeah' },
      { id: 'x', name: 'Bodega Vieja', company: '', email: '', phone: '', address: '300 Palm Ave, Hialeah' },
    ];
    const rows = buildRows(
      [
        ['Gaby Grocery Discount (E 17th St)', '70 E 17th St, Hialeah', '305 555 0101'],
        ['Presidente Supermarket #14', '5 W 49th St, Hialeah', ''],
        ['Amy Supermarket', '976 E 25th St, Hialeah', ''],
        ['Bodega Nueva', '300 Palm Ave, Hialeah, FL 33010', ''],
        ['Otro Market', '9 Main St', ''],
      ],
      ['business', 'address', 'phone'],
      false,
    );
    const plan = planImport(rows, existing);
    expect(plan.map((p) => p.fate)).toEqual(['suspect', 'suspect', 'suspect', 'suspect', 'toComplete']);
    expect(plan.map((p) => p.suspect)).toEqual(['similarName', 'similarName', 'sameName', 'sameAddress', undefined]);
    expect(plan.map((p) => p.match?.id ?? '')).toEqual(['g', 'p', 'a', 'x', '']);

    const decided = planImport(rows, existing, new Map([[1, 'same'], [3, 'other']]));
    expect(decided.map((p) => p.fate)).toEqual(['duplicate', 'suspect', 'toComplete', 'suspect', 'toComplete']);
    expect(decided[0].phone).toEqual({ kind: 'fill', incoming: '+13055550101', current: '', canAdd: true });
  });

  it('nameCore quita la sucursal y lo de entre paréntesis', () => {
    expect(nameCore('Gaby Grocery Discount (E 17th St)')).toBe(nameCore('Gaby Grocery Discount'));
    expect(nameCore('Presidente Supermarket #14')).toBe('presidentesupermarket');
    expect(nameCore('Sedano’s Store 12')).toBe(nameCore('Sedanos'));
  });

  it('sin columna de negocio, el nombre es la persona', () => {
    const [r] = buildRows([['Ana Pérez', '305 555 0101']], ['person', 'phone'], false);
    expect(r).toMatchObject({ business: 'Ana Pérez', person: '' });
  });
});

describe('contactMissing', () => {
  it('dice qué falta a un contacto por completar', () => {
    expect(missingKey(contactMissing({ toComplete: true, phone: '', company: '' }))).toBe('complete.missingPhone');
    expect(missingKey(contactMissing({ toComplete: true, phone: '', company: 'Sol' }))).toBe('complete.missingPhone');
    expect(missingKey(contactMissing({ toComplete: true, phone: '555 0101', company: '' }))).toBeNull();
    expect(missingKey(contactMissing({ toComplete: false, phone: '', company: '' }))).toBeNull();
  });
});

describe('campos propios en la carga', () => {
  const defs = [
    { ...emptyField('contact', 'nac'), label: 'Fecha de nacimiento', type: 'date' as const },
    { ...emptyField('contact', 'idi'), label: 'Idioma preferido', type: 'select' as const, options: ['Español', 'Inglés'] },
    { ...emptyField('contact', 'vip'), label: 'VIP', type: 'bool' as const },
  ];

  it('reconoce la columna por el nombre del campo, sin acentos ni mayúsculas', () => {
    expect(guessFields(['Nombre', 'Teléfono', 'FECHA DE NACIMIENTO', 'idioma preferido'], defs)).toEqual([
      'business',
      'phone',
      'custom:nac',
      'custom:idi',
    ]);
  });

  it('pasa lo leído a valores y cuenta lo que no entiende', () => {
    const [row] = buildRows([['Ana', '6/9/1981', 'español', 'Sí']], ['business', 'custom:nac', 'custom:idi', 'custom:vip'], false);
    expect(customFromRow(row, defs)).toEqual({ values: { nac: '1981-06-09', idi: 'Español', vip: true }, skipped: 0 });
    const [bad] = buildRows([['Luis', 'el martes', 'quizás']], ['business', 'custom:nac', 'custom:vip'], false);
    expect(customFromRow(bad, defs)).toEqual({ values: {}, skipped: 2 });
  });
});

describe('buildRows: email', () => {
  it('guarda en minúsculas y sin espacios un email válido', () => {
    const [r] = buildRows([['Ana', ' Ana@Empresa.COM ']], ['business', 'email'], false);
    expect(r.email).toBe('ana@empresa.com');
    expect(r.notes).toBe('');
  });

  it('lo que no es un email va a las notas, junto a las que traía', () => {
    const [r] = buildRows([['Luis', 'no tiene', 'Llamar tarde']], ['business', 'email', 'notes'], false);
    expect(r.email).toBe('');
    expect(r.notes).toContain('Llamar tarde');
    expect(r.notes).toContain('no tiene');
  });
});

describe('who', () => {
  const base = { name: 'Fresh & Save Meat Market', company: '', toComplete: false, toCall: true };
  it('de un listado sin persona: el nombre es la empresa', () => {
    expect(who(base)).toEqual({ person: '', business: 'Fresh & Save Meat Market' });
  });
  it('con la persona apuntada: persona y empresa', () => {
    expect(who({ ...base, name: 'Dileisy', company: 'Fresh & Save Meat Market' })).toEqual({
      person: 'Dileisy',
      business: 'Fresh & Save Meat Market',
    });
  });
  it('un particular fuera de las colas es una persona sin empresa', () => {
    expect(who({ ...base, name: 'María Pérez', toCall: false })).toEqual({ person: 'María Pérez', business: '' });
  });
});

describe('queueMatch', () => {
  const c = { name: 'Bodega La Única', company: '', address: '150 NW 36th St, Miami', email: 'hola@launica.com', phone: '+13055589114' };
  it('vacío o con espacios = todos', () => {
    expect(queueMatch(c, '')).toBe(true);
    expect(queueMatch(c, '   ')).toBe(true);
  });
  it('nombre sin mayúsculas ni acentos, y por partes', () => {
    expect(queueMatch(c, 'la unica')).toBe(true);
    expect(queueMatch(c, 'BODEGA')).toBe(true);
    expect(queueMatch(c, 'capital')).toBe(false);
  });
  it('dirección, email y persona', () => {
    expect(queueMatch(c, '36th')).toBe(true);
    expect(queueMatch(c, 'launica.com')).toBe(true);
    expect(queueMatch({ ...c, company: 'Key Foods', name: 'Ana Pérez' }, 'perez')).toBe(true);
  });
  it('teléfono por dígitos, escrito con formato', () => {
    expect(queueMatch(c, '(305) 558')).toBe(true);
    expect(queueMatch(c, '558-9114')).toBe(true);
    expect(queueMatch({ ...c, phone: '' }, '9114')).toBe(false);
  });
});

describe('phonePatch', () => {
  const c = { phone: '+13055550100', otherPhones: ['+13055550200'], phoneLabels: { '+13055550100': 'Oficina' } };
  it('añade, reemplaza o deja el teléfono', () => {
    expect(phonePatch(c, '+13055550300', 'add')).toEqual({ phone: '+13055550100', otherPhones: ['+13055550200', '+13055550300'], phoneLabels: { '+13055550100': 'Oficina' } });
    expect(phonePatch(c, '+13055550300', 'replace')).toEqual({ phone: '+13055550300', otherPhones: ['+13055550200'], phoneLabels: {} });
    expect(phonePatch(c, '+13055550300', 'keep')).toBeNull();
    expect(phonePatch({ phone: '', otherPhones: [], phoneLabels: {} }, '+13055550300', 'fill')).toEqual({ phone: '+13055550300', otherPhones: [], phoneLabels: {} });
  });
});
