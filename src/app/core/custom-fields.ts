import { dayDiff, moneyLabel } from './dates';
import { intlLocale, t } from './i18n/i18n';
import type { I18nKey } from './i18n/i18n';

/**
 * Campos personalizados: cada empresa define en Ajustes → Campos los datos propios que quiere
 * guardar (una aseguradora, la fecha de renovación, el idioma del cliente…). Nada de esto
 * conoce un sector: la definición vive en `meta/fields` y los valores en el mapa `custom`
 * del contacto o de la venta (el lead). Todo lo de este archivo es puro y probado.
 */

export type FieldType = 'text' | 'number' | 'money' | 'date' | 'bool' | 'select';
/** Dónde se guarda: en el contacto (la persona) o en la venta (cada negocio ganado). */
export type FieldTarget = 'contact' | 'sale';
/** Texto y lista se guardan como texto; número y moneda como número; sí/no como booleano; fecha como `AAAA-MM-DD`. */
export type FieldValue = string | number | boolean;
export type CustomValues = Record<string, FieldValue>;

export interface FieldDef {
  /** Clave del valor en `custom`: estable aunque cambie el nombre. */
  id: string;
  label: string;
  type: FieldType;
  target: FieldTarget;
  /** Opciones de una lista. */
  options: string[];
  /** En la venta: se pide al ganar y no deja cerrar sin él. En el contacto: no deja guardar sin él. */
  required: boolean;
  /** Solo en la venta: servicios del catálogo en los que se pide; vacío = en todas. */
  services: string[];
  /** Solo fechas: avisar en Hoy estos días antes (null = sin aviso). La fecha se lee como vencimiento. */
  alertDays: number | null;
  /** Se ve como columna (Comprados, en la ficha del contacto; Contactos, en la lista). */
  showInList: boolean;
  /** Archivado: deja de pedirse y de verse, pero lo ya anotado se conserva. */
  archived: boolean;
}

export const MAX_FIELDS = 40;
export const MAX_OPTIONS = 30;
export const MAX_LABEL = 60;
export const MAX_TEXT = 500;
export const MAX_ALERT_DAYS = 365;

export const FIELD_TYPES: readonly { id: FieldType; label: I18nKey }[] = [
  { id: 'text', label: 'fields.type.text' },
  { id: 'number', label: 'fields.type.number' },
  { id: 'money', label: 'fields.type.money' },
  { id: 'date', label: 'fields.type.date' },
  { id: 'bool', label: 'fields.type.bool' },
  { id: 'select', label: 'fields.type.select' },
];

const TYPES = new Set<string>(FIELD_TYPES.map((x) => x.id));

/** Lee la lista guardada en `meta/fields`, descartando lo que no tenga forma de campo. */
export function mapFieldDefs(raw: unknown): FieldDef[] {
  if (!Array.isArray(raw)) return [];
  const out: FieldDef[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const d = r as Record<string, unknown>;
    const id = typeof d['id'] === 'string' ? d['id'] : '';
    const label = typeof d['label'] === 'string' ? d['label'].trim() : '';
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    const type = TYPES.has(d['type'] as string) ? (d['type'] as FieldType) : 'text';
    const alert = Number(d['alertDays']);
    out.push({
      id,
      label,
      type,
      target: d['target'] === 'sale' ? 'sale' : 'contact',
      options: strings(d['options']),
      required: d['required'] === true,
      services: strings(d['services']),
      alertDays: type === 'date' && d['alertDays'] != null && Number.isFinite(alert) && alert >= 0 ? Math.round(alert) : null,
      showInList: d['showInList'] === true,
      archived: d['archived'] === true,
    });
  }
  return out;
}

function strings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()) : [];
}

/** Lo que se guarda de un campo: sin lo que no aplica a su tipo o a su destino. */
export function fieldToDoc(f: FieldDef): Record<string, unknown> {
  return {
    id: f.id,
    label: f.label.trim().slice(0, MAX_LABEL),
    type: f.type,
    target: f.target,
    options: f.type === 'select' ? uniq(f.options).slice(0, MAX_OPTIONS) : [],
    required: f.required,
    services: f.target === 'sale' ? uniq(f.services) : [],
    alertDays: f.type === 'date' && f.alertDays != null ? Math.min(MAX_ALERT_DAYS, Math.max(0, Math.round(f.alertDays))) : null,
    showInList: f.showInList,
    archived: f.archived,
  };
}

function uniq(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const x = raw.trim().slice(0, MAX_LABEL);
    const k = x.toLocaleLowerCase();
    if (!x || seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
}

/** Clave nueva para un campo (no depende del nombre, así renombrar no pierde lo anotado). */
export function newFieldId(random: () => number = Math.random): string {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'f';
  for (let i = 0; i < 8; i++) id += abc[Math.floor(random() * abc.length)];
  return id;
}

export function emptyField(target: FieldTarget, id = newFieldId()): FieldDef {
  return { id, label: '', type: 'text', target, options: [], required: false, services: [], alertDays: null, showInList: false, archived: false };
}

/**
 * Campos vigentes de un destino, en el orden que les dio el admin. Para la venta, `serviceIds`
 * son los servicios del negocio: un campo limitado a ciertos servicios solo aparece si coincide alguno.
 */
export function fieldsFor(defs: readonly FieldDef[], target: FieldTarget, serviceIds?: readonly string[]): FieldDef[] {
  return defs.filter(
    (f) =>
      !f.archived &&
      f.target === target &&
      (target !== 'sale' || !f.services.length || !serviceIds || f.services.some((s) => serviceIds.includes(s))),
  );
}

/** Un valor vacío no se guarda: texto en blanco, número que no es número. `false` sí es un valor. */
export function isEmptyValue(v: unknown): boolean {
  return v == null || (typeof v === 'string' && v.trim() === '') || (typeof v === 'number' && !Number.isFinite(v));
}

/** Lee el mapa `custom` de un documento: solo valores con forma de valor. */
export function mapValues(raw: unknown): CustomValues {
  const out: CustomValues = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if ((typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') && !isEmptyValue(v)) out[k] = v;
  }
  return out;
}

/** Texto que se escribe en el formulario para un valor guardado. */
export function toInput(def: FieldDef, v: FieldValue | undefined): string {
  if (v == null) return '';
  if (def.type === 'bool') return v === true ? 'yes' : v === false ? 'no' : '';
  return String(v);
}

/**
 * Pasa lo escrito al valor que se guarda; `undefined` = vacío (se borra). Un número mal escrito
 * también queda vacío: `invalidInput` lo detecta antes de guardar.
 */
export function fromInput(def: FieldDef, raw: string): FieldValue | undefined {
  const s = raw.trim();
  if (!s) return undefined;
  switch (def.type) {
    case 'number':
    case 'money': {
      const n = parseNumber(s);
      return n == null ? undefined : def.type === 'money' ? Math.round(n * 100) / 100 : n;
    }
    case 'bool':
      return s === 'yes' ? true : s === 'no' ? false : undefined;
    case 'date':
      return isIsoDate(s) ? s : undefined;
    default:
      return s.slice(0, MAX_TEXT);
  }
}

/** Lo escrito no se puede guardar (un número con letras, una fecha imposible). */
export function invalidInput(def: FieldDef, raw: string): boolean {
  const s = raw.trim();
  if (!s) return false;
  if (def.type === 'number' || def.type === 'money') return parseNumber(s) == null;
  if (def.type === 'date') return !isIsoDate(s);
  return false;
}

/** Acepta "1,250.50", "1250.5" y "$1,250". */
function parseNumber(s: string): number | null {
  const clean = s.replace(/[$\s,]/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(clean)) return null;
  const n = Number(clean);
  return Number.isFinite(n) ? n : null;
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = isoToDate(s);
  return !!d && toIsoDate(d) === s;
}

/** La fecha guardada es un día, sin hora ni zona: se lee como medianoche local. */
export function isoToDate(s: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function toIsoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Campos obligatorios sin valor. */
export function missingRequired(defs: readonly FieldDef[], values: CustomValues): FieldDef[] {
  return defs.filter((f) => f.required && isEmptyValue(values[f.id]));
}

/**
 * Junta lo editado con lo que ya había: los campos de `defs` toman lo nuevo (o se borran si
 * quedaron vacíos) y el resto (de otros destinos o archivados) se conserva tal cual.
 */
export function mergeValues(prev: CustomValues, defs: readonly FieldDef[], next: Record<string, FieldValue | undefined>): CustomValues {
  const out: CustomValues = { ...prev };
  for (const f of defs) {
    const v = next[f.id];
    if (v === undefined || isEmptyValue(v)) delete out[f.id];
    else out[f.id] = v;
  }
  return out;
}

/** El valor tal como se lee en pantalla. */
export function formatValue(def: FieldDef, v: FieldValue | undefined): string {
  if (v == null || isEmptyValue(v)) return '—';
  switch (def.type) {
    case 'bool':
      return v === true ? t('common.yes') : t('common.no');
    case 'money':
      return typeof v === 'number' ? moneyLabel(v) : String(v);
    case 'number':
      return typeof v === 'number' ? new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 }).format(v) : String(v);
    case 'date': {
      const d = typeof v === 'string' ? isoToDate(v) : null;
      return d ? new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(d).replace('.', '') : String(v);
    }
    default:
      return String(v);
  }
}

/** Una fecha con aviso es un vencimiento: cuánto falta, y si ya toca avisar. */
export interface DueInfo {
  /** Días hasta la fecha (negativo: ya pasó). */
  days: number;
  state: 'past' | 'soon' | 'later';
  label: string;
}

export function dueInfo(def: FieldDef, v: FieldValue | undefined, now: Date): DueInfo | null {
  if (def.type !== 'date' || def.alertDays == null || typeof v !== 'string') return null;
  const d = isoToDate(v);
  if (!d) return null;
  const days = dayDiff(now, d);
  const state = days < 0 ? 'past' : days <= def.alertDays ? 'soon' : 'later';
  const label =
    days < 0
      ? t(days === -1 ? 'fields.due.past1' : 'fields.due.pastN', { n: -days })
      : days === 0
        ? t('fields.due.today')
        : t(days === 1 ? 'fields.due.in1' : 'fields.due.inN', { n: days });
  return { days, state, label };
}
