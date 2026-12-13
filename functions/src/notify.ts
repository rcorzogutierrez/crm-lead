import type { NoticeEmail } from './notify-core.js';

/** Tiempo máximo esperando a Resend: el sitio web está esperando la respuesta del formulario. */
const TIMEOUT_MS = 5000;

/**
 * Envía el aviso con la API de Resend. `idempotencyKey` (el id de la entrada) evita un segundo
 * email si el mismo envío se reintenta. Lanza un error si Resend no lo acepta.
 */
export async function sendWithResend(
  apiKey: string,
  from: string,
  to: string[],
  bcc: string[],
  mail: NoticeEmail,
  idempotencyKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const res = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey.slice(0, 256),
    },
    body: JSON.stringify({
      from,
      to,
      ...(bcc.length ? { bcc } : {}),
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      ...(mail.replyTo ? { reply_to: mail.replyTo } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`resend ${res.status}: ${body.slice(0, 300)}`);
  }
  const out = (await res.json().catch(() => ({}))) as { id?: string };
  return out.id ?? '';
}
