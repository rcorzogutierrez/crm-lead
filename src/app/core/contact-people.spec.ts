import { describe, expect, it } from 'vitest';
import { PeopleSet, addPerson, editPerson, looksLikeName, makePrimaryPerson, mapPeople, peopleText, personFields, personFor, personFromPhone, personOptions, removePerson } from './contact-people';
import { allPhones, hasPhone } from './contact-phones';

const joaquin: PeopleSet = {
  name: 'Joaquin',
  role: 'Encargado',
  email: 'joaquin@ngs.com',
  phone: '+13056914981',
  otherPhones: ['+17865995342', '+13055550100'],
  phoneLabels: { '+17865995342': 'Julio', '+13055550100': 'Oficina' },
  people: [],
};

describe('addPerson', () => {
  it('añade con el teléfono normalizado y copia los teléfonos en peoplePhones', () => {
    expect(addPerson(joaquin, { name: ' Ana ', role: 'Compras', phone: '(305) 555-1234', email: 'ANA@ngs.com ' }, 'a1')).toEqual({
      people: [{ id: 'a1', name: 'Ana', role: 'Compras', phone: '+13055551234', email: 'ana@ngs.com' }],
      peoplePhones: ['+13055551234'],
    });
  });

  it('sin teléfono también vale, pero el nombre es obligatorio', () => {
    expect(addPerson(joaquin, { name: 'Ana', role: '', phone: '', email: '' }, 'a1')).toMatchObject({ peoplePhones: [] });
    expect(addPerson(joaquin, { name: '  ', role: '', phone: '305 555 1234', email: '' }, 'a1')).toBe('name');
  });

  it('un número que ya es del contacto o de otra persona es repetido', () => {
    expect(addPerson(joaquin, { name: 'Otro', role: '', phone: '3056914981', email: '' }, 'x')).toBe('duplicate');
    expect(addPerson(joaquin, { name: 'Otro', role: '', phone: '+1 305 555 0100', email: '' }, 'x')).toBe('duplicate');
    const withAna = { ...joaquin, people: [{ id: 'a1', name: 'Ana', role: '', phone: '+13055551234', email: '' }] };
    expect(addPerson(withAna, { name: 'Otro', role: '', phone: '3055551234', email: '' }, 'x')).toBe('duplicate');
  });

  it('como mucho diez', () => {
    const full = { ...joaquin, people: Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, role: '', phone: '', email: '' })) };
    expect(addPerson(full, { name: 'Once', role: '', phone: '', email: '' }, 'x')).toBe('full');
  });
});

describe('editPerson / removePerson', () => {
  const withAna = { ...joaquin, people: [{ id: 'a1', name: 'Ana', role: '', phone: '+13055551234', email: '' }] };

  it('edita sin chocar con su propio número', () => {
    expect(editPerson(withAna, 'a1', { name: 'Ana Pérez', role: 'Dueña', phone: '3055551234', email: '' })).toEqual({
      people: [{ id: 'a1', name: 'Ana Pérez', role: 'Dueña', phone: '+13055551234', email: '' }],
      peoplePhones: ['+13055551234'],
    });
    expect(editPerson(withAna, 'a1', { name: 'Ana', role: '', phone: '3056914981', email: '' })).toBe('duplicate');
  });

  it('quitar recalcula peoplePhones', () => {
    expect(removePerson(withAna, 'a1')).toEqual({ people: [], peoplePhones: [] });
  });
});

describe('makePrimaryPerson', () => {
  const withAna = { ...joaquin, people: [{ id: 'a1', name: 'Ana', role: 'Compras', phone: '+13055551234', email: 'ana@ngs.com' }] };

  it('la elegida pasa a principal y la anterior queda en su sitio con sus datos', () => {
    expect(makePrimaryPerson(withAna, 'a1', 'j1')).toEqual({
      name: 'Ana',
      role: 'Compras',
      email: 'ana@ngs.com',
      phone: '+13055551234',
      otherPhones: ['+17865995342', '+13055550100'],
      phoneLabels: { '+17865995342': 'Julio', '+13055550100': 'Oficina' },
      people: [{ id: 'j1', name: 'Joaquin', role: 'Encargado', phone: '+13056914981', email: 'joaquin@ngs.com' }],
      peoplePhones: ['+13056914981'],
    });
  });

  it('sin teléfono no puede ser la principal', () => {
    const noPhone = { ...joaquin, people: [{ id: 'a1', name: 'Ana', role: '', phone: '', email: '' }] };
    expect(makePrimaryPerson(noPhone, 'a1', 'j1')).toBeNull();
    expect(makePrimaryPerson(joaquin, 'nadie', 'j1')).toBeNull();
  });
});

describe('personFromPhone', () => {
  it('el número con el nombre de Julio en la etiqueta pasa a ser Julio', () => {
    expect(personFromPhone(joaquin, 1, 'u1')).toEqual({
      people: [{ id: 'u1', name: 'Julio', role: '', phone: '+17865995342', email: '' }],
      peoplePhones: ['+17865995342'],
      otherPhones: ['+13055550100'],
      phoneLabels: { '+13055550100': 'Oficina' },
    });
  });

  it('ni el principal ni un número sin etiqueta', () => {
    expect(personFromPhone(joaquin, 0, 'u1')).toBeNull();
    expect(personFromPhone({ ...joaquin, phoneLabels: {} }, 1, 'u1')).toBeNull();
  });
});

describe('looksLikeName', () => {
  it('un tipo de número no es un nombre', () => {
    const kinds = ['Móvil', 'Oficina', 'Casa'];
    expect(looksLikeName('Julio', kinds)).toBe(true);
    expect(looksLikeName('móvil', kinds)).toBe(false);
    expect(looksLikeName(' ', kinds)).toBe(false);
  });
});

describe('teléfonos de las personas en la búsqueda y los repetidos', () => {
  it('allPhones y hasPhone miran también peoplePhones', () => {
    const c = { phone: '+13056914981', otherPhones: [], peoplePhones: ['+13055551234'] };
    expect(allPhones(c)).toEqual(['+13056914981', '+13055551234']);
    expect(hasPhone(c, '305-555-1234')).toBe(true);
  });

  it('peopleText junta nombres, cargos y emails', () => {
    expect(peopleText([{ id: 'a', name: 'Julio', role: 'Dueño', phone: '', email: 'j@x.com' }])).toBe('Julio Dueño j@x.com');
  });
});

describe('mapPeople', () => {
  it('descarta lo que no tiene forma de persona', () => {
    expect(mapPeople([{ id: 'a', name: 'Ana', phone: 3 }, { name: 'sin id' }, null, 'x'])).toEqual([{ id: 'a', name: 'Ana', role: '', phone: '', email: '' }]);
    expect(mapPeople(undefined)).toEqual([]);
  });
});

describe('con quién es una acción', () => {
  const c = { name: 'Joaquin', phone: '+13056914981', people: [{ id: 'a1', name: 'Ana', role: '', phone: '+13055551234', email: '' }, { id: 'b2', name: 'Beto', role: '', phone: '', email: '' }] };

  it('personOptions: la principal primero, con id vacío', () => {
    expect(personOptions(c).map((p) => [p.id, p.name])).toEqual([['', 'Joaquin'], ['a1', 'Ana'], ['b2', 'Beto']]);
  });

  it('personFor: la persona y su número; sin número, el principal; si ya no está, la principal', () => {
    expect(personFor(c, 'a1')).toEqual({ id: 'a1', name: 'Ana', phone: '+13055551234' });
    expect(personFor(c, 'b2')).toEqual({ id: 'b2', name: 'Beto', phone: '+13056914981' });
    expect(personFor(c, 'gone')).toEqual({ id: '', name: 'Joaquin', phone: '+13056914981' });
    expect(personFor(c, undefined)?.id).toBe('');
    expect(personFor(null, 'a1')).toBeNull();
  });

  it('personFields: nada para la principal', () => {
    expect(personFields({ id: '', name: 'Joaquin' })).toEqual({});
    expect(personFields(null)).toEqual({});
    expect(personFields({ id: 'a1', name: 'Ana' })).toEqual({ personId: 'a1', personName: 'Ana' });
  });
});
