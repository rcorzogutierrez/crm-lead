import { escapeHtml, type NoticeEmail } from './notify-core.js';
import { formatPhone, normalizePhone } from './phone.js';

/**
 * Solicitudes de contacto de CRM Lead: «Hablemos» de la landing (crmlead.app) y «Solicitar acceso»
 * del login. Es un solo formulario corto: nombre y un email o un teléfono; empresa y mensaje,
 * opcionales. Si la plataforma tiene elegida su empresa de ventas (`platformMeta/sales`), cada
 * solicitud entra allí como negocio (`index.ts`); si no, le llega el aviso al super-admin.
 * Lógica pura (validar, filtrar spam, limitar, armar el email), probada en `access-core.spec.ts`;
 * `index.ts` la usa en la función `accessRequest` (`POST /api/access-request`).
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HAS_URL = /(https?:\/\/|www\.)/i;
const URLS = /(https?:\/\/|www\.)/gi;

/** Tiempo mínimo entre abrir el formulario y enviarlo: menos es un bot que lo rellena solo. */
export const MIN_FILL_MS = 3000;
/** Solicitudes aceptadas por hora en toda la plataforma (además del límite por email). */
export const ACCESS_LIMIT = 20;
export const ACCESS_WINDOW_MS = 60 * 60_000;
/** Un mismo email que vuelve a pedir dentro de este plazo no genera otro aviso. */
export const REPEAT_QUIET_MS = 24 * 60 * 60_000;

export const LIMITS = { name: 120, company: 160, email: 160, phone: 40, message: 1000 } as const;

/** Desde dónde se mandó: la sección «Hablemos» de la landing o «Solicitar acceso» del login. */
export type AccessFrom = 'landing' | 'login';

export interface AccessRequest {
  name: string;
  company: string;
  /** Email o teléfono: al menos uno de los dos. */
  email: string;
  phone: string;
  message: string;
  lang: 'es' | 'en';
  from: AccessFrom;
}

export type AccessCheck =
  | { ok: true; data: AccessRequest }
  /** Parece un bot: se responde como si hubiera ido bien, sin guardar ni avisar. */
  | { ok: true; spam: true }
  | { ok: false; error: string };

function text(raw: unknown, max: number, multiline = false): string | null {
  if (raw === undefined || raw === null) return '';
  if (typeof raw !== 'string') return null;
  let v = raw.replace(/\r\n?/g, '\n');
  v = multiline ? v.replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : v.replace(/\s+/g, ' ').trim();
  return v.length > max ? null : v;
}

/**
 * Valida el cuerpo. Obligatorios: el nombre y un email o un teléfono (lo que prefiera la persona);
 * empresa y mensaje son opcionales. `website` es una trampa invisible para bots (una persona la deja vacía) y
 * `elapsedMs` el tiempo que tardó en rellenarlo.
 */
export function validateAccessRequest(body: unknown): AccessCheck {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'body' };
  const b = body as Record<string, unknown>;

  if (typeof b['website'] === 'string' && b['website'].trim()) return { ok: true, spam: true };
  const elapsed = typeof b['elapsedMs'] === 'number' ? b['elapsedMs'] : 0;
  if (!(elapsed >= MIN_FILL_MS)) return { ok: true, spam: true };

  const name = text(b['name'], LIMITS.name);
  const company = text(b['company'], LIMITS.company);
  const email = text(b['email'], LIMITS.email)?.toLowerCase() ?? null;
  const rawPhone = text(b['phone'], LIMITS.phone);
  const message = text(b['message'], LIMITS.message, true);
  if (name === null || !name) return { ok: false, error: 'name' };
  if (company === null) return { ok: false, error: 'company' };
  if (email === null || (email && !EMAIL.test(email))) return { ok: false, error: 'email' };
  if (rawPhone === null || (rawPhone && !/^[\d\s()+.\-]{6,}$/.test(rawPhone))) return { ok: false, error: 'phone' };
  // En E.164, como lo guarda la app: así se reconoce a quien vuelve a escribir con el mismo número.
  const phone = rawPhone ? normalizePhone(rawPhone) : '';
  if (!email && !phone) return { ok: false, error: 'contact' };
  if (message === null) return { ok: false, error: 'message' };

  // Enlaces en el nombre o la empresa, o un mensaje lleno de ellos: publicidad.
  if (HAS_URL.test(name) || HAS_URL.test(company)) return { ok: true, spam: true };
  if ((message.match(URLS) ?? []).length > 2) return { ok: true, spam: true };

  const lang = b['lang'] === 'en' ? 'en' : 'es';
  const from: AccessFrom = b['from'] === 'landing' ? 'landing' : 'login';
  return { ok: true, data: { name, company, email, phone, message, lang, from } };
}

/** Ventana fija para toda la plataforma: si se acepta y cómo queda el contador. */
export function accessWindow(
  now: number,
  windowStart: number | null,
  windowCount: number,
): { allowed: boolean; windowStart: number; windowCount: number } {
  if (windowStart === null || now - windowStart >= ACCESS_WINDOW_MS || now < windowStart) {
    return { allowed: true, windowStart: now, windowCount: 1 };
  }
  if (windowCount >= ACCESS_LIMIT) return { allowed: false, windowStart, windowCount };
  return { allowed: true, windowStart, windowCount: windowCount + 1 };
}

/** ¿Avisar otra vez? Solo si es nueva, ya se atendió, o la anterior fue hace más de un día. */
export function shouldNotify(prev: { status?: unknown; lastAt?: number | null } | null, now: number): boolean {
  if (!prev) return true;
  if (prev.status !== 'new') return true;
  return prev.lastAt == null || now - prev.lastAt >= REPEAT_QUIET_MS;
}

/** El aviso por email al super-admin, con un enlace a sus Avisos. Responder le escribe a quien pidió. */
export function accessEmail(r: AccessRequest, count: number, inboxUrl: string): NoticeEmail {
  const subject = `Solicitud de contacto: ${[r.name, r.company].filter(Boolean).join(' · ')}`.replace(/\s+/g, ' ').slice(0, 150);
  const where = r.from === 'landing' ? 'desde la landing' : 'desde la página de entrar';
  const lead =
    count > 1
      ? `Volvió a escribir a CRM Lead ${where} (${count} veces).`
      : `Escribió a CRM Lead ${where}.`;
  const rows: { label: string; value: string; href?: string }[] = [];
  if (r.company) rows.push({ label: 'Empresa', value: r.company });
  if (r.email) rows.push({ label: 'Email', value: r.email, href: `mailto:${r.email}` });
  if (r.phone) rows.push({ label: 'Teléfono', value: formatPhone(r.phone), href: `tel:${r.phone.replace(/[^\d+]/g, '')}` });
  if (r.message) rows.push({ label: 'Para qué', value: r.message });
  rows.push({ label: 'Idioma', value: r.lang === 'en' ? 'Inglés' : 'Español' });
  const foot = r.email
    ? `Si respondes a este correo, le escribes a ${r.name}. Para darle acceso, crea su empresa en Plataforma con su email como admin.`
    : `${r.name} no dejó email: llámale al teléfono de arriba. Para darle acceso, crea su empresa en Plataforma con su email como admin.`;

  const textBody = [r.name, lead, '', ...rows.map((x) => `${x.label}: ${x.value}`), '', `Ver solicitudes: ${inboxUrl}`, '', foot].join(
    '\n',
  );

  const e = escapeHtml;
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;";
  const rowHtml = rows
    .map((x) => {
      const value = e(x.value).replace(/\n/g, '<br>');
      const shown = x.href ? `<a href="${e(x.href)}" style="color:#484dd2;text-decoration:none;">${value}</a>` : value;
      return (
        `<tr><td style="padding:6px 12px 6px 0;color:#4f5661;font-size:13px;vertical-align:top;white-space:nowrap;">${e(x.label)}</td>` +
        `<td style="padding:6px 0;color:#161b24;font-size:15px;vertical-align:top;overflow-wrap:anywhere;word-break:break-word;">${shown}</td></tr>`
      );
    })
    .join('');
  const html =
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">` +
    `<title>${e(subject)}</title></head>` +
    `<body style="margin:0;padding:24px 12px;background:#f8f9fb;${font}">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border:1px solid #e2e5e9;border-radius:8px;text-align:left;">` +
    `<tr><td style="padding:24px 24px 8px;">` +
    `<h1 style="margin:0;color:#161b24;font-size:22px;line-height:1.25;">${e(r.name)}</h1>` +
    `<p style="margin:8px 0 0;color:#4f5661;font-size:15px;line-height:1.45;">${e(lead)}</p>` +
    `</td></tr>` +
    `<tr><td style="padding:12px 24px;"><table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rowHtml}</table></td></tr>` +
    `<tr><td style="padding:8px 24px 24px;">` +
    `<a href="${e(inboxUrl)}" style="display:inline-block;padding:12px 20px;background:#484dd2;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">Ver solicitudes</a>` +
    `</td></tr></table>` +
    `<p style="max-width:560px;margin:12px auto 0;color:#666c78;font-size:12px;line-height:1.5;text-align:left;">${e(foot)}</p>` +
    `</td></tr></table>` +
    `</body></html>`;

  return { subject, text: textBody, html, replyTo: r.email || null };
}

/** Página que se anota como origen del negocio, según desde dónde escribió. */
export function requestPage(from: AccessFrom, appUrl: string): string {
  return from === 'landing' ? 'https://crmlead.app/' : `${appUrl.replace(/\/+$/, '')}/login`;
}

/**
 * El formulario que entra como negocio en la empresa de ventas (mismo formato que `/api/intake`).
 * `uses` son las empresas donde ya tiene cuenta con ese email: puede ser soporte o querer más
 * usuarios, y conviene saberlo antes de llamar. `submissionId` hace idempotente el reintento.
 */
export function salesPayload(r: AccessRequest, submissionId: string, page: string, uses: readonly string[]): Record<string, unknown> {
  const fields: Record<string, string> = {
    Origen: r.from === 'landing' ? 'Landing' : 'Login',
    Idioma: r.lang === 'en' ? 'Inglés' : 'Español',
  };
  if (uses.length) fields['Ya usa CRM Lead'] = uses.slice(0, 5).join(', ');
  return {
    submissionId,
    name: r.name,
    email: r.email,
    phone: r.phone,
    company: r.company,
    message: r.message,
    page,
    fields,
  };
}
