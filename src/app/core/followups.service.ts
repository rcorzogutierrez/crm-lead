import { Service, computed, inject } from '@angular/core';
import {
  DocumentData,
  deleteField,
  Timestamp,
  doc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  where,
  WriteBatch,
  writeBatch,
} from 'firebase/firestore';
import { AuthService } from './auth.service';
import { Clock } from './clock.service';
import { addDays, dayDiff } from './dates';
import { t } from './i18n/i18n';
import { FIRESTORE } from './firebase';
import { TenantService } from './tenant.service';
import { toDate } from './firestore-utils';
import { ActivityType, AgendaAction, AgendaEntry, CallResult, ContactChannel, FollowUp, Lead, Stage } from './models';
import { advancesOnContact, firstContactActivity } from './first-contact';
import { teamQuery } from './team-query';
import { PersonRef, personFields } from './contact-people';

function mapFollowUp(id: string, d: DocumentData): FollowUp {
  return {
    id,
    leadId: d['leadId'],
    leadName: d['leadName'] ?? '',
    company: d['company'] ?? '',
    assigneeId: d['assigneeId'] ?? '',
    dueAt: toDate(d['dueAt']) ?? new Date(),
    channel: d['channel'] ?? 'call',
    note: d['note'] ?? '',
    status: d['status'] ?? 'pending',
    createdBy: d['createdBy'] ?? '',
    completedAt: toDate(d['completedAt']),
    outcome: d['outcome'] ?? '',
    result: d['result'] === 'no-answer' || d['result'] === 'voicemail' ? d['result'] : undefined,
    attempt: typeof d['attempt'] === 'number' ? d['attempt'] : 0,
    ...(typeof d['personId'] === 'string' && d['personId'] ? { personId: d['personId'], personName: d['personName'] ?? '' } : {}),
  };
}

function mapAgendaEntry(id: string, d: DocumentData): AgendaEntry {
  return {
    id,
    action: d['action'],
    followupId: d['followupId'] ?? '',
    leadId: d['leadId'] ?? '',
    name: d['name'] ?? '',
    channel: d['channel'] ?? 'call',
    body: d['body'] ?? '',
    from: toDate(d['from']),
    to: toDate(d['to']),
    by: d['by'] ?? '',
    at: toDate(d['at']),
  };
}

export interface CompleteInput {
  /** Qué pasó en el contacto; queda en el historial del lead. */
  outcome: string;
  /** Siguiente follow-up, si se programa en el mismo paso. */
  next?: { dueAt: Date; channel: ContactChannel; note: string } | null;
  /** Con quién se habló (y con quién es la siguiente); sin él, lo que ya tenía el follow-up. */
  person?: Pick<PersonRef, 'id' | 'name'> | null;
  /** Canal real del contacto, si no fue el previsto (se registró una llamada en vez del WhatsApp agendado). */
  channel?: ContactChannel;
  /** Etapa actual del negocio: si está en «Nuevo» y se habló con el cliente, pasa a «Contactado». */
  stage?: Stage;
}

/** Lo que hace falta para deshacer un «No contestó»: la entrada del historial y la llamada nueva. */
export interface NoAnswerUndo {
  activityId: string;
  nextId: string;
}

function activityTypeFor(channel: ContactChannel): ActivityType {
  return channel === 'task' ? 'followup' : channel;
}

/**
 * Follow-ups pendientes: todos para un admin, los propios para un vendedor. Cada lead guarda una copia de su próxima
 * fecha (`nextFollowUpAt`) para ordenar y detectar leads sin próxima acción.
 */
@Service()
export class FollowUpsService {
  private readonly db = inject(FIRESTORE);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly clock = inject(Clock);
  private readonly live = teamQuery(
    () =>
      this.auth.isAdmin()
        ? query(this.tenant.col('followups'), where('status', '==', 'pending'), orderBy('dueAt', 'asc'))
        : query(
            this.tenant.col('followups'),
            where('assigneeId', '==', this.auth.uid()),
            where('status', '==', 'pending'),
            orderBy('dueAt', 'asc'),
          ),
    mapFollowUp,
  );

  readonly pending = this.live.data;
  readonly loading = this.live.loading;
  readonly error = this.live.error;

  readonly overdue = computed(() => this.pending().filter((f) => dayDiff(this.clock.now(), f.dueAt) < 0));
  readonly today = computed(() => this.pending().filter((f) => dayDiff(this.clock.now(), f.dueAt) === 0));
  readonly upcoming = computed(() => this.pending().filter((f) => dayDiff(this.clock.now(), f.dueAt) > 0));

  /**
   * Follow-ups hechos de una persona cuya fecha caía en [start, end). Consulta puntual (no en vivo)
   * para los reportes; usa el índice (assigneeId, status, dueAt).
   */
  async doneBetween(assigneeId: string, start: Date, end: Date): Promise<FollowUp[]> {
    const snap = await getDocs(
      query(
        this.tenant.col('followups'),
        where('assigneeId', '==', assigneeId),
        where('status', '==', 'done'),
        where('dueAt', '>=', Timestamp.fromDate(start)),
        where('dueAt', '<', Timestamp.fromDate(end)),
        orderBy('dueAt', 'asc'),
      ),
    );
    return snap.docs.map((d) => mapFollowUp(d.id, d.data()));
  }

  /**
   * Follow-ups marcados hechos en [start, end) (por cuándo se hicieron, no por cuándo tocaban):
   * la actividad de un vendedor, o la de todo el equipo con null (solo admin). Índice (assigneeId, completedAt).
   */
  async completedBetween(assigneeId: string | null, start: Date, end: Date): Promise<FollowUp[]> {
    const snap = await getDocs(
      query(
        this.tenant.col('followups'),
        ...(assigneeId ? [where('assigneeId', '==', assigneeId)] : []),
        where('completedAt', '>=', Timestamp.fromDate(start)),
        where('completedAt', '<', Timestamp.fromDate(end)),
        orderBy('completedAt', 'asc'),
      ),
    );
    // Solo los hechos: uno descartado no es trabajo hecho, aunque alguno antiguo traiga la fecha.
    return snap.docs.map((d) => mapFollowUp(d.id, d.data())).filter((f) => f.status === 'done');
  }

  /**
   * Follow-ups hechos cuya fecha cae en el rango, en vivo (la agenda de un día o de un mes); sin rango no consulta.
   * Llamar en un contexto de inyección. Usa los índices (status, dueAt) y (assigneeId, status, dueAt).
   */
  doneIn(range: () => { start: Date; end: Date } | null) {
    return teamQuery(
      () => {
        const r = range()!;
        const filters = [
          where('status', '==', 'done'),
          where('dueAt', '>=', Timestamp.fromDate(r.start)),
          where('dueAt', '<', Timestamp.fromDate(r.end)),
          orderBy('dueAt', 'asc'),
        ] as const;
        const col = this.tenant.col('followups');
        return this.auth.isAdmin() ? query(col, ...filters) : query(col, where('assigneeId', '==', this.auth.uid()), ...filters);
      },
      mapFollowUp,
      () => !!range(),
    );
  }

  forLead(leadId: string): FollowUp[] {
    return this.pending().filter((f) => f.leadId === leadId);
  }

  /** Programa un follow-up y actualiza la próxima fecha del lead. */
  async schedule(
    lead: Pick<Lead, 'id' | 'name' | 'company' | 'assigneeId'>,
    dueAt: Date, channel: ContactChannel, note: string, person?: Pick<PersonRef, 'id' | 'name'> | null): Promise<void> {
    const batch = writeBatch(this.db);
    batch.set(doc(this.tenant.col('followups')), {
      leadId: lead.id,
      leadName: lead.name,
      company: lead.company,
      assigneeId: lead.assigneeId || this.auth.uid(),
      dueAt: Timestamp.fromDate(dueAt),
      channel,
      note: note.trim(),
      ...personFields(person),
      status: 'pending',
      createdBy: this.auth.uid(),
      createdAt: serverTimestamp(),
    });
    batch.update(this.tenant.doc('leads', lead.id), {
      nextFollowUpAt: Timestamp.fromDate(this.nextDate(lead.id, dueAt)),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  }

  /** Seguimiento de postventa a los 30 días de ganar, para volver a ofrecer algo. */
  schedulePostSale(lead: Pick<Lead, 'id' | 'name' | 'company' | 'assigneeId'>): Promise<void> {
    return this.schedule(lead, this.postSaleDate(), 'call', t('postsale.note'));
  }

  /** Fecha de la postventa: dentro de 30 días, a las 10:00. */
  postSaleDate(): Date {
    const due = addDays(this.clock.now(), 30);
    due.setHours(10, 0, 0, 0);
    return due;
  }

  /**
   * Marca hecho, registra el resultado y, opcionalmente, programa el siguiente. Devuelve si el negocio
   * pasó de «Nuevo» a «Contactado» (primer contacto, `advancesOnContact`).
   */
  async complete(fu: FollowUp, input: CompleteInput): Promise<boolean> {
    const uid = this.auth.uid();
    const batch = writeBatch(this.db);
    const person = input.person === undefined ? this.personOf(fu) : input.person;
    this.markDone(batch, fu, input.outcome, input.channel, person);

    let next = this.nextDate(fu.leadId, null, fu.id);
    if (input.next) {
      batch.set(doc(this.tenant.col('followups')), {
        leadId: fu.leadId,
        leadName: fu.leadName,
        company: fu.company,
        assigneeId: fu.assigneeId,
        dueAt: Timestamp.fromDate(input.next.dueAt),
        channel: input.next.channel,
        note: input.next.note.trim(),
        ...personFields(person),
        status: 'pending',
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
      next = this.nextDate(fu.leadId, input.next.dueAt, fu.id);
    }
    const advance = advancesOnContact(input.stage, input.channel ?? fu.channel);
    if (advance) batch.set(doc(this.tenant.col('leads', fu.leadId, 'activities')), firstContactActivity(uid));
    batch.update(this.tenant.doc('leads', fu.leadId), {
      lastContactAt: serverTimestamp(),
      nextFollowUpAt: next ? Timestamp.fromDate(next) : null,
      ...(advance ? { stage: 'contacted' } : {}),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return advance;
  }

  /** La persona que ya tenía el follow-up (sin ella, la principal). */
  private personOf(fu: FollowUp): Pick<PersonRef, 'id' | 'name'> | null {
    return fu.personId ? { id: fu.personId, name: fu.personName ?? '' } : null;
  }

  /**
   * Añade al lote el follow-up hecho con su resultado y la actividad del historial (del canal real si se
   * indica). Devuelve el id de la actividad. No toca el negocio: lo hace quien llama, en el mismo lote.
   */
  markDone(batch: WriteBatch, fu: FollowUp, outcome: string, channel?: ContactChannel, person?: Pick<PersonRef, 'id' | 'name'> | null): string {
    const uid = this.auth.uid();
    const who = person === undefined ? this.personOf(fu) : person;
    batch.update(this.tenant.doc('followups', fu.id), {
      status: 'done',
      outcome: outcome.trim(),
      completedAt: serverTimestamp(),
      completedBy: uid,
      // Se hizo por otro canal que el previsto (se llamó en vez del WhatsApp agendado): Mi actividad lo cuenta así.
      ...(channel && channel !== fu.channel ? { channel } : {}),
      // Se habló con otra persona que la prevista.
      ...((who?.id ?? '') !== (fu.personId ?? '') ? (who?.id ? personFields(who) : { personId: deleteField(), personName: deleteField() }) : {}),
    });
    const activity = doc(this.tenant.col('leads', fu.leadId, 'activities'));
    batch.set(activity, {
      type: activityTypeFor(channel ?? fu.channel),
      body: outcome.trim() || fu.note,
      ...(who?.id ? { personName: who.name.slice(0, 200) } : {}),
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    return activity.id;
  }

  /** Añade al lote devolver a pendiente, a su hora, un follow-up hecho o cancelado (deshacer). */
  reopen(batch: WriteBatch, fu: FollowUp): void {
    batch.update(this.tenant.doc('followups', fu.id), {
      status: 'pending',
      dueAt: Timestamp.fromDate(fu.dueAt),
      channel: fu.channel,
      ...(fu.personId ? personFields({ id: fu.personId, name: fu.personName ?? '' }) : { personId: deleteField(), personName: deleteField() }),
      outcome: deleteField(),
      result: deleteField(),
      completedAt: deleteField(),
      completedBy: deleteField(),
    });
  }

  /**
   * «No contestó»: la llamada se da por hecha sin conversación (cuenta como llamada en la actividad), queda
   * en el historial con su número de intento y se programa la siguiente llamada, todo en un batch.
   * No toca `lastContactAt`: no se habló con el cliente. Devuelve lo necesario para deshacerlo.
   */
  async noAnswer(fu: FollowUp, input: { dueAt: Date; result: CallResult; body: string }): Promise<NoAnswerUndo> {
    const uid = this.auth.uid();
    const attempt = (fu.attempt ?? 0) + 1;
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('followups', fu.id), {
      status: 'done',
      outcome: input.body,
      result: input.result,
      completedAt: serverTimestamp(),
      completedBy: uid,
    });
    const activity = doc(this.tenant.col('leads', fu.leadId, 'activities'));
    batch.set(activity, {
      type: activityTypeFor(fu.channel),
      body: input.body,
      result: input.result,
      ...(fu.personId ? { personName: (fu.personName ?? '').slice(0, 200) } : {}),
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    const next = doc(this.tenant.col('followups'));
    batch.set(next, {
      leadId: fu.leadId,
      leadName: fu.leadName,
      company: fu.company,
      assigneeId: fu.assigneeId,
      dueAt: Timestamp.fromDate(input.dueAt),
      channel: fu.channel,
      note: fu.note,
      ...(fu.personId ? personFields({ id: fu.personId, name: fu.personName ?? '' }) : {}),
      attempt,
      status: 'pending',
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    batch.update(this.tenant.doc('leads', fu.leadId), {
      nextFollowUpAt: Timestamp.fromDate(this.nextDate(fu.leadId, input.dueAt, fu.id)),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { activityId: activity.id, nextId: next.id };
  }

  /** Deshace un «No contestó»: la llamada vuelve a estar pendiente a su hora, sin la entrada ni la llamada nueva. */
  async undoNoAnswer(fu: FollowUp, undo: NoAnswerUndo): Promise<void> {
    const batch = writeBatch(this.db);
    this.reopen(batch, fu);
    batch.delete(this.tenant.doc('leads', fu.leadId, 'activities', undo.activityId));
    batch.delete(this.tenant.doc('followups', undo.nextId));
    batch.update(this.tenant.doc('leads', fu.leadId), {
      nextFollowUpAt: Timestamp.fromDate(this.nextDate(fu.leadId, fu.dueAt, undo.nextId)),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  }

  /**
   * Mueve la fecha de un follow-up (Posponer). Con `log`, deja la entrada en el registro de la agenda
   * para que cuente en Mi actividad y devuelve su id (para borrarla al deshacer).
   */
  async reschedule(fu: FollowUp, dueAt: Date, log = false): Promise<string | null> {
    const [entry] = await this.rescheduleMany([{ fu, dueAt }], log);
    return entry ?? null;
  }

  /**
   * Mueve varias a la vez en un solo lote (arrastrar en la semana, repartir una hora): cada negocio
   * tocado recalcula su `nextFollowUpAt` con todas las fechas nuevas. Con `log`, una entrada por cada
   * una en el registro de la agenda; devuelve sus ids en el mismo orden.
   */
  async rescheduleMany(moves: readonly { fu: FollowUp; dueAt: Date }[], log = false): Promise<string[]> {
    if (!moves.length) return [];
    const batch = writeBatch(this.db);
    const moved = new Map(moves.map((m) => [m.fu.id, m.dueAt]));
    for (const { fu, dueAt } of moves) {
      batch.update(this.tenant.doc('followups', fu.id), { dueAt: Timestamp.fromDate(dueAt) });
    }
    for (const leadId of new Set(moves.map((m) => m.fu.leadId))) {
      // Los demás pendientes del negocio con su fecha, y los movidos con la nueva.
      const dates = [
        ...this.pending()
          .filter((f) => f.leadId === leadId && !moved.has(f.id))
          .map((f) => f.dueAt.getTime()),
        ...moves.filter((m) => m.fu.leadId === leadId).map((m) => m.dueAt.getTime()),
      ];
      batch.update(this.tenant.doc('leads', leadId), {
        nextFollowUpAt: dates.length ? Timestamp.fromDate(new Date(Math.min(...dates))) : null,
        updatedAt: serverTimestamp(),
      });
    }
    const entries = log ? moves.map((m) => this.logAgenda(batch, m.fu, 'snoozed', m.dueAt)) : [];
    await batch.commit();
    return entries;
  }

  /** Deshace un Posponer: vuelve a su fecha y quita la entrada del registro. */
  async undoReschedule(fu: FollowUp, entryId: string | null): Promise<void> {
    await this.undoRescheduleMany([fu], entryId ? [entryId] : []);
  }

  /** Deshace un movimiento de varias (`rescheduleMany`): cada una vuelve a su fecha y se van sus entradas. */
  async undoRescheduleMany(original: readonly FollowUp[], entryIds: readonly string[]): Promise<void> {
    await this.rescheduleMany(original.map((fu) => ({ fu, dueAt: fu.dueAt })));
    if (entryIds.length) {
      const batch = writeBatch(this.db);
      for (const id of entryIds) batch.delete(this.tenant.doc('agendaLog', id));
      await batch.commit();
    }
  }

  /**
   * Cambia el tipo o la nota de una acción pendiente («Cambiar» → «Cambiar a», como editar la actividad
   * en los CRM): la llamada del lunes pasa a visita sin marcar nada como hecho. No mueve la fecha, así
   * que `nextFollowUpAt` no cambia. Para deshacer, se llama otra vez con los valores de antes.
   */
  async edit(fu: FollowUp, patch: { channel?: ContactChannel; note?: string }): Promise<void> {
    const data: Partial<Pick<FollowUp, 'channel' | 'note'>> = {};
    if (patch.channel) data.channel = patch.channel;
    if (patch.note !== undefined) data.note = patch.note.trim().slice(0, 1000);
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('followups', fu.id), data);
    await batch.commit();
  }

  async cancel(fu: FollowUp): Promise<void> {
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('followups', fu.id), { status: 'cancelled' });
    const next = this.nextDate(fu.leadId, null, fu.id);
    batch.update(this.tenant.doc('leads', fu.leadId), {
      nextFollowUpAt: next ? Timestamp.fromDate(next) : null,
      updatedAt: serverTimestamp(),
    });
    this.logAgenda(batch, fu, 'discarded', null);
    await batch.commit();
  }

  /** Añade al lote la entrada del registro de la agenda (inmutable; ver `AgendaEntry`). */
  private logAgenda(batch: WriteBatch, fu: FollowUp, action: AgendaAction, to: Date | null): string {
    const ref = doc(this.tenant.col('agendaLog'));
    batch.set(ref, {
      action,
      followupId: fu.id,
      leadId: fu.leadId,
      name: (fu.company ? `${fu.leadName} · ${fu.company}` : fu.leadName).slice(0, 300),
      channel: fu.channel,
      body: '',
      from: Timestamp.fromDate(fu.dueAt),
      to: to ? Timestamp.fromDate(to) : null,
      by: this.auth.uid(),
      at: serverTimestamp(),
    });
    return ref.id;
  }

  /** Entradas del registro de la agenda en [start, end): las de `by`, o las de todos con null (solo admin). Índice (by, at). */
  async agendaBetween(by: string | null, start: Date, end: Date): Promise<AgendaEntry[]> {
    const range = [where('at', '>=', Timestamp.fromDate(start)), where('at', '<', Timestamp.fromDate(end))];
    const snap = await getDocs(
      query(this.tenant.col('agendaLog'), ...(by ? [where('by', '==', by)] : []), ...range, orderBy('at', 'asc')),
    );
    return snap.docs.map((d) => mapAgendaEntry(d.id, d.data()));
  }

  /** La fecha pendiente más próxima del lead, excluyendo `skipId` e incluyendo `extra`. */
  private nextDate(leadId: string, extra: Date, skipId?: string): Date;
  private nextDate(leadId: string, extra: Date | null, skipId?: string): Date | null;
  private nextDate(leadId: string, extra: Date | null, skipId?: string): Date | null {
    const dates = this.pending()
      .filter((f) => f.leadId === leadId && f.id !== skipId)
      .map((f) => f.dueAt.getTime());
    if (extra) dates.push(extra.getTime());
    return dates.length ? new Date(Math.min(...dates)) : null;
  }
}
