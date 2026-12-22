import { ContactChannel, FollowUp, Lead, ProspectAction, ProspectEntry, isSpam } from './models';
import { Range, inRange } from './reports';

/**
 * El trabajo de un vendedor en un periodo, como el informe de actividades de los CRM: qué hizo,
 * cuándo y con quién, contado por tipo y resultado. Funciones puras sobre tres fuentes:
 * - follow-ups hechos (por `completedAt`),
 * - negocios que creó (`createdBy`, sin el spam); con origen `list` son los "le interesa" de Por llamar,
 * - el registro de las colas del listado (`prospecting`): completados, no contesta, no me sirve.
 */

export type WorkKind = 'followup' | 'deal' | 'interested' | ProspectAction;

export interface WorkItem {
  id: string;
  kind: WorkKind;
  at: Date;
  by: string;
  /** Con quién: el negocio o el contacto. */
  name: string;
  /** Canal de un follow-up hecho. */
  channel?: ContactChannel;
  /** Lo que se apuntó al hacerlo (follow-ups). */
  note?: string;
  leadId?: string;
  contactId?: string;
}

export interface WorkSummary {
  /** Follow-ups hechos, y cuántos por canal (en el orden de los canales). */
  followups: number;
  byChannel: { channel: ContactChannel; count: number }[];
  /** Negocios nuevos, sin los "le interesa" (que van aparte). */
  deals: number;
  interested: number;
  noAnswer: number;
  discarded: number;
  completed: number;
  /** Todo lo anterior junto. */
  total: number;
}

const CHANNELS: readonly ContactChannel[] = ['call', 'whatsapp', 'email', 'meeting', 'task'];

/** Todo lo hecho en el rango, lo más reciente primero. `by` = solo lo de esa persona. */
export function workItems(
  src: { followups: FollowUp[]; leads: Lead[]; prospecting: ProspectEntry[] },
  range: Range,
  by?: string,
): WorkItem[] {
  const items: WorkItem[] = [];
  for (const f of src.followups) {
    if (f.status !== 'done' || !inRange(f.completedAt, range)) continue;
    items.push({
      id: `f-${f.id}`,
      kind: 'followup',
      at: f.completedAt!,
      by: f.assigneeId,
      name: f.company ? `${f.leadName} · ${f.company}` : f.leadName,
      channel: f.channel,
      note: f.outcome || undefined,
      leadId: f.leadId,
    });
  }
  for (const l of src.leads) {
    if (isSpam(l) || !inRange(l.createdAt, range)) continue;
    items.push({
      id: `l-${l.id}`,
      kind: l.source === 'list' ? 'interested' : 'deal',
      at: l.createdAt!,
      by: l.createdBy,
      name: l.company ? `${l.name} · ${l.company}` : l.name,
      leadId: l.id,
    });
  }
  for (const p of src.prospecting) {
    if (!inRange(p.at, range)) continue;
    items.push({ id: `p-${p.id}`, kind: p.action, at: p.at!, by: p.by, name: p.name, contactId: p.contactId });
  }
  return items.filter((x) => !by || x.by === by).sort((a, b) => b.at.getTime() - a.at.getTime());
}

export function workSummary(items: WorkItem[]): WorkSummary {
  const count = (k: WorkKind) => items.filter((x) => x.kind === k).length;
  const fus = items.filter((x) => x.kind === 'followup');
  const byChannel = CHANNELS.map((channel) => ({ channel, count: fus.filter((x) => x.channel === channel).length })).filter(
    (x) => x.count > 0,
  );
  return {
    followups: fus.length,
    byChannel,
    deals: count('deal'),
    interested: count('interested'),
    noAnswer: count('no-answer'),
    discarded: count('discarded'),
    completed: count('completed'),
    total: items.length,
  };
}

/** Una fila por persona con algo hecho en el rango, la más activa primero (informe del equipo). */
export function workByMember(items: WorkItem[]): { uid: string; summary: WorkSummary }[] {
  const groups = new Map<string, WorkItem[]>();
  for (const x of items) groups.set(x.by, [...(groups.get(x.by) ?? []), x]);
  return [...groups.entries()]
    .map(([uid, list]) => ({ uid, summary: workSummary(list) }))
    .sort((a, b) => b.summary.total - a.summary.total);
}
