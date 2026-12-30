// Cargar un listado de contactos (CSV, Excel o pegado desde una hoja de cálculo).
// Todo lo de aquí es puro: leer el texto, adivinar qué es cada columna, armar las filas y
// decidir qué falta para poder llamar. La escritura en Firestore está en ContactsService.

import { CustomValues, FieldDef, fromInput, isIsoDate } from './custom-fields';
import type { Contact } from './models';
import { t } from './i18n/i18n';
import { isEmail, normEmail, normalizeText, phoneDigits, samePhone } from './text';
import { looksLikePhone, normalizePhone } from './phone';
import { MAX_PHONES, allPhones, hasPhone } from './contact-phones';

/** Datos fijos del contacto a los que puede ir una columna. */
export type BaseImportField = 'skip' | 'business' | 'person' | 'phone' | 'email' | 'address' | 'notes';
/** A qué dato del contacto va una columna: uno fijo o un campo propio de la empresa (`custom:{id}`). */
export type ImportField = BaseImportField | `custom:${string}`;

export const IMPORT_FIELDS: readonly BaseImportField[] = ['business', 'person', 'phone', 'email', 'address', 'notes', 'skip'];

/** Id del campo propio al que va una columna, o null si va a un dato fijo. */
export function customId(f: ImportField): string | null {
  return f.startsWith('custom:') ? f.slice(7) : null;
}

/** Una fila lista para guardar. `business` es el nombre del negocio o, si no hay, de la persona. */
export interface ImportRow {
  /** Número de fila en el archivo (1 = primera fila de datos), para los avisos. */
  line: number;
  business: string;
  person: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  /** Lo que trae para cada campo propio (texto tal cual, por id de campo). */
  custom: Record<string, string>;
}

/**
 * Qué pasa con cada fila al cargar. `suspect`: se parece a un contacto que ya existe sin
 * coincidir del todo (nombre parecido, mismo nombre en otra dirección, misma dirección): no se
 * carga hasta que la persona dice si es el mismo o es otro.
 */
export type RowFate = 'ready' | 'toComplete' | 'duplicate' | 'suspect' | 'empty';

/** Por qué una fila parece repetida. */
export type SuspectReason = 'sameName' | 'similarName' | 'sameAddress';

/** Lo que el importador mira de un contacto que ya existe. */
export type ExistingContact = Pick<Contact, 'id' | 'name' | 'company' | 'email' | 'phone' | 'address'> &
  Partial<Pick<Contact, 'otherPhones' | 'peoplePhones' | 'toComplete'>>;

/**
 * Teléfono del listado para un contacto que ya existe y no tiene ese número. `fill`: no tenía
 * ninguno y se le pone. `conflict`: ya tiene otro; la persona elige añadirlo, reemplazar el
 * principal o dejarlo (nunca se reemplaza sin preguntar). `canAdd`: le queda sitio para otro.
 */
export interface PhoneUpdate {
  kind: 'fill' | 'conflict';
  incoming: string;
  current: string;
  canAdd: boolean;
}

/** Qué hacer con el teléfono distinto de un contacto que ya existe. */
export type PhoneMode = 'add' | 'replace' | 'keep';

export interface PlannedRow {
  row: ImportRow;
  fate: RowFate;
  /** Contacto que ya existe, si es duplicado o se le parece. */
  match: Pick<Contact, 'id' | 'name' | 'company' | 'address'> | null;
  /** Por qué se parece (solo en `suspect`). */
  suspect?: SuspectReason;
  /**
   * Lo que el listado le añade a ese contacto (como el "actualizar los que ya existen" de los
   * importadores de los CRM): la dirección si no tenía, y el teléfono si no tenía ninguno o, si
   * tenía otro, lo que la persona elija. Nunca cambia un dato sin que se vea antes de cargar.
   */
  fillAddress?: string;
  phone?: PhoneUpdate;
}

/** Lo que la persona decidió de los posibles repetidos, por número de fila. */
export type SuspectChoices = ReadonlyMap<number, 'same' | 'other'>;

/** Máximo de filas por carga: un equipo pequeño cabe en memoria y la carga va en lotes. */
export const MAX_IMPORT_ROWS = 1000;

/**
 * Lee un CSV o un texto pegado desde Excel/Sheets: separa por tabulador si lo hay, si no por
 * punto y coma o coma (el que más aparezca en la primera línea). Respeta comillas dobles,
 * comillas escapadas ("") y saltos de línea dentro de comillas. Quita filas vacías.
 */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.includes('\t')
    ? '\t'
    : count(firstLine, ';') > count(firstLine, ',')
      ? ';'
      : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  rows.push(row);
  return cleanTable(rows);
}

/** Recorta celdas, quita filas vacías e iguala el número de columnas. */
export function cleanTable(rows: unknown[][]): string[][] {
  const out = rows
    .map((r) => r.map((c) => cellText(c)))
    .filter((r) => r.some((c) => c !== ''));
  const width = Math.max(0, ...out.map((r) => r.length));
  return out.map((r) => [...r, ...Array<string>(width - r.length).fill('')]);
}

function cellText(c: unknown): string {
  if (c == null) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c).replace(/\s+/g, ' ').trim();
}

function count(s: string, ch: string): number {
  return s.split(ch).length - 1;
}

// Palabras de los encabezados más comunes, en español e inglés (sin acentos, en minúsculas).
const HINTS: [ImportField, RegExp][] = [
  ['phone', /\b(tel|telefono|phone|movil|celular|cel|mobile|whatsapp|numero)\b/],
  ['email', /\b(e-?mail|correo)\b/],
  ['person', /\b(contacto|persona|contact|person|encargad[oa]|responsable|duen[oa]|owner|manager|gerente|attn)\b/],
  ['address', /\b(direccion|address|domicilio|calle|street|ciudad|city|estado|state|zip|codigo postal|cp|postal|municipio|colonia|county|condado)\b/],
  ['notes', /\b(nota|notas|notes|comentario|comentarios|observaciones|comments)\b/],
  ['business', /\b(nombre|name|negocio|business|empresa|company|cliente|customer|razon social|comercio|establecimiento|tienda|store)\b/],
];

/**
 * Adivina a qué dato va cada columna por su encabezado. Un encabezado igual al nombre de un
 * campo propio de la empresa (sin acentos ni mayúsculas) va a ese campo.
 */
export function guessFields(header: string[], custom: readonly Pick<FieldDef, 'id' | 'label'>[] = []): ImportField[] {
  const used = new Set<ImportField>();
  const key = (s: string) => normalizeText(s).replace(/[^a-z0-9]/g, '');
  return header.map((h) => {
    const n = normalizeText(h);
    const own = custom.find((f) => key(f.label) && key(f.label) === key(h));
    if (own && !used.has(`custom:${own.id}`)) {
      used.add(`custom:${own.id}`);
      return `custom:${own.id}` as const;
    }
    for (const [field, re] of HINTS) {
      // La dirección puede venir en varias columnas (calle, ciudad, ZIP); lo demás, en una.
      if (re.test(n) && (field === 'address' || !used.has(field))) {
        used.add(field);
        return field;
      }
    }
    return 'skip';
  });
}

/**
 * ¿La primera fila es un encabezado? Sí si alguna celda se reconoce como nombre de columna y
 * ninguna parece un dato (teléfono o email).
 */
export function looksLikeHeader(first: string[]): boolean {
  const known = guessFields(first).some((f) => f !== 'skip');
  const data = first.some((c) => /@/.test(c) || c.replace(/\D/g, '').length >= 7);
  return known && !data;
}

/** Arma las filas según lo que el usuario dijo de cada columna. */
export function buildRows(table: string[][], fields: ImportField[], hasHeader: boolean): ImportRow[] {
  const body = hasHeader ? table.slice(1) : table;
  return body.map((cells, i) => {
    const pick = (f: ImportField) =>
      cells
        .filter((_, col) => fields[col] === f)
        .filter(Boolean)
        .join(f === 'address' ? ', ' : ' ')
        .trim();
    // Un teléfono en la columna del negocio no es un nombre: pasa al teléfono si no hay otro.
    const businessCell = pick('business');
    const misplaced = looksLikePhone(businessCell) ? businessCell : '';
    const business = misplaced ? '' : businessCell;
    const person = pick('person');
    const custom: Record<string, string> = {};
    fields.forEach((f, col) => {
      const id = customId(f);
      if (id && cells[col]) custom[id] = cells[col];
    });
    // Lo que no es un email ("no tiene", "pedir") no se guarda como email: va a las notas.
    const email = normEmail(pick('email'));
    const badEmail = email && !isEmail(email) ? pick('email') : '';
    const phone = pick('phone');
    const extraPhone = misplaced && phone && !samePhone(phone, misplaced) ? misplaced : '';
    const notes = [pick('notes'), badEmail && t('import.badEmailNote', { value: badEmail }), extraPhone && t('import.extraPhoneNote', { value: extraPhone })]
      .filter(Boolean)
      .join('\n');
    return {
      line: i + 1,
      // Sin negocio, el nombre del contacto es la persona.
      business: business || person,
      person: business ? person : '',
      phone: phone || misplaced,
      email: badEmail ? '' : email,
      address: pick('address'),
      notes,
      custom,
    };
  });
}

/**
 * Pasa lo leído de los campos propios a valores. Acepta lo que suele traer una hoja: fechas
 * `AAAA-MM-DD` o `M/D/AAAA` (EE. UU.), sí/no en español o inglés, montos con $ y comas.
 * Lo que no se entiende se deja fuera (y se cuenta en `skipped`).
 */
export function customFromRow(row: Pick<ImportRow, 'custom'>, defs: readonly FieldDef[]): { values: CustomValues; skipped: number } {
  const values: CustomValues = {};
  let skipped = 0;
  for (const def of defs) {
    const raw = row.custom[def.id]?.trim();
    if (!raw) continue;
    const v = fromInput(def, importText(def, raw));
    if (v === undefined) skipped++;
    else values[def.id] = v;
  }
  return { values, skipped };
}

function importText(def: FieldDef, raw: string): string {
  if (def.type === 'bool') {
    const n = normalizeText(raw);
    if (['si', 'yes', 'y', 's', 'true', '1', 'x', 'activa', 'activo', 'active'].includes(n)) return 'yes';
    if (['no', 'n', 'false', '0', 'inactiva', 'inactivo', 'inactive'].includes(n)) return 'no';
    return '';
  }
  if (def.type === 'date' && !isIsoDate(raw)) {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(raw);
    if (!m) return '';
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  if (def.type === 'select') {
    // Si coincide con una opción salvo mayúsculas o acentos, se guarda como está escrita la opción.
    return def.options.find((o) => normalizeText(o) === normalizeText(raw)) ?? raw;
  }
  return raw;
}

/** Lo que le falta a un contacto para poder llamarle. */
export interface Missing {
  phone: boolean;
  person: boolean;
}

/** Qué le falta a una fila: el teléfono y, si es un negocio, la persona con quien hablar. */
export function rowMissing(r: Pick<ImportRow, 'person' | 'phone'>): Missing {
  return { phone: !r.phone.trim(), person: !r.person.trim() };
}

/**
 * Con teléfono ya se le puede llamar: la persona con quien hablar se pregunta en la llamada
 * (decidido con Rafa, 21 dic 2026). Sin teléfono queda por completar.
 */
export function readyToCall(r: { phone: string }): boolean {
  return !!r.phone.trim();
}

/** Qué le falta a un contacto marcado como por completar (ver `Contact.toComplete`). */
export function contactMissing(c: Pick<Contact, 'toComplete' | 'phone' | 'company'>): Missing {
  if (!c.toComplete) return { phone: false, person: false };
  return { phone: !c.phone.trim(), person: !c.company.trim() };
}

/**
 * Persona y empresa de un contacto. Uno de un listado al que aún le falta la persona guarda el
 * negocio en `name` (con `company` vacío): ahí la empresa es ese nombre y la persona está por saber.
 */
export function who(c: Pick<Contact, 'name' | 'company' | 'toComplete' | 'toCall'>): { person: string; business: string } {
  return (c.toComplete || c.toCall) && !c.company.trim() ? { person: '', business: c.name } : { person: c.name, business: c.company };
}

/**
 * Clave de la etiqueta que dice qué falta, o null si no falta nada. Solo cuenta el teléfono:
 * sin persona ya se le puede llamar (ver `readyToCall`).
 */
export function missingKey(m: Missing): 'complete.missingPhone' | null {
  return m.phone ? 'complete.missingPhone' : null;
}

/**
 * Decide qué pasa con cada fila: sin nombre se salta; si ya existe un contacto con el mismo
 * email, teléfono o (nombre + dirección), o se repite dentro del propio listado, es duplicado
 * (y completa lo que le falte a ese contacto); si se parece a uno guardado sin coincidir, es un
 * posible repetido hasta que `choices` diga si es el mismo o es otro; si no, entra listo para
 * llamar (con teléfono) o por completar.
 */
export function planImport(rows: ImportRow[], existing: ExistingContact[], choices: SuspectChoices = new Map()): PlannedRow[] {
  const seen: ExistingContact[] = [...existing];
  const addressDone = new Set<string>();
  const phoneDone = new Set<string>();
  /** Lo que la fila completa del contacto que ya existe. Solo a uno guardado y una vez cada dato. */
  const duplicateOf = (row: ImportRow, match: ExistingContact): PlannedRow => {
    const planned: PlannedRow = { row, fate: 'duplicate', match: brief(match) };
    if (!match.id) return planned;
    const address = row.address.trim();
    if (address && !match.address.trim() && !addressDone.has(match.id)) {
      addressDone.add(match.id);
      planned.fillAddress = address;
    }
    const incoming = normalizePhone(row.phone);
    if (incoming && !hasPhone(match, incoming) && !phoneDone.has(match.id)) {
      phoneDone.add(match.id);
      const own = [match.phone, ...(match.otherPhones ?? [])].filter(Boolean);
      planned.phone = allPhones(match).length
        ? { kind: 'conflict', incoming, current: match.phone || own[0] || allPhones(match)[0], canAdd: own.length < MAX_PHONES }
        : { kind: 'fill', incoming, current: '', canAdd: true };
    }
    return planned;
  };
  return rows.map((row) => {
    if (!row.business) return { row, fate: 'empty', match: null };
    const match = seen.find((c) => sameContact(c, row));
    if (match) return duplicateOf(row, match);
    const like = existing.map((c) => ({ c, reason: looksAlike(c, row) })).find((x) => x.reason);
    if (like?.reason) {
      const choice = choices.get(row.line);
      if (choice === 'same') return duplicateOf(row, like.c);
      if (!choice) return { row, fate: 'suspect', match: brief(like.c), suspect: like.reason };
    }
    seen.push({ id: '', name: row.business, company: row.person ? row.business : '', email: row.email, phone: row.phone, address: row.address });
    return { row, fate: readyToCall(row) ? 'ready' : 'toComplete', match: null };
  });
}

function brief(c: ExistingContact): PlannedRow['match'] {
  return { id: c.id, name: c.name, company: c.company, address: c.address };
}

const key = (s: string) => normalizeText(s).replace(/[^a-z0-9]/g, '');

function sameContact(c: ExistingContact, r: ImportRow): boolean {
  if (r.email && c.email && c.email.toLowerCase() === r.email) return true;
  if (hasPhone(c, r.phone)) return true;
  const names = [c.name, c.company].map(key).filter(Boolean);
  if (!names.includes(key(r.business))) return false;
  // Mismo nombre: es el mismo si la dirección coincide o si alguno no la tiene.
  return !r.address || !c.address || key(c.address) === key(r.address);
}

/**
 * El núcleo del nombre de un negocio, sin lo que suele distinguir una sucursal o una forma de
 * escribirlo: lo que va entre paréntesis, el número de tienda (#14, No. 3, Store 2) y los signos.
 * «Gaby Grocery Discount (E 17th St)» y «Presidente Supermarket #14» quedan como el nombre sin más.
 */
export function nameCore(name: string): string {
  const n = normalizeText(name)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/#\s*\d+\b/g, ' ')
    .replace(/\b(no|num|store|tienda|sucursal|location|loc)\.?\s*\d+\b/g, ' ');
  return key(n);
}

/** La calle con su número (lo de antes de la primera coma), para ver si dos filas son el mismo sitio. */
function streetKey(address: string): string {
  const street = key(address.split(',')[0] ?? '');
  return /\d/.test(street) && street.length >= 6 ? street : '';
}

/**
 * ¿La fila se parece a este contacto sin ser claramente el mismo? Como la regla de "posibles
 * duplicados" de los CRM: un nombre igual en otra dirección (¿otra sucursal o se mudó?), un nombre
 * que solo cambia en la sucursal o lo de entre paréntesis, o la misma calle y número con otro nombre.
 */
export function looksAlike(c: ExistingContact, r: ImportRow): SuspectReason | null {
  const names = [c.name, c.company].filter((n) => n.trim());
  if (names.some((n) => key(n) === key(r.business))) return 'sameName';
  const core = nameCore(r.business);
  if (core.length >= 4 && names.some((n) => nameCore(n) === core)) return 'similarName';
  const street = streetKey(r.address);
  if (street && street === streetKey(c.address)) return 'sameAddress';
  return null;
}

/**
 * Cómo queda el teléfono de un contacto que ya existe: `fill` lo pone como principal (no tenía),
 * `add` lo añade a los demás, `replace` lo pone de principal y quita el anterior. Null = nada.
 */
export function phonePatch(
  c: Pick<Contact, 'phone' | 'otherPhones' | 'phoneLabels'>,
  number: string,
  mode: PhoneMode | 'fill',
): Pick<Contact, 'phone' | 'otherPhones' | 'phoneLabels'> | null {
  if (!number || mode === 'keep') return null;
  if (mode === 'fill') return { phone: number, otherPhones: c.otherPhones.filter((p) => !samePhone(p, number)), phoneLabels: c.phoneLabels };
  if (mode === 'add') {
    if (!c.phone) return { phone: number, otherPhones: c.otherPhones, phoneLabels: c.phoneLabels };
    if (1 + c.otherPhones.length >= MAX_PHONES) return null;
    return { phone: c.phone, otherPhones: [...c.otherPhones, number], phoneLabels: c.phoneLabels };
  }
  // Reemplazar: el número nuevo es el principal; el anterior se va (y su etiqueta con él).
  const { [c.phone]: _old, ...phoneLabels } = c.phoneLabels;
  return { phone: number, otherPhones: c.otherPhones.filter((p) => !samePhone(p, number)), phoneLabels };
}

/**
 * Buscar en una cola del listado: el negocio, la persona, la dirección y el email, sin
 * mayúsculas ni acentos; el teléfono por dígitos (desde 3). Vacío = todos.
 */
export function queueMatch(
  c: Pick<Contact, 'name' | 'company' | 'address' | 'email' | 'phone'> & Partial<Pick<Contact, 'otherPhones' | 'peoplePhones'>>,
  query: string,
): boolean {
  const q = normalizeText(query.trim());
  if (!q) return true;
  const digits = phoneDigits(query);
  if (digits.length >= 3 && allPhones(c).some((p) => phoneDigits(p).includes(digits))) return true;
  return normalizeText([c.company, c.name, c.address, c.email].filter(Boolean).join(' ')).includes(q);
}
