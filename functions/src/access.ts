import { FieldValue, Firestore, Timestamp } from 'firebase-admin/firestore';
import { createHash } from 'node:crypto';
import { AccessRequest, accessWindow, shouldNotify } from './access-core.js';
import { HttpError } from './process.js';

export interface AccessOutcome {
  id: string;
  /** Veces que este email lo ha pedido (contando esta). */
  count: number;
  /** Hay que avisar al super-admin (no se avisa de una repetición dentro del mismo día). */
  notify: boolean;
}

/** Una solicitud por email: el id es su huella, así el email no queda en la ruta. */
export function accessId(email: string): string {
  return createHash('sha256').update(email.trim().toLowerCase()).digest('hex').slice(0, 32);
}

const ms = (v: unknown): number | null => (v instanceof Timestamp ? v.toMillis() : null);

/**
 * Guarda la solicitud en `accessRequests/{huella del email}` en una transacción, con el límite
 * de la plataforma (`platformMeta/accessRequests`). Pedirlo otra vez actualiza la misma ficha.
 */
export async function saveAccessRequest(db: Firestore, r: AccessRequest, now = Date.now()): Promise<AccessOutcome> {
  const metaRef = db.collection('platformMeta').doc('accessRequests');
  const ref = db.collection('accessRequests').doc(accessId(r.email));

  return db.runTransaction(async (tx) => {
    const [meta, prev] = await Promise.all([tx.get(metaRef), tx.get(ref)]);
    const rate = accessWindow(now, ms(meta.get('windowStart')), Number(meta.get('windowCount')) || 0);
    if (!rate.allowed) throw new HttpError(429, 'rate-limit');

    const before = prev.exists ? { status: prev.get('status'), lastAt: ms(prev.get('lastAt')) } : null;
    const notify = shouldNotify(before, now);
    const count = (Number(prev.get('count')) || 0) + 1;
    const at = Timestamp.fromMillis(now);

    tx.set(metaRef, { windowStart: Timestamp.fromMillis(rate.windowStart), windowCount: rate.windowCount });
    tx.set(ref, {
      ...r,
      status: 'new',
      count,
      createdAt: prev.exists ? (prev.get('createdAt') ?? at) : at,
      lastAt: at,
      // Si ya se había atendido y vuelve a pedir, vuelve a estar pendiente.
      handledAt: FieldValue.delete(),
      handledBy: FieldValue.delete(),
    }, { merge: true });
    return { id: ref.id, count, notify };
  });
}
