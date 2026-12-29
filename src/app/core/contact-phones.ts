// Varios teléfonos por contacto. El principal sigue en `phone` (el que usan Llamar, WhatsApp,
// los negocios y la entrada web); los demás van en `otherPhones`, en el orden en que se
// añadieron, y la etiqueta de cada número (Móvil, Oficina, Dueño…) en `phoneLabels`, con el
// número guardado como clave. Todo normalizado con `normalizePhone`.

import { looksLikePhone, normalizePhone } from './phone';
import { samePhone } from './text';

/** Principal + 5 más: bastan para un negocio con dueño, encargado, oficina y algún móvil. */
export const MAX_PHONES = 6;
export const MAX_PHONE_LABEL = 40;

export interface PhoneSet {
  phone: string;
  otherPhones: string[];
  phoneLabels: Record<string, string>;
}

export interface PhoneEntry {
  number: string;
  label: string;
  primary: boolean;
}

/** Los teléfonos de un contacto, el principal primero. */
export function phoneEntries(c: PhoneSet): PhoneEntry[] {
  const numbers = [c.phone, ...c.otherPhones].filter(Boolean);
  return numbers.map((number, i) => ({ number, label: c.phoneLabels[number] ?? '', primary: i === 0 }));
}

/** Lo mínimo para mirar los números de un contacto: el principal, los demás y los de sus personas. */
export type PhoneOwner = Pick<PhoneSet, 'phone'> & Partial<Pick<PhoneSet, 'otherPhones'>> & { peoplePhones?: string[] };

/** Todos los números del contacto, también los de sus personas (para buscar y para detectar repetidos). */
export function allPhones(c: PhoneOwner): string[] {
  return [c.phone, ...(c.otherPhones ?? []), ...(c.peoplePhones ?? [])].filter(Boolean);
}

/** ¿Alguno de los números del contacto (o de sus personas) es este? */
export function hasPhone(c: PhoneOwner, phone: string): boolean {
  return !!phone && allPhones(c).some((p) => samePhone(p, phone));
}

export type PhoneError = 'empty' | 'duplicate' | 'full';

/** Rehace el conjunto desde una lista ordenada (el primero es el principal). */
function fromEntries(entries: { number: string; label: string }[]): PhoneSet {
  const phoneLabels: Record<string, string> = {};
  for (const e of entries) {
    const label = e.label.trim().slice(0, MAX_PHONE_LABEL);
    if (label) phoneLabels[e.number] = label;
  }
  return {
    phone: entries[0]?.number ?? '',
    otherPhones: entries.slice(1).map((e) => e.number),
    phoneLabels,
  };
}

/** Añade un número al final (o como principal si el contacto no tenía ninguno). */
export function addPhone(c: PhoneSet, raw: string, label: string): PhoneSet | PhoneError {
  const number = normalizePhone(raw);
  if (!number) return 'empty';
  const entries = phoneEntries(c);
  if (entries.some((e) => samePhone(e.number, number) || e.number === number)) return 'duplicate';
  if (entries.length >= MAX_PHONES) return 'full';
  return fromEntries([...entries, { number, label }]);
}

/** Cambia el número y la etiqueta de uno ya guardado, sin moverlo de su sitio. */
export function editPhone(c: PhoneSet, index: number, raw: string, label: string): PhoneSet | PhoneError {
  const number = normalizePhone(raw);
  if (!number) return 'empty';
  const entries = phoneEntries(c);
  if (!entries[index]) return 'empty';
  if (entries.some((e, i) => i !== index && (samePhone(e.number, number) || e.number === number))) return 'duplicate';
  entries[index] = { ...entries[index], number, label };
  return fromEntries(entries);
}

/** Quita un número; si era el principal, pasa a serlo el siguiente. */
export function removePhone(c: PhoneSet, index: number): PhoneSet {
  return fromEntries(phoneEntries(c).filter((_, i) => i !== index));
}

/** Pone un número como principal; el anterior principal pasa a ser el segundo. */
export function makePrimary(c: PhoneSet, index: number): PhoneSet {
  const entries = phoneEntries(c);
  const chosen = entries[index];
  if (!chosen || index === 0) return fromEntries(entries);
  return fromEntries([chosen, ...entries.filter((_, i) => i !== index)]);
}

/**
 * Al cambiar el principal desde el formulario del contacto: el número nuevo hereda la etiqueta
 * del anterior y, si ya estaba entre los demás, deja de estar repetido allí.
 */
export function replacePrimary(c: PhoneSet, raw: string): PhoneSet {
  const number = normalizePhone(raw);
  const entries = phoneEntries(c);
  if (!number) return fromEntries(entries.slice(1));
  const label = entries[0]?.label ?? '';
  const rest = entries.slice(1).filter((e) => !samePhone(e.number, number) && e.number !== number);
  const kept = entries.slice(1).find((e) => samePhone(e.number, number) || e.number === number);
  return fromEntries([{ number, label: kept?.label || label }, ...rest]);
}

/** Lee `otherPhones` y `phoneLabels` de Firestore sin fiarse de su forma. */
export function mapPhoneFields(d: Record<string, unknown>): Pick<PhoneSet, 'otherPhones' | 'phoneLabels'> {
  const raw = d['otherPhones'];
  const otherPhones = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string' && !!p) : [];
  const phoneLabels: Record<string, string> = {};
  const labels = d['phoneLabels'];
  if (labels && typeof labels === 'object') {
    for (const [k, v] of Object.entries(labels)) if (typeof v === 'string' && v) phoneLabels[k] = v;
  }
  return { otherPhones, phoneLabels };
}

/**
 * Un teléfono escrito en la empresa: qué se puede hacer con él de un toque. `move` si el contacto
 * aún no tiene teléfono (pasa al principal), `clear` si ya es uno de sus números (sobra), `null`
 * si la empresa no es un teléfono o es otro número distinto (se avisa y la persona decide).
 */
export function companyPhoneFix(company: string, phones: readonly string[]): 'move' | 'clear' | null {
  if (!looksLikePhone(company)) return null;
  const known = phones.filter((p) => p.trim());
  if (!known.length) return 'move';
  return known.some((p) => samePhone(p, company)) ? 'clear' : null;
}

/**
 * Arreglo de un contacto guardado con un teléfono en la empresa (de antes de impedirlo): la empresa
 * queda vacía y el número pasa a sus teléfonos (de principal si no tenía), salvo que ya estuviera.
 * `null` si no hay nada que arreglar o no cabe otro número (entonces lo marca el formulario).
 */
export function companyPhoneCleanup(c: PhoneSet & { company: string; peoplePhones?: string[] }): ({ company: '' } & Partial<PhoneSet>) | null {
  if (!looksLikePhone(c.company)) return null;
  if (hasPhone(c, c.company)) return { company: '' };
  const next = addPhone(c, c.company, '');
  return typeof next === 'string' ? null : { company: '', ...next };
}
