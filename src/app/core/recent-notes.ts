import { Activity, ActivityType } from './models';

/** Lo que se anota a mano o al hacer una acción: lo que el vendedor quiere releer antes de volver a llamar. */
const NOTE_TYPES: ActivityType[] = ['note', 'call', 'whatsapp', 'email', 'meeting'];

/** Cuántas entradas se piden del historial para encontrar las últimas notas (se saltan etapas, precios…). */
export const RECENT_SCAN = 10;

/**
 * Las últimas notas de un negocio, de la más reciente a la más antigua: entradas con texto de una nota,
 * llamada, WhatsApp, email o reunión. Se salta «No contestó» (la fila ya dice «No contesta ×N») y lo que
 * escribe la app sola (etapas, alta, precio, facturas). `list` llega ordenado por fecha, la más nueva primero.
 */
export function recentNotes(list: readonly Activity[], max = 3): Activity[] {
  return list
    .filter((a) => NOTE_TYPES.includes(a.type) && !a.result && a.body.trim() !== '')
    .slice(0, max);
}
