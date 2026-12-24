import { FollowUp } from './models';

/**
 * Hora ocupada: una acción ocupa su tramo de 15 minutos (como en la rejilla de la Semana). No se impide
 * poner dos a la misma hora (en los CRM una llamada es una tarea, no una cita que bloquea la agenda, y los
 * negocios de la web entran con su llamada para ya): se avisa y se ofrece el siguiente hueco libre.
 */
export const CLASH_MINUTES = 15;

/** Hasta dónde se busca un hueco libre: un día entero de tramos. */
const SEARCH_SLOTS = (24 * 60) / CLASH_MINUTES;

const MIN = 60_000;

/** Las acciones pendientes del mismo responsable a menos de 15 min de `at` (sin la que se mueve), por hora. */
export function clashesAt(
  at: Date,
  pending: readonly FollowUp[],
  assigneeId: string,
  excludeId?: string | null,
): FollowUp[] {
  const t = at.getTime();
  return pending
    .filter(
      (f) =>
        f.status === 'pending' &&
        f.assigneeId === assigneeId &&
        f.id !== excludeId &&
        Math.abs(f.dueAt.getTime() - t) < CLASH_MINUTES * MIN,
    )
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
}

/**
 * El siguiente hueco libre después de `at`: el primer cuarto de hora (:00, :15, :30, :45) posterior sin
 * ninguna acción a menos de 15 min. `null` si no hay ninguno en las 24 h siguientes.
 */
export function nextFreeSlot(
  at: Date,
  pending: readonly FollowUp[],
  assigneeId: string,
  excludeId?: string | null,
): Date | null {
  const step = CLASH_MINUTES * MIN;
  let slot = Math.floor(at.getTime() / step) * step + step;
  for (let i = 0; i < SEARCH_SLOTS; i++, slot += step) {
    const d = new Date(slot);
    if (!clashesAt(d, pending, assigneeId, excludeId).length) return d;
  }
  return null;
}

/** Lo que se dice de una hora ocupada: con quién choca y el hueco que se propone. */
export interface Clash {
  /** Las que ya están a esa hora, la más temprana primero. */
  with: FollowUp[];
  /** Siguiente hueco libre (null si el día está lleno). */
  next: Date | null;
}

export function clashOf(
  at: Date,
  pending: readonly FollowUp[],
  assigneeId: string,
  excludeId?: string | null,
): Clash | null {
  const found = clashesAt(at, pending, assigneeId, excludeId);
  return found.length ? { with: found, next: nextFreeSlot(at, pending, assigneeId, excludeId) } : null;
}
