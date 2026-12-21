import type { IntakeForm } from './intake-core.js';
import { formatPhone, telHref } from './phone.js';

/**
 * Aviso por email de un lead que entró por un sitio web (lógica pura, sin red): a quién se
 * manda y qué dice. `notify.ts` lo envía con Resend después de la transacción; se prueba en
 * `notify-core.spec.ts`.
 */

/** Correos adicionales por sitio (además del responsable del negocio). */
export const MAX_NOTIFY_EMAILS = 5;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Destinatarios del aviso: el responsable del negocio (si el sitio no lo apagó) y los correos
 * que el admin añadió al sitio, en minúsculas, sin repetir y solo los que parecen emails.
 */
export function noticeRecipients(
  assigneeEmail: string | null | undefined,
  notifyAssignee: unknown,
  notifyEmails: unknown,
): string[] {
  const out: string[] = [];
  const add = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const e = raw.trim().toLowerCase();
    if (e.length <= 160 && EMAIL.test(e) && !out.includes(e)) out.push(e);
  };
  // Sin el campo (sitios anteriores al aviso) también se avisa al responsable.
  if (notifyAssignee !== false) add(assigneeEmail);
  if (Array.isArray(notifyEmails)) notifyEmails.slice(0, MAX_NOTIFY_EMAILS).forEach(add);
  return out;
}

/**
 * Reparte el aviso: los destinatarios del sitio van en "Para" y el super-admin de la plataforma
 * siempre recibe copia oculta (no la ven los demás). Sin destinatarios del sitio, va a él.
 */
export function noticeAddresses(siteTo: string[], platform: readonly unknown[]): { to: string[]; bcc: string[] } {
  const extra = noticeRecipients(null, false, platform.slice(0, MAX_NOTIFY_EMAILS)).filter((e) => !siteTo.includes(e));
  return siteTo.length ? { to: siteTo, bcc: extra } : { to: extra, bcc: [] };
}

export interface NoticeInput {
  form: IntakeForm;
  /** Nombre del sitio (clave) por el que llegó. */
  site: string;
  /** Nombre de la empresa (tenant). */
  company: string;
  /** Nombre del responsable del negocio. */
  assigneeName: string;
  /** El contacto ya tenía un negocio abierto con ese vendedor: se sumó a él. */
  merged: boolean;
  /** Enlace directo al negocio en el CRM. */
  leadUrl: string;
}

export interface NoticeEmail {
  subject: string;
  text: string;
  html: string;
  /** Responder al aviso le escribe al lead, si dejó email. */
  replyTo: string | null;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Asunto sin saltos de línea y de largo razonable. */
function oneLine(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/** Filas "etiqueta: valor" del aviso, en el orden en que se leen al llamar. */
export function noticeRows(p: IntakeForm): { label: string; value: string; href?: string }[] {
  const rows: { label: string; value: string; href?: string }[] = [];
  if (p.phone) rows.push({ label: 'Teléfono', value: formatPhone(p.phone), href: telHref(p.phone) ?? undefined });
  if (p.email) rows.push({ label: 'Email', value: p.email, href: `mailto:${p.email}` });
  if (p.company) rows.push({ label: 'Empresa', value: p.company });
  if (p.interest) rows.push({ label: 'Le interesa', value: p.interest });
  if (p.message) rows.push({ label: 'Mensaje', value: p.message });
  for (const f of p.fields ?? []) rows.push({ label: f.label, value: f.value });
  if (p.page) rows.push({ label: 'Página', value: p.page });
  return rows;
}

export function noticeEmail(n: NoticeInput): NoticeEmail {
  const p = n.form;
  const who = p.company ? `${p.name} (${p.company})` : p.name;
  const subject = oneLine(
    n.merged ? `${who} volvió a escribir desde ${n.site}` : `Nuevo lead web: ${who} · ${n.site}`,
    150,
  );
  const lead = n.merged
    ? `Volvió a escribir por el formulario de ${n.site}. Se sumó a su negocio abierto con ${n.assigneeName}, con una llamada para ahora.`
    : `Llegó por el formulario de ${n.site}. Es un negocio nuevo de ${n.assigneeName}, con una llamada para ahora.`;
  const rows = noticeRows(p);
  const why = `CRM Lead · ${n.company}. Te llega por los avisos del sitio ${n.site} (Ajustes → Sitios web) o por ser admin de la plataforma.`;
  const reply = p.email ? `Si respondes a este correo, le escribes a ${p.name}.` : '';

  const text = [
    p.name,
    lead,
    '',
    ...rows.map((r) => `${r.label}: ${r.value}`),
    '',
    `Abrir el negocio: ${n.leadUrl}`,
    '',
    [reply, why].filter(Boolean).join(' '),
  ].join('\n');

  const e = escapeHtml;
  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;";
  const rowHtml = rows
    .map((r) => {
      const value = e(r.value).replace(/\n/g, '<br>');
      const shown = r.href ? `<a href="${e(r.href)}" style="color:#484dd2;text-decoration:none;">${value}</a>` : value;
      return (
        `<tr><td style="padding:6px 12px 6px 0;color:#4f5661;font-size:13px;vertical-align:top;white-space:nowrap;">${e(r.label)}</td>` +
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
    `<h1 style="margin:0;color:#161b24;font-size:22px;line-height:1.25;">${e(p.name)}</h1>` +
    `<p style="margin:8px 0 0;color:#4f5661;font-size:15px;line-height:1.45;">${e(lead)}</p>` +
    `</td></tr>` +
    `<tr><td style="padding:12px 24px;"><table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rowHtml}</table></td></tr>` +
    `<tr><td style="padding:8px 24px 24px;">` +
    `<a href="${e(n.leadUrl)}" style="display:inline-block;padding:12px 20px;background:#484dd2;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:6px;">Abrir el negocio</a>` +
    `</td></tr></table>` +
    `<p style="max-width:560px;margin:12px auto 0;color:#666c78;font-size:12px;line-height:1.5;text-align:left;">${e([reply, why].filter(Boolean).join(' '))}</p>` +
    `</td></tr></table>` +
    `</body></html>`;

  return { subject, text, html, replyTo: p.email || null };
}
