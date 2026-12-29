import { createHash, timingSafeEqual } from 'node:crypto';
import { looksLikePhone, normalizePhone } from './phone.js';

/**
 * Lógica pura de la entrada de leads desde sitios web (sin Firestore): leer el token,
 * validar el formulario, limitar la frecuencia y elegir responsable. Se prueba en
 * `intake-core.spec.ts`; `index.ts` la usa dentro de la transacción.
 */

/** Token que se entrega al sitio: `<empresaId>.<claveId>.<secreto>`. */
export interface IntakeToken {
  tenantId: string;
  keyId: string;
  secret: string;
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET = /^[A-Za-z0-9_-]{32,128}$/;

/** Lee `Authorization: Bearer <token>`; null si falta o no tiene la forma esperada. */
export function parseToken(header: string | undefined): IntakeToken | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header?.trim() ?? '');
  if (!m) return null;
  const parts = m[1].split('.');
  if (parts.length !== 3) return null;
  const [tenantId, keyId, secret] = parts;
  if (!ID.test(tenantId) || !ID.test(keyId) || !SECRET.test(secret)) return null;
  return { tenantId, keyId, secret };
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Compara el hash del secreto recibido con el guardado, en tiempo constante. */
export function secretMatches(secret: string, storedHash: unknown): boolean {
  if (typeof storedHash !== 'string' || !/^[0-9a-f]{64}$/.test(storedHash)) return false;
  return timingSafeEqual(Buffer.from(sha256Hex(secret), 'hex'), Buffer.from(storedHash, 'hex'));
}

/** Lo que el sitio puede mandar (todo texto); lo demás se ignora. */
export interface IntakePayload {
  submissionId: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  interest: string;
  message: string;
  page: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
}

/** Campo propio del formulario de un sitio (lo que no es uno de los fijos), con su etiqueta. */
export interface IntakeField {
  label: string;
  value: string;
}

/** Formulario ya validado: los campos fijos y los propios del sitio, en el orden en que llegaron. */
export type IntakeForm = IntakePayload & { fields: IntakeField[] };

/** Campos propios: cuántos y de qué tamaño se guardan (lo que sobra se descarta, no se rechaza). */
export const FIELD_LIMITS = { count: 20, label: 60, value: 1000 };

/** Claves que un formulario manda para sí mismo (antispam, control) y nunca se guardan. */
const SKIP = new Set([
  'fields',
  'website',
  'startedAt',
  'cf-turnstile-response',
  'g-recaptcha-response',
  'h-captcha-response',
  'token',
  'secret',
  'password',
  'csrf',
  '_csrf',
  'action',
]);

/** Tamaño máximo de cada campo (caracteres). */
export const LIMITS: Record<keyof IntakePayload, number> = {
  submissionId: 64,
  name: 120,
  email: 160,
  phone: 40,
  company: 120,
  interest: 120,
  message: 2000,
  page: 300,
  utmSource: 100,
  utmMedium: 100,
  utmCampaign: 100,
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type ValidationResult = { ok: true; data: IntakeForm } | { ok: false; error: string };

/**
 * Otros nombres con que los formularios suelen mandar un campo ("Business" en vez de "Company").
 * Solo se usan si el nombre oficial no viene.
 */
const ALIASES: Partial<Record<keyof IntakePayload, readonly string[]>> = {
  company: ['business', 'businessName', 'companyName', 'organization'],
  interest: ['service', 'product'],
  message: ['need', 'needs', 'comments', 'details'],
};

/** Valida y limpia el cuerpo JSON del formulario. `error` es el campo que falla. */
export function validatePayload(body: unknown): ValidationResult {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'body' };
  const src = { ...(body as Record<string, unknown>) };
  const used = new Set<string>(Object.keys(LIMITS));
  for (const [key, names] of Object.entries(ALIASES) as [keyof IntakePayload, readonly string[]][]) {
    if (src[key] !== undefined && src[key] !== null && src[key] !== '') continue;
    const alias = names.find((n) => typeof src[n] === 'string' && (src[n] as string).trim());
    if (alias) {
      src[key] = src[alias];
      used.add(alias);
    }
  }
  const data = { fields: extraFields(src, used) } as IntakeForm;
  for (const key of Object.keys(LIMITS) as (keyof IntakePayload)[]) {
    const raw = src[key];
    if (raw !== undefined && raw !== null && typeof raw !== 'string') return { ok: false, error: key };
    // Espacios de más fuera; sin caracteres de control (salvo saltos de línea en el mensaje).
    const value = (raw ?? '')
      .replace(key === 'message' ? /[\u0000-\u0009\u000B-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g, ' ')
      .trim();
    if (value.length > LIMITS[key]) return { ok: false, error: key };
    data[key] = value;
  }
  data.email = data.email.toLowerCase();
  // Un teléfono en la empresa no es un nombre: pasa al teléfono si no vino, y la empresa queda vacía.
  if (looksLikePhone(data.company)) {
    if (!data.phone) data.phone = data.company;
    data.company = '';
  }
  if (data.name.length < 2) return { ok: false, error: 'name' };
  if (data.email && !EMAIL.test(data.email)) return { ok: false, error: 'email' };
  if (data.phone && !/\d{6,}/.test(data.phone.replace(/\D/g, ''))) return { ok: false, error: 'phone' };
  if (!data.email && !data.phone) return { ok: false, error: 'contact' };
  // Mismo formato que la app (+13055589114), para encontrar al contacto por su teléfono.
  data.phone = normalizePhone(data.phone);
  if (data.submissionId && !ID.test(data.submissionId)) return { ok: false, error: 'submissionId' };
  if (data.page && !/^https?:\/\//i.test(data.page)) return { ok: false, error: 'page' };
  return { ok: true, data };
}

/** Texto de un campo propio: cadenas, números, sí/no y listas; lo demás no se guarda. */
function fieldText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'Sí' : 'No';
  if (Array.isArray(v)) return v.map(fieldText).filter(Boolean).join(', ');
  return '';
}

function clip(text: string, max: number): string {
  const t = text.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/** "deliveryDays" o "delivery_days" → "Delivery days": para nombres de campo que no traen etiqueta. */
export function humanize(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Campos propios del formulario: el objeto `fields` ({ "Días de entrega": "lunes" }) y cualquier
 * otra clave de primer nivel que no sea de las fijas, en ese orden y sin repetir etiqueta.
 */
export function extraFields(src: Record<string, unknown>, used: ReadonlySet<string>): IntakeField[] {
  const out: IntakeField[] = [];
  const seen = new Set<string>();
  const add = (label: string, raw: unknown) => {
    if (out.length >= FIELD_LIMITS.count) return;
    const l = clip(label, FIELD_LIMITS.label);
    const v = clip(fieldText(raw), FIELD_LIMITS.value);
    if (!l || !v || seen.has(l.toLowerCase())) return;
    seen.add(l.toLowerCase());
    out.push({ label: l, value: v });
  };
  const own = src['fields'];
  if (own && typeof own === 'object' && !Array.isArray(own)) {
    for (const [k, v] of Object.entries(own as Record<string, unknown>)) add(k, v);
  }
  for (const [k, v] of Object.entries(src)) {
    if (used.has(k) || SKIP.has(k) || k.startsWith('utm_')) continue;
    add(humanize(k), v);
  }
  return out;
}

/** Envíos por clave y minuto antes de responder 429. */
export const RATE_LIMIT = 30;
export const RATE_WINDOW_MS = 60_000;

/** Ventana fija por clave: devuelve si se acepta y cómo queda el contador. */
export function rateWindow(
  now: number,
  windowStart: number | null,
  windowCount: number,
): { allowed: boolean; windowStart: number; windowCount: number } {
  if (windowStart === null || now - windowStart >= RATE_WINDOW_MS || now < windowStart) {
    return { allowed: true, windowStart: now, windowCount: 1 };
  }
  if (windowCount >= RATE_LIMIT) return { allowed: false, windowStart, windowCount };
  return { allowed: true, windowStart, windowCount: windowCount + 1 };
}

/**
 * Responsable del negocio: el dueño del contacto si ya existe y sigue activo; si no, el
 * responsable de la clave del sitio; si tampoco, un admin activo (que luego lo reasigna).
 */
export function pickAssignee(
  contactOwner: string | null,
  keyAssignee: string | null,
  activeAdmins: readonly string[],
  isActive: (uid: string) => boolean,
): string | null {
  if (contactOwner && isActive(contactOwner)) return contactOwner;
  if (keyAssignee && isActive(keyAssignee)) return keyAssignee;
  return [...activeAdmins].sort()[0] ?? null;
}

/** Texto del historial cuando el contacto ya tenía un negocio abierto con ese vendedor. */
export function repeatNote(site: string, p: IntakeForm): string {
  const head = `Nuevo formulario web (${site})`;
  const extra = [p.interest, p.message].filter(Boolean).join(' — ');
  return [extra ? `${head}: ${extra}` : head, ...fieldLines(p)].join('\n');
}

function fieldLines(p: IntakeForm): string[] {
  return (p.fields ?? []).map((f) => `${f.label}: ${f.value}`);
}

/** Historial del negocio nuevo: de dónde vino y lo que pidió, para leerlo sin abrir los datos. */
export function createdNote(site: string, p: IntakeForm): string {
  return [`Formulario web · ${site}`, p.interest && `Le interesa: ${p.interest}`, p.message, ...fieldLines(p)].filter(Boolean).join('\n');
}

/** Nota de la llamada en la agenda: corta, con lo que le interesa si lo dijo. */
export function followupNote(site: string, p: IntakePayload): string {
  return [`Formulario web · ${site}`, p.interest].filter(Boolean).join(' · ');
}

/** Etiqueta en minúsculas, sin acentos ni signos: "Dirección del negocio" → "direccion del negocio". */
function labelKey(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
const ADDRESS_LABEL = /\b(address|direccion|domicilio|street|calle)\b/;
const NOT_ADDRESS = /\b(email|e mail|mail|correo|ip|web|url|website)\b/;
const ADDRESS_PARTS = [/\b(city|ciudad|town)\b/, /\b(state|estado|province|provincia)\b/, /\b(zip|zipcode|postal|codigo postal|cp)\b/];

/**
 * Dirección del contacto a partir de las preguntas propias del formulario ("Address",
 * "Dirección del negocio"…), con ciudad, estado y código postal si vienen aparte. Vacío si
 * el formulario no la pide. Lo que llegó se guarda igual en `origin.fields`.
 */
export function addressOf(fields: readonly IntakeField[]): string {
  const main = fields.find((f) => ADDRESS_LABEL.test(labelKey(f.label)) && !NOT_ADDRESS.test(labelKey(f.label)));
  if (!main) return '';
  const parts = [main.value.trim()];
  for (const re of ADDRESS_PARTS) {
    const f = fields.find((x) => x !== main && re.test(labelKey(x.label)) && !ADDRESS_LABEL.test(labelKey(x.label)));
    if (f?.value.trim() && !parts[0].toLowerCase().includes(f.value.trim().toLowerCase())) parts.push(f.value.trim());
  }
  return parts.filter(Boolean).join(', ').replace(/\s+/g, ' ').slice(0, 500);
}
