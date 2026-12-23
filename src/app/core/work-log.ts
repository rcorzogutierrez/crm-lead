import { AgendaEntry, CallResult, ContactChannel, FollowUp, Lead, ProspectAction, ProspectEntry, isSpam } from './models';
import { Range, inRange } from './reports';

/**
 * El trabajo de un vendedor en un periodo, como el informe de actividades de los CRM: qué hizo,
 * cuándo y con quién, contado por tipo y resultado. Funciones puras sobre tres fuentes:
 * - follow-ups hechos (por `completedAt`): con conversación ("contactados") o llamadas sin contestar
 *   desde la agenda (`result`, «No contestó»), que cuentan como llamada y como "no contesta",
 * - negocios que creó (`createdBy`, sin el spam); con origen `list` son los "le interesa" de Por llamar,
 * - el registro de las colas del listado (`prospecting`): completados, no contesta, no me sirve,
 * - el registro de la agenda (`agendaLog`): pospuestos y descartados, y lo registrado a mano en la ficha sin
 *   tarea previa (una llamada o un mensaje cuenta como contactado; una nota, como nota). Lo registrado que
 *   completa una tarea ya va como follow-up hecho, así que no se cuenta dos veces.
 */

/** `missed`: llamada de la agenda sin contestar. `dropped`: tarea de la agenda descartada. `note`: nota en la ficha. */
export type WorkKind = 'followup' | 'missed' | 'snoozed' | 'dropped' | 'note' | 'deal' | 'interested' | ProspectAction;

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
  /** Llamada sin contestar: con o sin mensaje de voz. */
  result?: CallResult;
  /** Pospuesto: la fecha nueva. */
  to?: Date | null;
  leadId?: string;
  contactId?: string;
}

export interface WorkSummary {
  /** Follow-ups hechos (con conversación o sin contestar), y cuántos por canal (en el orden de los canales). */
  followups: number;
  /** Follow-ups hechos hablando con el cliente. */
  contacted: number;
  /** Llamadas de la agenda sin contestar (también van en `followups` y en `noAnswer`). */
  missed: number;
  byChannel: { channel: ContactChannel; count: number; missed: number }[];
  snoozed: number;
  dropped: number;
  notes: number;
  /** Negocios nuevos, sin los "le interesa" (que van aparte). */
  deals: number;
  interested: number;
  /** No contesta: los de Por llamar y las llamadas de la agenda sin contestar. */
  noAnswer: number;
  discarded: number;
  completed: number;
  /** Todo lo anterior junto. */
  total: number;
}

const CHANNELS: readonly ContactChannel[] = ['call', 'whatsapp', 'email', 'meeting', 'task'];

/** Todo lo hecho en el rango, lo más reciente primero. `by` = solo lo de esa persona. */
export function workItems(
  src: { followups: FollowUp[]; leads: Lead[]; prospecting: ProspectEntry[]; agenda?: AgendaEntry[] },
  range: Range,
  by?: string,
): WorkItem[] {
  const items: WorkItem[] = [];
  for (const f of src.followups) {
    if (f.status !== 'done' || !inRange(f.completedAt, range)) continue;
    items.push({
      id: `f-${f.id}`,
      kind: f.result ? 'missed' : 'followup',
      at: f.completedAt!,
      by: f.assigneeId,
      name: f.company ? `${f.leadName} · ${f.company}` : f.leadName,
      channel: f.channel,
      note: f.result ? undefined : f.outcome || undefined,
      result: f.result,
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
  for (const a of src.agenda ?? []) {
    if (!inRange(a.at, range)) continue;
    if (a.action === 'logged') {
      items.push({
        id: `a-${a.id}`,
        kind: a.channel === 'note' ? 'note' : 'followup',
        at: a.at!,
        by: a.by,
        name: a.name,
        channel: a.channel === 'note' ? undefined : a.channel,
        note: a.body || undefined,
        leadId: a.leadId,
      });
      continue;
    }
    items.push({
      id: `a-${a.id}`,
      kind: a.action === 'snoozed' ? 'snoozed' : 'dropped',
      at: a.at!,
      by: a.by,
      name: a.name,
      channel: a.channel === 'note' ? undefined : a.channel,
      to: a.to,
      leadId: a.leadId,
    });
  }
  return items.filter((x) => !by || x.by === by).sort((a, b) => b.at.getTime() - a.at.getTime());
}

export function workSummary(items: WorkItem[]): WorkSummary {
  const count = (k: WorkKind) => items.filter((x) => x.kind === k).length;
  const fus = items.filter((x) => x.kind === 'followup' || x.kind === 'missed');
  const byChannel = CHANNELS.map((channel) => {
    const list = fus.filter((x) => x.channel === channel);
    return { channel, count: list.length, missed: list.filter((x) => x.kind === 'missed').length };
  }).filter((x) => x.count > 0);
  const missed = count('missed');
  return {
    followups: fus.length,
    contacted: count('followup'),
    missed,
    byChannel,
    snoozed: count('snoozed'),
    dropped: count('dropped'),
    notes: count('note'),
    deals: count('deal'),
    interested: count('interested'),
    noAnswer: count('no-answer') + missed,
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
