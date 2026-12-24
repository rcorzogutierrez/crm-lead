import { serverTimestamp } from 'firebase/firestore';
import { ActivityType, ContactChannel, Stage, stageMeta } from './models';

/**
 * Primer contacto: un negocio en «Nuevo» pasa solo a «Contactado» cuando se habla con el cliente
 * (llamada, WhatsApp, email o reunión hechos), como el estado del lead que actualizan los CRM al
 * registrar la primera actividad. Una tarea o una nota no es hablar con nadie, y «No contestó» tampoco
 * (no pasa por aquí).
 */
export function advancesOnContact(stage: Stage | null | undefined, channel: ContactChannel | ActivityType): boolean {
  return stage === 'new' && ['call', 'whatsapp', 'email', 'meeting'].includes(channel);
}

/** Actividad `stage` que deja ese paso en el historial, como cualquier cambio de etapa (va en el mismo lote). */
export function firstContactActivity(uid: string | null) {
  return {
    type: 'stage',
    from: 'new',
    to: 'contacted',
    body: `${stageMeta('new').label} → ${stageMeta('contacted').label}`,
    createdBy: uid,
    createdAt: serverTimestamp(),
  };
}
