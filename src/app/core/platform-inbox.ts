import { addDays, startOfDay } from './dates';
import { PlatformLead } from './platform-stats';

/**
 * Avisos del super-admin (/platform/inbox): los negocios nuevos de todas las empresas, para no
 * perderse lo que entra en una mientras trabaja en otra. Funciones puras, probadas sin Firestore.
 */

/** Días hacia atrás que se muestran. */
export const INBOX_DAYS = 14;
/** Sin ninguna visita anterior, cuenta como nuevo lo de esta última semana. */
export const INBOX_FIRST_DAYS = 7;

export interface InboxItem {
  lead: PlatformLead;
  /** Llegó después de la última vez que abrió sus avisos. */
  unread: boolean;
}

export interface InboxDay {
  /** Inicio del día (local). */
  day: Date;
  items: InboxItem[];
}

/** Desde cuándo algo cuenta como nuevo: la última visita o, si no la hay, hace una semana. */
export function unreadSince(seenAt: Date | null, now: Date): Date {
  return seenAt ?? addDays(now, -INBOX_FIRST_DAYS);
}

/**
 * Negocios creados en los últimos `INBOX_DAYS` días, del más nuevo al más antiguo. Lo que creó
 * él mismo a mano no le avisa (ya lo sabe); lo que entra por la web, aunque se lo asignen a él, sí.
 */
export function inboxItems(leads: readonly PlatformLead[], me: string | null, seenAt: Date | null, now: Date): InboxItem[] {
  const from = startOfDay(addDays(now, -INBOX_DAYS + 1)).getTime();
  const since = unreadSince(seenAt, now).getTime();
  return leads
    .filter((l) => l.createdAt && l.createdAt.getTime() >= from && (l.source === 'web' || l.createdBy !== me))
    .sort((a, b) => b.createdAt!.getTime() - a.createdAt!.getTime())
    .map((lead) => ({ lead, unread: lead.createdAt!.getTime() > since }));
}

export function unreadCount(items: readonly InboxItem[]): number {
  return items.reduce((n, i) => n + (i.unread ? 1 : 0), 0);
}

/** Agrupa por día (ya vienen ordenados del más nuevo al más antiguo). */
export function byDay(items: readonly InboxItem[]): InboxDay[] {
  const out: InboxDay[] = [];
  for (const item of items) {
    const day = startOfDay(item.lead.createdAt!);
    const last = out.at(-1);
    if (last && last.day.getTime() === day.getTime()) last.items.push(item);
    else out.push({ day, items: [item] });
  }
  return out;
}
