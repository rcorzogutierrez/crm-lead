import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { defineSecret, defineString } from 'firebase-functions/params';
import { onRequest } from 'firebase-functions/v2/https';
import { AccessRequest, accessEmail, requestPage, salesPayload, validateAccessRequest } from './access-core.js';
import { markRequestInSales, saveAccessRequest, salesTarget, tenantsUsing } from './access.js';
import { IntakeForm, parseToken, validatePayload } from './intake-core.js';
import { noticeAddresses, noticeEmail, noticeRecipients } from './notify-core.js';
import { sendWithResend } from './notify.js';
import { HttpError, NoticeContext, processIntake, processSalesRequest, recordRejection } from './process.js';

initializeApp();

/** Clave de la API de Resend (Secret Manager: `firebase functions:secrets:set RESEND_API_KEY`). */
const resendKey = defineSecret('RESEND_API_KEY');
/** Remitente de los avisos, de un dominio verificado en Resend (`functions/.env`). */
const notifyFrom = defineString('NOTIFY_FROM', { default: 'CRM Lead <onboarding@resend.dev>' });
/** Dirección de la app, para el enlace al negocio (`functions/.env`). */
const appUrl = defineString('APP_URL', { default: 'https://app.crmlead.app' });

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
    // Para anotar un rechazo en la clave de su sitio, si el envío trae una clave válida.
    const token = parseToken(req.get('authorization'));
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'method');
      if (!req.is('application/json')) throw new HttpError(415, 'content-type');
      if ((req.rawBody?.length ?? 0) > MAX_BODY) throw new HttpError(413, 'too-large');
      if (!token) throw new HttpError(401, 'token');
      const valid = validatePayload(req.body);
      if (!valid.ok) throw new HttpError(400, `invalid:${valid.error}`);

      const { notice, ...out } = await processIntake(getFirestore(), token.tenantId, token.keyId, token.secret, valid.data);
      // El lead ya está guardado: si el aviso falla, se anota y el sitio recibe su respuesta igual.
      if (notice) await notify(token.tenantId, out.id, out.leadId, notice, valid.data);
      res.status(out.duplicate ? 200 : 201).json({ ok: true, ...out });
    } catch (e) {
      const where = token ? { tenantId: token.tenantId, keyId: token.keyId } : {};
      if (e instanceof HttpError) {
        // Todo rechazo queda en el log; si trae una clave buena, también en Ajustes → Sitios web,
        // porque ese lead no entró y nadie del CRM mira el log.
        const shown = token && e.status !== 401 && e.status !== 405
          ? await recordRejection(getFirestore(), token.tenantId, token.keyId, token.secret, e.code)
          : false;
        logger.warn('intake rechazado', { status: e.status, code: e.code, shown, ...where });
        res.status(e.status).json({ ok: false, error: e.code });
        return;
      }
      logger.error('intake falló', { ...where, error: e instanceof Error ? e.stack ?? e.message : String(e) });
      if (token) await recordRejection(getFirestore(), token.tenantId, token.keyId, token.secret, 'internal');
      res.status(500).json({ ok: false, error: 'internal' });
    }
  },
);

/** Emails de los super-admins (`platformAdmins`): el campo `email` o, si no lo tiene, el de su cuenta. */
async function platformEmails(): Promise<string[]> {
  const snap = await getFirestore().collection('platformAdmins').get();
  const emails = await Promise.all(
    snap.docs.map(async (d) => {
      const own = d.get('email');
      if (typeof own === 'string' && own) return own;
      return (await getAuth().getUser(d.id).catch(() => null))?.email ?? '';
    }),
  );
  return emails.filter(Boolean);
}

/**
 * Aviso por email del lead recién entrado: al responsable del negocio y a los correos que el
 * admin añadió al sitio (Ajustes → Sitios web), con copia oculta al super-admin de la
 * plataforma, que recibe los de todas las empresas. Nunca lanza: un fallo solo queda en el log.
 */
async function notify(tenantId: string, entryId: string, leadId: string, n: NoticeContext, form: IntakeForm): Promise<void> {
  try {
    const apiKey = resendKey.value();
    if (!apiKey) {
      logger.error('aviso por email no enviado: falta RESEND_API_KEY', { tenantId, entryId });
      return;
    }
    const [member, platform] = await Promise.all([
      getFirestore().doc(`tenants/${tenantId}/members/${n.assigneeId}`).get(),
      // Sin la lista de super-admins el aviso sale igual, sin su copia oculta, y queda anotado.
      platformEmails().catch((e) => {
        logger.error('aviso por email sin copia a la plataforma', { tenantId, entryId, error: String(e) });
        return [] as string[];
      }),
    ]);
    const { to, bcc } = noticeAddresses(noticeRecipients(member.get('email'), n.notifyAssignee, n.notifyEmails), platform);
    if (!to.length) {
      logger.info('aviso por email sin destinatarios', { tenantId, entryId });
      return;
    }
    const mail = noticeEmail({
      form,
      site: n.site,
      company: n.company,
      assigneeName: String(member.get('displayName') || member.get('email') || 'un admin'),
      merged: n.merged,
      leadUrl: `${appUrl.value().replace(/\/+$/, '')}/leads/${encodeURIComponent(leadId)}`,
    });
    await sendWithResend(apiKey, notifyFrom.value(), to, bcc, mail, `intake-${tenantId}-${entryId}`);
  } catch (e) {
    logger.error('aviso por email falló', { tenantId, entryId, error: String(e) });
  }
}

/** Orígenes desde los que se acepta una solicitud: la landing, la app en sus dominios y `ng serve`. */
function allowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  const app = appUrl.value().replace(/\/+$/, '');
  return (
    origin === app ||
    origin === 'https://app.crmlead.app' ||
    origin === 'https://crmlead.app' ||
    origin === 'https://www.crmlead.app' ||
    /^https:\/\/crmlead-site\.(web\.app|firebaseapp\.com)$/.test(origin) ||
    /^https:\/\/crm-lead-follow-up\.(web\.app|firebaseapp\.com)$/.test(origin) ||
    /^http:\/\/localhost(:\d+)?$/.test(origin)
  );
}

/**
 * Solicitud de contacto de CRM Lead: «Hablemos» de la landing y «Solicitar acceso» del login
 * (`POST /api/access-request`, ruta de Hosting en los dos sitios). Nombre y un email o teléfono;
 * empresa y mensaje, opcionales. Sin cuenta. Contra el spam: trampa invisible y tiempo mínimo
 * de rellenado (a un bot se le responde "ok" sin guardar), cuerpo pequeño, solo desde la landing
 * o la app, 20 por hora en toda la plataforma. Queda en `accessRequests` y, si el super-admin
 * eligió su empresa de ventas (`platformMeta/sales`), entra allí como un negocio más (contacto,
 * negocio, llamada o email para ahora) con el aviso de siempre de los formularios web. Si no hay
 * empresa de ventas, o falla al crear el negocio, sigue como antes: pendiente en Avisos y un email
 * a los super-admins (como mucho uno al día por persona).
 */
export const accessRequest = onRequest(
  { region: 'us-central1', memory: '256MiB', maxInstances: 2, timeoutSeconds: 20, secrets: [resendKey] },
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      if (req.method !== 'POST') throw new HttpError(405, 'method');
      if (!req.is('application/json')) throw new HttpError(415, 'content-type');
      if ((req.rawBody?.length ?? 0) > 4 * 1024) throw new HttpError(413, 'too-large');
      if (!allowedOrigin(req.get('origin'))) throw new HttpError(403, 'origin');
      const valid = validateAccessRequest(req.body);
      if (!valid.ok) throw new HttpError(400, `invalid:${valid.error}`);
      if ('spam' in valid) {
        logger.info('solicitud de acceso descartada como spam');
        res.status(201).json({ ok: true });
        return;
      }
      const out = await saveAccessRequest(getFirestore(), valid.data);
      if (await toSales(valid.data, out.id, out.count)) {
        res.status(201).json({ ok: true });
        return;
      }
      if (out.notify) {
        try {
          const apiKey = resendKey.value();
          const to = await platformEmails();
          if (apiKey && to.length) {
            const inbox = `${appUrl.value().replace(/\/+$/, '')}/platform/inbox`;
            await sendWithResend(apiKey, notifyFrom.value(), to.slice(0, 5), [], accessEmail(valid.data, out.count, inbox), `access-${out.id}-${out.count}`);
          }
        } catch (e) {
          logger.error('aviso de solicitud de acceso falló', { id: out.id, error: String(e) });
        }
      }
      res.status(201).json({ ok: true });
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 429 || e.status === 403) logger.warn('solicitud de acceso rechazada', { code: e.code });
        res.status(e.status).json({ ok: false, error: e.code });
        return;
      }
      logger.error('solicitud de acceso falló', e);
      res.status(500).json({ ok: false, error: 'internal' });
    }
  },
);

/**
 * Mete la solicitud como negocio en la empresa de ventas, con la misma transacción que los
 * formularios web (sin secreto: la llamada es interna). Devuelve si entró; nunca lanza, así un
 * fallo deja la solicitud pendiente en Avisos y el email de siempre.
 */
async function toSales(r: AccessRequest, requestId: string, count: number): Promise<boolean> {
  const db = getFirestore();
  try {
    const target = await salesTarget(db);
    if (!target) return false;
    const uses = await tenantsUsing(db, r.email, target.tenantId).catch((e) => {
      logger.warn('no se pudo ver si ya usa CRM Lead', { error: String(e) });
      return [] as string[];
    });
    const valid = validatePayload(salesPayload(r, `req-${requestId}-${count}`, requestPage(r.from, appUrl.value()), uses));
    if (!valid.ok) {
      logger.error('solicitud no válida como negocio', { error: valid.error });
      return false;
    }
    const { notice, ...out } = await processSalesRequest(db, target.tenantId, target.keyId, valid.data);
    await markRequestInSales(db, requestId, target.tenantId, out.leadId);
    if (notice) await notify(target.tenantId, out.id, out.leadId, notice, valid.data);
    return true;
  } catch (e) {
    logger.error('la solicitud no entró como negocio', { error: e instanceof Error ? e.stack ?? e.message : String(e) });
    return false;
  }
}
