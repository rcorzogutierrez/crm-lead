import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineSecret, defineString } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { IntakeForm, parseToken, validatePayload } from './intake-core.js';
import { noticeEmail, noticeRecipients } from './notify-core.js';
import { sendWithResend } from './notify.js';
import { HttpError, NoticeContext, processIntake } from './process.js';

initializeApp();

/** Clave de la API de Resend (Secret Manager: `firebase functions:secrets:set RESEND_API_KEY`). */
const resendKey = defineSecret('RESEND_API_KEY');
/** Remitente de los avisos, de un dominio verificado en Resend (`functions/.env`). */
const notifyFrom = defineString('NOTIFY_FROM', { default: 'CRM Lead <onboarding@resend.dev>' });
/** Dirección de la app, para el enlace al negocio (`functions/.env`). */
const appUrl = defineString('APP_URL', { default: 'https://crm-lead-follow-up.web.app' });

/** Cuerpo máximo aceptado (bytes). */
const MAX_BODY = 16 * 1024;

/**
 * Entrada de leads desde sitios web: `POST /api/intake` (ruta de Hosting) con
 * `Authorization: Bearer <empresaId>.<claveId>.<secreto>` y el formulario en JSON.
 * La clave (`tenants/{t}/intakeKeys/{k}`, la crea el admin en Ajustes → Sitios web) decide la
 * empresa y el responsable por defecto. En una sola transacción guarda la entrada y crea
 * contacto, negocio, actividad y la próxima acción "Llamar" para ahora.
 */
export const intake = onRequest(
  { region: 'us-central1', memory: '256MiB', maxInstances: 5, timeoutSeconds: 30, secrets: [resendKey] },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'method');
      if (!req.is('application/json')) throw new HttpError(415, 'content-type');
      if ((req.rawBody?.length ?? 0) > MAX_BODY) throw new HttpError(413, 'too-large');
      const token = parseToken(req.get('authorization'));
      if (!token) throw new HttpError(401, 'token');
      const valid = validatePayload(req.body);
      if (!valid.ok) throw new HttpError(400, `invalid:${valid.error}`);

      const { notice, ...out } = await processIntake(getFirestore(), token.tenantId, token.keyId, token.secret, valid.data);
      // El lead ya está guardado: si el aviso falla, se anota y el sitio recibe su respuesta igual.
      if (notice) await notify(token.tenantId, out.id, out.leadId, notice, valid.data);
      res.status(out.duplicate ? 200 : 201).json({ ok: true, ...out });
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status >= 500 || e.status === 429) logger.warn('intake rechazado', { code: e.code });
        res.status(e.status).json({ ok: false, error: e.code });
        return;
      }
      logger.error('intake falló', e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  },
);

/**
 * Aviso por email del lead recién entrado: al responsable del negocio y a los correos que el
 * admin añadió al sitio (Ajustes → Sitios web). Nunca lanza: un fallo solo queda en el log.
 */
async function notify(tenantId: string, entryId: string, leadId: string, n: NoticeContext, form: IntakeForm): Promise<void> {
  try {
    const apiKey = resendKey.value();
    if (!apiKey) return;
    const member = await getFirestore().doc(`tenants/${tenantId}/members/${n.assigneeId}`).get();
    const to = noticeRecipients(member.get('email'), n.notifyAssignee, n.notifyEmails);
    if (!to.length) return;
    const mail = noticeEmail({
      form,
      site: n.site,
      company: n.company,
      assigneeName: String(member.get('displayName') || member.get('email') || 'un admin'),
      merged: n.merged,
      leadUrl: `${appUrl.value().replace(/\/+$/, '')}/leads/${encodeURIComponent(leadId)}`,
    });
    await sendWithResend(apiKey, notifyFrom.value(), to, mail, `intake-${tenantId}-${entryId}`);
  } catch (e) {
    logger.error('aviso por email falló', { tenantId, entryId, error: String(e) });
  }
}
