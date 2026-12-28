import { DocumentReference, FieldValue, Firestore, Timestamp } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { IntakeForm, addressOf, createdNote, followupNote, pickAssignee, rateWindow, repeatNote, secretMatches } from './intake-core.js';

/** Versión del resumen del contacto (igual que `STATS_VERSION` en `src/app/core/contact-stats.ts`). */
const STATS_VERSION = 1;
/** Etapas cerradas: un negocio así no cuenta como abierto. */
const CLOSED = new Set(['won', 'lost']);

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export interface Outcome {
  id: string;
  leadId: string;
  duplicate: boolean;
  /** Lo que hace falta para el aviso por email (solo si el envío es nuevo; no va en la respuesta). */
  notice?: NoticeContext;
}

/** Datos del aviso por email, leídos en la transacción: se envía después, fuera de ella. */
export interface NoticeContext {
  assigneeId: string;
  company: string;
  site: string;
  merged: boolean;
  notifyAssignee: unknown;
  notifyEmails: unknown;
}

/**
 * Procesa un formulario ya validado en una sola transacción: comprueba la clave y el límite,
 * guarda la entrada y crea (o actualiza) contacto, negocio, actividad y próxima acción.
 */
export function processIntake(db: Firestore, tenantId: string, keyId: string, secret: string, p: IntakeForm): Promise<Outcome> {
  return run(db, tenantId, keyId, secret, p);
}

/**
 * Lo mismo para una solicitud de contacto de CRM Lead (landing o login), que entra en la empresa
 * de ventas de la plataforma por su sitio (`platformMeta/sales`). No lleva secreto: la manda la
 * propia función `accessRequest`, que ya filtró bots y límites; la página pública nunca ve la clave.
 */
export function processSalesRequest(db: Firestore, tenantId: string, keyId: string, p: IntakeForm): Promise<Outcome> {
  return run(db, tenantId, keyId, null, p);
}

/** `secret` null: llamada interna de confianza (sin comprobar el secreto de la clave). */
async function run(db: Firestore, tenantId: string, keyId: string, secret: string | null, p: IntakeForm): Promise<Outcome> {
  const base = db.collection('tenants').doc(tenantId);
  const keyRef = base.collection('intakeKeys').doc(keyId);
  // El id lleva la clave delante: un sitio no puede tocar el envío de otro.
  const intakeRef = base.collection('intake').doc(`${keyId}_${p.submissionId || randomUUID()}`);
  // Si el formulario pide la dirección ("Address", "Dirección"…), va también al contacto.
  const address = addressOf(p.fields);

  return db.runTransaction(async (tx) => {
    // --- Lecturas (todas antes de escribir) ---
    const [tenantSnap, keySnap, intakeSnap] = await Promise.all([tx.get(base), tx.get(keyRef), tx.get(intakeRef)]);
    const key = keySnap.data();
    // Mismo error para empresa o clave inexistente, desactivada o secreto incorrecto: no damos pistas.
    if (!tenantSnap.exists || tenantSnap.get('active') !== true || !key || key['active'] !== true) {
      throw new HttpError(401, 'token');
    }
    if (secret !== null && !secretMatches(secret, key['secretHash'])) throw new HttpError(401, 'token');

    // Reintento del mismo envío: devolvemos lo que ya se creó.
    if (intakeSnap.exists) {
      return { id: intakeRef.id, leadId: intakeSnap.get('leadId') ?? '', duplicate: true };
    }

    const now = Date.now();
    const start = key['windowStart'] instanceof Timestamp ? key['windowStart'].toMillis() : null;
    const rate = rateWindow(now, start, typeof key['windowCount'] === 'number' ? key['windowCount'] : 0);
    if (!rate.allowed) throw new HttpError(429, 'rate-limit');

    // Contacto existente: por email y, si no, por cualquiera de sus teléfonos (ya normalizado, como lo guarda la app).
    const contacts = base.collection('contacts');
    let contactSnap = p.email ? (await tx.get(contacts.where('email', '==', p.email).limit(1))).docs[0] : undefined;
    if (!contactSnap && p.phone) contactSnap = (await tx.get(contacts.where('phone', '==', p.phone).limit(1))).docs[0];
    // Otro de sus teléfonos (la app guarda los demás en `otherPhones`).
    if (!contactSnap && p.phone) contactSnap = (await tx.get(contacts.where('otherPhones', 'array-contains', p.phone).limit(1))).docs[0];
    // O el de una de sus personas (la app copia sus teléfonos en `peoplePhones`).
    if (!contactSnap && p.phone) contactSnap = (await tx.get(contacts.where('peoplePhones', 'array-contains', p.phone).limit(1))).docs[0];

    const members = base.collection('members');
    const candidates = [contactSnap?.get('assigneeId'), key['assigneeId']].filter(
      (uid): uid is string => typeof uid === 'string' && uid.length > 0,
    );
    const [candidateSnaps, adminsSnap] = await Promise.all([
      Promise.all(candidates.map((uid) => tx.get(members.doc(uid)))),
      tx.get(members.where('role', '==', 'admin').where('active', '==', true)),
    ]);
    const active = new Set(candidateSnaps.filter((s) => s.get('active') === true).map((s) => s.id));
    let assigneeId = pickAssignee(
      (contactSnap?.get('assigneeId') as string | undefined) ?? null,
      (key['assigneeId'] as string | undefined) || null,
      adminsSnap.docs.map((d) => d.id),
      (uid) => active.has(uid),
    );
    // Nadie de la empresa con acceso todavía (su admin no ha entrado): el negocio no se pierde,
    // va al super-admin que creó la empresa, que entra en ella como admin de la plataforma.
    // Si ya estaba y el admin de la empresa le quitó el acceso, se respeta (503).
    let joinOwner: Record<string, unknown> | null = null;
    if (!assigneeId) {
      const owner = tenantSnap.get('createdBy');
      if (typeof owner === 'string' && owner) {
        const [ownerAdmin, ownerMember] = await Promise.all([
          tx.get(db.collection('platformAdmins').doc(owner)),
          tx.get(members.doc(owner)),
        ]);
        if (ownerAdmin.exists && !ownerMember.exists) {
          assigneeId = owner;
          const email = String(ownerAdmin.get('email') ?? '');
          joinOwner = {
            uid: owner,
            email,
            displayName: String(ownerAdmin.get('displayName') ?? email),
            photoURL: null,
            role: 'admin',
            active: true,
            platform: true,
            createdAt: FieldValue.serverTimestamp(),
          };
        }
      }
    }
    if (!assigneeId) throw new HttpError(503, 'no-assignee');

    // Si ya tiene un negocio abierto con ese vendedor, no abrimos otro.
    const openLead = contactSnap
      ? (
          await tx.get(
            base.collection('leads').where('contactId', '==', contactSnap.id).where('assigneeId', '==', assigneeId),
          )
        ).docs.find((d) => !CLOSED.has(d.get('stage')))
      : undefined;

    // --- Escrituras ---
    if (joinOwner) tx.set(members.doc(assigneeId), joinOwner);
    const site = typeof key['name'] === 'string' && key['name'] ? key['name'] : keyId;
    const stamp = FieldValue.serverTimestamp();
    const nowTs = Timestamp.fromMillis(now);
    const origin = {
      keyId,
      site,
      page: p.page,
      interest: p.interest,
      message: p.message,
      fields: p.fields,
      utmSource: p.utmSource,
      utmMedium: p.utmMedium,
      utmCampaign: p.utmCampaign,
    };

    let leadRef: DocumentReference;
    let contactId: string;
    if (openLead) {
      leadRef = openLead.ref;
      contactId = contactSnap!.id;
      const next = openLead.get('nextFollowUpAt');
      tx.update(leadRef, {
        nextFollowUpAt: next instanceof Timestamp && next.toMillis() <= now ? next : nowTs,
        updatedAt: stamp,
      });
      tx.set(leadRef.collection('activities').doc(), {
        type: 'note',
        body: repeatNote(site, p),
        createdBy: assigneeId,
        createdAt: stamp,
      });
    } else {
      leadRef = base.collection('leads').doc();
      if (contactSnap) {
        contactId = contactSnap.id;
        // Un negocio nuevo reactiva al contacto si estaba archivado.
        tx.update(contactSnap.ref, {
          [`openBy.${assigneeId}`]: FieldValue.increment(1),
          archived: false,
          archivedAt: null,
          // Si venía de un listado, ya no está por completar ni por llamar: escribió él.
          toComplete: false,
          toCall: false,
          // La dirección del formulario solo rellena un hueco: nunca cambia la que ya tenía.
          ...(address && !String(contactSnap.get('address') ?? '').trim() ? { address } : {}),
          updatedAt: stamp,
        });
      } else {
        const ref = contacts.doc();
        contactId = ref.id;
        tx.set(ref, {
          statsV: STATS_VERSION,
          wonCount: 0,
          wonTotal: 0,
          firstWonAt: null,
          openBy: { [assigneeId]: 1 },
          name: p.name,
          company: p.company,
          email: p.email,
          phone: p.phone,
          address,
          assigneeId,
          notes: '',
          createdBy: assigneeId,
          createdAt: stamp,
          updatedAt: stamp,
        });
      }
      tx.set(leadRef, {
        name: p.name,
        company: p.company,
        email: p.email,
        phone: p.phone,
        source: 'web',
        stage: 'new',
        assigneeId,
        notes: p.message,
        detail: p.interest,
        contactId,
        serviceId: null,
        serviceName: '',
        quantity: 1,
        unitPrice: 0,
        tier: 'bronze',
        tierPct: 0,
        extras: [],
        value: 0,
        priceAck: null,
        lostReason: '',
        lostCode: null,
        nextFollowUpAt: nowTs,
        lastContactAt: null,
        wonAt: null,
        origin,
        intakeId: intakeRef.id,
        createdBy: assigneeId,
        createdAt: stamp,
        updatedAt: stamp,
      });
      tx.set(leadRef.collection('activities').doc(), {
        type: 'created',
        body: createdNote(site, p),
        createdBy: assigneeId,
        createdAt: stamp,
      });
    }

    tx.set(base.collection('followups').doc(), {
      leadId: leadRef.id,
      leadName: openLead?.get('name') ?? p.name,
      company: openLead?.get('company') ?? p.company,
      assigneeId,
      dueAt: nowTs,
      // Sin teléfono no hay a quién llamar: la tarea es escribirle.
      channel: p.phone ? 'call' : 'email',
      note: followupNote(site, p),
      status: 'pending',
      createdBy: assigneeId,
      createdAt: stamp,
    });

    tx.set(intakeRef, {
      ...p,
      keyId,
      site,
      status: 'processed',
      leadId: leadRef.id,
      contactId,
      assigneeId,
      merged: !!openLead,
      receivedAt: stamp,
    });

    tx.update(keyRef, {
      lastReceivedAt: stamp,
      receivedCount: FieldValue.increment(1),
      windowStart: Timestamp.fromMillis(rate.windowStart),
      windowCount: rate.windowCount,
    });

    return {
      id: intakeRef.id,
      leadId: leadRef.id,
      duplicate: false,
      notice: {
        assigneeId,
        company: String(tenantSnap.get('name') ?? ''),
        site,
        merged: !!openLead,
        notifyAssignee: key['notifyAssignee'],
        notifyEmails: key['notifyEmails'],
      },
    };
  });
}

/**
 * Anota en la clave que un envío se rechazó (`rejectedCount`, `lastRejectedAt`, `lastRejectedError`),
 * para que el admin lo vea en Ajustes → Sitios web: un formulario que cambió y deja de cuadrar
 * pierde leads sin que nadie del CRM se entere. Solo con el secreto correcto de una clave activa
 * (un desconocido no puede llenar el aviso). Nunca lanza: devuelve si lo anotó.
 */
export async function recordRejection(db: Firestore, tenantId: string, keyId: string, secret: string, code: string): Promise<boolean> {
  try {
    const keyRef = db.collection('tenants').doc(tenantId).collection('intakeKeys').doc(keyId);
    const key = (await keyRef.get()).data();
    if (!key || key['active'] !== true || !secretMatches(secret, key['secretHash'])) return false;
    await keyRef.update({
      rejectedCount: FieldValue.increment(1),
      lastRejectedAt: FieldValue.serverTimestamp(),
      lastRejectedError: code.slice(0, 60),
    });
    return true;
  } catch {
    return false;
  }
}
