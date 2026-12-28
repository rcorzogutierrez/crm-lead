// Varias personas en un mismo contacto (como las personas de una organización en los CRM):
// el contacto es la cuenta (negocio, dirección, responsable, compras) y su persona principal
// sigue en `name`, `role`, `phone` y `email`, que es lo que usan Llamar, WhatsApp y sus negocios.
// Las demás van en `people`, cada una con su nombre, cargo, teléfono y email. `peoplePhones`
// copia sus teléfonos para que la entrada web encuentre el contacto con `array-contains`.
// Puro y probado: el servicio solo guarda lo que devuelve.

import { PhoneSet, allPhones, phoneEntries } from './contact-phones';
import { normalizePhone } from './phone';
import { normEmail, samePhone } from './text';

/** Personas además de la principal: bastan para un negocio con dueño, encargado, compras… */
export const MAX_PEOPLE = 10;
export const MAX_ROLE = 60;

export interface Person {
  id: string;
  name: string;
  /** Cargo o papel (Dueño, Encargado, Compras…), texto libre. */
  role: string;
  /** En E.164, como todos los teléfonos. */
  phone: string;
  email: string;
}

export type PersonDraft = Pick<Person, 'name' | 'role' | 'phone' | 'email'>;

/** Lo que un contacto necesita para trabajar con sus personas. */
export interface PeopleSet extends PhoneSet {
  name: string;
  role: string;
  email: string;
  people: Person[];
}

/** Lo que se guarda al cambiar las personas (siempre con `peoplePhones` recalculado). */
export interface PeoplePatch {
  people: Person[];
  peoplePhones: string[];
}

/** Al cambiar la principal cambia también la persona del contacto y sus teléfonos. */
export interface PrimaryPatch extends PeoplePatch, PhoneSet {
  name: string;
  role: string;
  email: string;
}

export type PersonError = 'name' | 'duplicate' | 'full';

export function peoplePhonesOf(people: Person[]): string[] {
  return people.map((p) => p.phone).filter(Boolean);
}

function patch(people: Person[]): PeoplePatch {
  return { people, peoplePhones: peoplePhonesOf(people) };
}

function clean(d: PersonDraft): PersonDraft {
  return {
    name: d.name.trim().slice(0, 200),
    role: d.role.trim().slice(0, MAX_ROLE),
    phone: normalizePhone(d.phone),
    email: normEmail(d.email),
  };
}

/** ¿Ese teléfono ya es de alguien en el contacto (sin contar a la persona `except`)? */
function phoneTaken(c: PeopleSet, phone: string, except?: string): boolean {
  if (!phone) return false;
  const own = allPhones(c).filter((p) => p !== c.people.find((x) => x.id === except)?.phone);
  return [...own, ...c.people.filter((p) => p.id !== except).map((p) => p.phone)].some((p) => p === phone || samePhone(p, phone));
}

/** Añade una persona al final. `id` lo pone quien llama (así esto sigue siendo puro). */
export function addPerson(c: PeopleSet, draft: PersonDraft, id: string): PeoplePatch | PersonError {
  const d = clean(draft);
  if (!d.name) return 'name';
  if (c.people.length >= MAX_PEOPLE) return 'full';
  if (phoneTaken(c, d.phone)) return 'duplicate';
  return patch([...c.people, { id, ...d }]);
}

export function editPerson(c: PeopleSet, id: string, draft: PersonDraft): PeoplePatch | PersonError {
  const d = clean(draft);
  if (!d.name) return 'name';
  if (phoneTaken(c, d.phone, id)) return 'duplicate';
  return patch(c.people.map((p) => (p.id === id ? { id, ...d } : p)));
}

export function removePerson(c: PeopleSet, id: string): PeoplePatch {
  return patch(c.people.filter((p) => p.id !== id));
}

/**
 * La persona pasa a ser la principal (la de Llamar, WhatsApp y sus negocios) y la anterior
 * principal queda en la lista, con su teléfono principal, su cargo y su email, en el sitio que
 * deja la elegida. Los demás números del contacto (Oficina…) se quedan donde estaban. Solo con
 * teléfono: un contacto sin número principal no se puede llamar.
 */
export function makePrimaryPerson(c: PeopleSet, id: string, newId: string): PrimaryPatch | null {
  const chosen = c.people.find((p) => p.id === id);
  if (!chosen?.phone) return null;
  const previous: Person = { id: newId, name: c.name, role: c.role, phone: c.phone, email: c.email };
  const people = c.people.map((p) => (p.id === id ? previous : p));
  const phoneLabels = { ...c.phoneLabels };
  delete phoneLabels[c.phone];
  return {
    ...patch(people),
    name: chosen.name,
    role: chosen.role,
    email: chosen.email,
    phone: chosen.phone,
    otherPhones: c.otherPhones.filter((p) => p !== chosen.phone),
    phoneLabels,
  };
}

/**
 * Un número que se guardó como otro teléfono del contacto con el nombre de alguien en la
 * etiqueta (antes de que hubiera personas) pasa a ser esa persona, con ese número.
 * `index` es su posición en `phoneEntries` (nunca el principal).
 */
export function personFromPhone(c: PeopleSet, index: number, id: string): (PeoplePatch & Pick<PhoneSet, 'otherPhones' | 'phoneLabels'>) | null {
  const entry = phoneEntries(c)[index];
  if (!entry || entry.primary || !entry.label.trim()) return null;
  if (c.people.length >= MAX_PEOPLE) return null;
  const phoneLabels = { ...c.phoneLabels };
  delete phoneLabels[entry.number];
  return {
    ...patch([...c.people, { id, name: entry.label.trim(), role: '', phone: entry.number, email: '' }]),
    otherPhones: c.otherPhones.filter((p) => p !== entry.number),
    phoneLabels,
  };
}

/** ¿La etiqueta parece el nombre de una persona y no un tipo de número (Móvil, Oficina…)? */
export function looksLikeName(label: string, kinds: readonly string[]): boolean {
  const l = label.trim().toLowerCase();
  return !!l && !kinds.some((k) => k.toLowerCase() === l);
}

/** Lee `people` de Firestore sin fiarse de su forma. */
export function mapPeople(raw: unknown): Person[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
    .map((p) => ({
      id: typeof p['id'] === 'string' ? p['id'] : '',
      name: typeof p['name'] === 'string' ? p['name'] : '',
      role: typeof p['role'] === 'string' ? p['role'] : '',
      phone: typeof p['phone'] === 'string' ? p['phone'] : '',
      email: typeof p['email'] === 'string' ? p['email'] : '',
    }))
    .filter((p) => p.id && p.name)
    .slice(0, MAX_PEOPLE);
}

/** Texto para buscar: nombres, cargos y emails de las personas. */
export function peopleText(people: Person[]): string {
  return people.map((p) => `${p.name} ${p.role} ${p.email}`).join(' ');
}

/** Con quién es una acción: la persona principal (`id` vacío) o una de las demás. */
export interface PersonRef {
  id: string;
  name: string;
  phone: string;
}

/** Las personas a elegir en «Con»: la principal primero. */
export function personOptions(c: Pick<PeopleSet, 'name' | 'phone' | 'people'>): PersonRef[] {
  return [{ id: '', name: c.name, phone: c.phone }, ...c.people.map((p) => ({ id: p.id, name: p.name, phone: p.phone }))];
}

/**
 * La persona de una acción. Sin `personId`, o si esa persona ya no está (se quitó o pasó a
 * principal), es la principal. Su teléfono es el que marca Llamar; sin número, el principal.
 */
export function personFor(c: Pick<PeopleSet, 'name' | 'phone' | 'people'> | null | undefined, personId: string | undefined): PersonRef | null {
  if (!c) return null;
  const p = personId ? c.people.find((x) => x.id === personId) : undefined;
  return p ? { id: p.id, name: p.name, phone: p.phone || c.phone } : { id: '', name: c.name, phone: c.phone };
}

/** Lo que se guarda en un follow-up o una actividad: nada si es la principal (como antes). */
export function personFields(p: Pick<PersonRef, 'id' | 'name'> | null | undefined): { personId: string; personName: string } | Record<string, never> {
  return p?.id ? { personId: p.id, personName: p.name.slice(0, 200) } : {};
}
