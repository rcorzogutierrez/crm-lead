import { Service, computed, inject } from '@angular/core';
import {
  DocumentData,
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  WriteBatch,
} from 'firebase/firestore';
import { AuthService } from './auth.service';
import { DealState, initialStats, statsPatch } from './contact-stats';
import { CustomValues, mapValues } from './custom-fields';
import { FIRESTORE } from './firebase';
import { TenantService } from './tenant.service';
import { toDate } from './firestore-utils';
import { t } from './i18n/i18n';
import { FollowUpsService } from './followups.service';
import { DealLine, dealServices, dealTitle } from './deal-lines';
import { CascadeCounts, DeletionsService, cascadeDetail } from './deletions.service';
import { ContactChannel, ContactDraft, FollowUp, Lead, LeadDraft, LeadOrigin, LeadPricing, LeadSource, LostCode, SaleTier, Stage, isClosed, leadSourceOf, lostReasonLabel, stageMeta } from './models';
import { teamQuery } from './team-query';
import { normalizePhone } from './phone';
import { normEmail } from './text';

export function mapLead(id: string, d: DocumentData): Lead {
  return {
    id,
    name: d['name'] ?? '',
    company: d['company'] ?? '',
    email: d['email'] ?? '',
    phone: d['phone'] ?? '',
    source: leadSourceOf(d['source'], !!mapOrigin(d['origin'])),
    stage: d['stage'] ?? 'new',
    value: Number(d['value'] ?? 0),
    assigneeId: d['assigneeId'] ?? '',
    notes: d['notes'] ?? '',
    lostReason: d['lostReason'] ?? '',
    lostCode: d['lostCode'] ?? null,
    nextFollowUpAt: toDate(d['nextFollowUpAt']),
    lastContactAt: toDate(d['lastContactAt']),
    createdBy: d['createdBy'] ?? '',
    createdAt: toDate(d['createdAt']),
    updatedAt: toDate(d['updatedAt']),
    contactId: d['contactId'] ?? null,
    serviceId: d['serviceId'] ?? null,
    serviceName: d['serviceName'] ?? '',
    detail: d['detail'] ?? '',
    quantity: Number(d['quantity'] ?? 1),
    unitPrice: Number(d['unitPrice'] ?? 0),
    tier: (d['tier'] as SaleTier) ?? 'bronze',
    tierPct: Number(d['tierPct'] ?? 0),
    priceAck: typeof d['priceAck'] === 'number' ? d['priceAck'] : null,
    extras: Array.isArray(d['extras']) ? d['extras'].map(mapLine) : [],
    wonAt: toDate(d['wonAt']),
    lostAt: toDate(d['lostAt']),
    invoiceId: typeof d['invoiceId'] === 'string' ? d['invoiceId'] : null,
    custom: mapValues(d['custom']),
    origin: mapOrigin(d['origin']),
  };
}

function mapOrigin(o: unknown): LeadOrigin | null {
  if (!o || typeof o !== 'object') return null;
  const r = o as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string) : '');
  return {
    ...(typeof r['keyId'] === 'string' && r['keyId'] ? { keyId: r['keyId'] } : {}),
    site: s('site'),
    page: s('page'),
    ...(typeof r['interest'] === 'string' ? { interest: r['interest'] } : {}),
    ...(typeof r['message'] === 'string' ? { message: r['message'] } : {}),
    fields: Array.isArray(r['fields'])
      ? (r['fields'] as unknown[])
          .filter((f): f is { label: string; value: string } => !!f && typeof (f as Record<string, unknown>)['label'] === 'string' && typeof (f as Record<string, unknown>)['value'] === 'string')
          .map((f) => ({ label: f.label, value: f.value }))
      : [],
    utmSource: s('utmSource'),
    utmMedium: s('utmMedium'),
    utmCampaign: s('utmCampaign'),
  };
}

function mapLine(x: DocumentData): DealLine {
  return {
    serviceId: x['serviceId'] ?? '',
    serviceName: x['serviceName'] ?? '',
    quantity: Number(x['quantity'] ?? 1),
    unitPrice: Number(x['unitPrice'] ?? 0),
    ack: typeof x['ack'] === 'number' ? x['ack'] : null,
  };
}

export interface NewLead {
  /** Contacto existente; si es null se crea uno con `contact`. */
  contactId: string | null;
  contact: ContactDraft;
  source: LeadSource;
  stage: Stage;
  assigneeId: string;
  notes: string;
  detail: string;
  /** null = sin servicio del catálogo (valor 0). */
  pricing: LeadPricing | null;
  /** Primera próxima acción, guardada en el mismo batch para que el lead no nazca sin ella. */
  firstFollowUp?: { dueAt: Date; channel: ContactChannel; note: string } | null;
  /** Vendido en el momento: los campos de la venta (Ajustes → Campos). */
  custom?: CustomValues;
}

/** Cambio de precio de un lead abierto; `note` queda en el historial. */
export type PricingPatch = LeadPricing & { priceAck: number | null; note: string };

/**
 * Leads en vivo: un admin escucha todos; un vendedor solo los suyos (las reglas
 * no le dejan leer los demás). Un equipo pequeño cabe completo en memoria.
 */
/** Lo que hace falta para deshacer un «No le interesa» (`LeadsService.loseAfterFollowUp`). */
export interface LoseUndo {
  /** El negocio como estaba antes de cerrarlo. */
  lead: Lead;
  fu: FollowUp;
  /** Las otras acciones pendientes que se cancelaron. */
  cancelled: FollowUp[];
  /** La actividad de la llamada (o el canal) y la del cambio de etapa. */
  activityIds: string[];
}

@Service()
export class LeadsService {
  private readonly db = inject(FIRESTORE);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly followUps = inject(FollowUpsService);
  private readonly deletions = inject(DeletionsService);
  private readonly live = teamQuery(
    () =>
      this.auth.isAdmin()
        ? query(this.tenant.col('leads'), orderBy('createdAt', 'desc'))
        : query(this.tenant.col('leads'), where('assigneeId', '==', this.auth.uid()), orderBy('createdAt', 'desc')),
    mapLead,
  );

  readonly leads = this.live.data;
  readonly loading = this.live.loading;
  readonly error = this.live.error;

  readonly byId = computed(() => new Map(this.leads().map((l) => [l.id, l])));
  readonly open = computed(() => this.leads().filter((l) => !isClosed(l.stage)));
  /** Leads activos sin ningún follow-up programado: el error que este CRM no perdona. */
  readonly withoutNextStep = computed(() => this.open().filter((l) => !l.nextFollowUpAt));

  /**
   * Una venta ganada solo la reabre o la borra un admin, y con factura vigente nadie: antes
   * hay que anularla (las reglas también lo exigen).
   */
  locked(lead: Pick<Lead, 'stage' | 'invoiceId'>): boolean {
    return !!lead.invoiceId || (lead.stage === 'won' && !this.auth.isAdmin());
  }

  /** Por qué no se puede mover ni borrar (ver `locked`). */
  lockMessage(lead: Pick<Lead, 'invoiceId'>): string {
    return lead.invoiceId ? t('detail.invoiceLocked') : t('detail.wonLocked');
  }

  /**
   * Crea el lead (y el contacto si es nuevo) en un solo batch, con su actividad de alta
   * y su primer follow-up. Devuelve el id del lead y el del contacto.
   */
  async create(input: NewLead): Promise<{ leadId: string; contactId: string }> {
    const uid = this.auth.uid();
    // Un vendedor solo crea leads a su nombre; un admin puede asignarlo a otro.
    const assigneeId = (this.auth.isAdmin() && input.assigneeId) || uid;
    const c = { ...clean(input.contact), phone: normalizePhone(input.contact.phone) };
    const p = input.pricing;
    const next = input.firstFollowUp ?? null;
    const deal: DealState = { stage: input.stage, value: p?.value ?? 0, assigneeId };
    const batch = writeBatch(this.db);

    let contactId = input.contactId;
    if (contactId) {
      // Un negocio nuevo reactiva al contacto si estaba archivado.
      const patch = statsPatch(null, deal, await this.firstWonMissing(contactId, deal));
      // Y lo saca de las colas del listado: ya es un negocio.
      batch.update(this.tenant.doc('contacts', contactId), { ...patch, archived: false, archivedAt: null, toComplete: false, toCall: false });
    } else {
      const ref = doc(this.tenant.col('contacts'));
      contactId = ref.id;
      batch.set(ref, {
        ...initialStats(deal),
        name: c.name,
        company: c.company,
        email: c.email.toLowerCase(),
        phone: c.phone,
        address: c.address,
        assigneeId: c.assigneeId || assigneeId,
        notes: c.notes,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const leadRef = doc(this.tenant.col('leads'));
    batch.set(leadRef, {
      name: c.name,
      company: c.company,
      email: c.email.toLowerCase(),
      phone: c.phone,
      source: input.source,
      stage: input.stage,
      assigneeId,
      notes: input.notes.trim(),
      detail: input.detail.trim(),
      contactId,
      serviceId: p?.serviceId ?? null,
      serviceName: p?.serviceName ?? '',
      quantity: p?.quantity ?? 1,
      unitPrice: p?.unitPrice ?? 0,
      tier: p?.tier ?? 'bronze',
      tierPct: p?.tierPct ?? 0,
      extras: p?.extras ?? [],
      value: p?.value ?? 0,
      priceAck: null,
      lostReason: '',
      lostCode: null,
      nextFollowUpAt: next ? Timestamp.fromDate(next.dueAt) : null,
      lastContactAt: null,
      wonAt: input.stage === 'won' ? serverTimestamp() : null,
      ...(input.custom && Object.keys(input.custom).length ? { custom: input.custom } : {}),
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(this.tenant.col('leads', leadRef.id, 'activities')), {
      type: 'created',
      body: p ? dealServices(p) : '',
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
    if (next) {
      batch.set(doc(this.tenant.col('followups')), {
        leadId: leadRef.id,
        leadName: c.name,
        company: c.company,
        assigneeId,
        dueAt: Timestamp.fromDate(next.dueAt),
        channel: next.channel,
        note: next.note.trim(),
        status: 'pending',
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return { leadId: leadRef.id, contactId };
  }

  /**
   * Cambia servicios, cantidades o categoría de un lead abierto (también aceptar un precio
   * oficial nuevo o mantener el pactado) y lo anota en el historial.
   */
  async updatePricing(lead: Lead, patch: PricingPatch): Promise<void> {
    const { note, ...pricing } = patch;
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('leads', lead.id), { ...pricing, updatedAt: serverTimestamp() });
    batch.set(doc(this.tenant.col('leads', lead.id, 'activities')), {
      type: 'pricing',
      body: note,
      createdBy: this.auth.uid(),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  }

  /** Datos del lead que no cambian de responsable (para eso, `reassign`). */
  update(id: string, patch: Partial<Omit<LeadDraft, 'assigneeId'>> & { lostReason?: string }): Promise<void> {
    const data = clean(patch);
    if (data.phone !== undefined) data.phone = normalizePhone(data.phone);
    if (data.email !== undefined) data.email = normEmail(data.email);
    return updateDoc(this.tenant.doc('leads', id), { ...data, updatedAt: serverTimestamp() });
  }

  /**
   * Solo admin: pasa el lead a otro vendedor junto con sus follow-ups pendientes,
   * para que el anterior deje de verlos y el nuevo los tenga en su agenda.
   */
  async reassign(lead: Lead, assigneeId: string, pendingFollowUpIds: string[]): Promise<void> {
    if (!assigneeId || lead.assigneeId === assigneeId) return;
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('leads', lead.id), { assigneeId, updatedAt: serverTimestamp() });
    // La factura vigente pasa con la venta, para que el nuevo responsable la vea.
    if (lead.invoiceId) batch.update(this.tenant.doc('invoices', lead.invoiceId), { assigneeId });
    for (const id of pendingFollowUpIds) batch.update(this.tenant.doc('followups', id), { assigneeId });
    this.patchContact(batch, lead, { ...lead, assigneeId }, false);
    await batch.commit();
  }

  /**
   * Cambia de etapa y deja constancia en el historial. Cerrar (ganado o perdido) cancela en el
   * mismo batch los follow-ups pendientes del lead: un negocio cerrado no vuelve a salir en Hoy.
   */
  /**
   * `custom`: al ganar, los campos de la venta (Ajustes → Campos) ya juntados con los que tenía;
   * se guardan en el mismo lote que el cambio de etapa.
   */
  async moveToStage(
    lead: Lead,
    to: Stage,
    lost: { code: LostCode | null; detail: string } | null = null,
    custom: CustomValues | null = null,
  ): Promise<void> {
    if (lead.stage === to) return;
    if (this.locked(lead)) throw new Error(this.lockMessage(lead));
    const batch = writeBatch(this.db);
    this.stageWrites(batch, lead, to, lost, custom, await this.firstWonMissing(lead.contactId, { ...lead, stage: to }));
    await batch.commit();
  }

  /**
   * Cambio de etapa en un lote (ver `moveToStage`). `extra` se suma a la actualización del lead, y
   * `skipFollowUpId` no se cancela (quien llama ya lo marcó hecho). Devuelve la actividad `stage` y los
   * follow-ups cancelados.
   */
  private stageWrites(
    batch: WriteBatch,
    lead: Lead,
    to: Stage,
    lost: { code: LostCode | null; detail: string } | null,
    custom: CustomValues | null,
    firstWon: boolean,
    extra: Record<string, unknown> = {},
    skipFollowUpId?: string,
  ): { activityId: string; cancelled: FollowUp[] } {
    const after: DealState = { ...lead, stage: to };
    const closing = isClosed(to) && !isClosed(lead.stage);
    this.patchContact(batch, lead, after, firstWon);
    const isLost = to === 'lost';
    const detail = isLost ? (lost?.detail.trim() ?? '') : '';
    const code = isLost ? (lost?.code ?? null) : null;
    batch.update(this.tenant.doc('leads', lead.id), {
      stage: to,
      lostReason: detail,
      lostCode: code,
      wonAt: to === 'won' ? serverTimestamp() : null,
      lostAt: isLost ? serverTimestamp() : null,
      ...(closing ? { nextFollowUpAt: null } : {}),
      ...(custom ? { custom } : {}),
      ...extra,
      updatedAt: serverTimestamp(),
    });
    const cancelled = closing ? this.followUps.forLead(lead.id).filter((f) => f.id !== skipFollowUpId) : [];
    for (const fu of cancelled) batch.update(this.tenant.doc('followups', fu.id), { status: 'cancelled' });
    const reason = isLost ? lostReasonLabel({ lostCode: code, lostReason: detail }) : '';
    const activity = doc(this.tenant.col('leads', lead.id, 'activities'));
    batch.set(activity, {
      type: 'stage',
      from: lead.stage,
      to,
      body: reason || `${stageMeta(lead.stage).label} → ${stageMeta(to).label}`,
      createdBy: this.auth.uid(),
      createdAt: serverTimestamp(),
    });
    return { activityId: activity.id, cancelled };
  }

  /**
   * «No le interesa» al terminar una acción (Hoy, ficha del contacto): en un solo lote, la acción queda
   * hecha con lo que contó (cuenta como contactado), el negocio pasa a Perdido con su motivo y se cancelan
   * sus otras acciones pendientes. Como cerrar el resultado de una llamada en los CRM. Devuelve lo necesario
   * para deshacerlo.
   */
  async loseAfterFollowUp(
    lead: Lead,
    fu: FollowUp,
    outcome: string,
    lost: { code: LostCode; detail: string },
    channel?: ContactChannel,
  ): Promise<LoseUndo> {
    if (isClosed(lead.stage)) throw new Error(t('fu.lostAlreadyClosed'));
    const batch = writeBatch(this.db);
    const callId = this.followUps.markDone(batch, fu, outcome, channel);
    const { activityId, cancelled } = this.stageWrites(batch, lead, 'lost', lost, null, false, { lastContactAt: serverTimestamp() }, fu.id);
    await batch.commit();
    return { lead, fu, cancelled, activityIds: [callId, activityId] };
  }

  /** Deshace `loseAfterFollowUp`: el negocio vuelve a su etapa y fechas, y sus acciones a pendientes. */
  async undoLose(undo: LoseUndo): Promise<void> {
    const { lead, fu } = undo;
    const batch = writeBatch(this.db);
    this.patchContact(batch, { ...lead, stage: 'lost' }, lead, false);
    batch.update(this.tenant.doc('leads', lead.id), {
      stage: lead.stage,
      lostReason: lead.lostReason,
      lostCode: lead.lostCode,
      wonAt: null,
      lostAt: null,
      nextFollowUpAt: lead.nextFollowUpAt ? Timestamp.fromDate(lead.nextFollowUpAt) : null,
      lastContactAt: lead.lastContactAt ? Timestamp.fromDate(lead.lastContactAt) : null,
      updatedAt: serverTimestamp(),
    });
    for (const f of [fu, ...undo.cancelled]) this.followUps.reopen(batch, f);
    for (const id of undo.activityIds) batch.delete(this.tenant.doc('leads', lead.id, 'activities', id));
    await batch.commit();
  }

  /** Guarda los campos personalizados de la venta (la ficha del negocio los edita). */
  setCustom(lead: Lead, custom: CustomValues): Promise<void> {
    return updateDoc(this.tenant.doc('leads', lead.id), { custom, updatedAt: serverTimestamp() });
  }

  /**
   * Borra el lead con su historial, sus follow-ups y (si borra un admin) sus facturas anuladas,
   * y lo anota en el registro de borrados. `fromContact` cuando se borra también el contacto:
   * no hace falta corregir su resumen y la entrada del registro es la del contacto.
   * Devuelve lo que se llevó.
   */
  async remove(lead: Lead, fromContact = false): Promise<CascadeCounts> {
    if (this.locked(lead)) throw new Error(this.lockMessage(lead));
    const id = lead.id;
    const admin = this.auth.isAdmin();
    // Un vendedor solo puede consultar sus follow-ups: la consulta debe decirlo.
    const fuQuery = admin
      ? query(this.tenant.col('followups'), where('leadId', '==', id))
      : query(this.tenant.col('followups'), where('leadId', '==', id), where('assigneeId', '==', this.auth.uid()));
    const [acts, fus, invs] = await Promise.all([
      getDocs(this.tenant.col('leads', id, 'activities')),
      getDocs(fuQuery),
      // Las facturas solo las borra un admin, y solo anuladas (sin factura vigente, lo están todas).
      admin ? getDocs(query(this.tenant.col('invoices'), where('leadId', '==', id))).then((s) => s.docs) : Promise.resolve([]),
    ]);
    const voided = invs.filter((d) => d.data()['status'] === 'void');
    const batch = writeBatch(this.db);
    acts.forEach((d) => batch.delete(d.ref));
    fus.forEach((d) => batch.delete(d.ref));
    // Cada factura anulada se lleva sus pagos (deshechos: una con pagos vigentes no se anula).
    const payments = await Promise.all(voided.map((d) => getDocs(collection(d.ref, 'payments'))));
    payments.forEach((snap) => snap.docs.forEach((d) => batch.delete(d.ref)));
    voided.forEach((d) => batch.delete(d.ref));
    await batch.commit();
    const counts: CascadeCounts = {
      won: lead.stage === 'won' ? 1 : 0,
      history: acts.size,
      followUps: fus.size,
      invoices: voided.length,
    };
    const last = writeBatch(this.db);
    last.delete(this.tenant.doc('leads', id));
    if (!fromContact) {
      this.patchContact(last, lead, null, false);
      this.deletions.record(last, {
        kind: 'lead',
        refId: id,
        label: [lead.name, dealTitle(lead)].filter(Boolean).join(' · '),
        detail: cascadeDetail(counts),
        snapshot: lead,
      });
    }
    await last.commit();
    return counts;
  }

  /** Actualiza el resumen de compras del contacto del lead en el mismo batch. */
  private patchContact(batch: ReturnType<typeof writeBatch>, before: Lead, after: DealState | null, firstWon: boolean): void {
    if (!before.contactId) return;
    const patch = statsPatch(before, after, firstWon);
    if (Object.keys(patch).length) batch.update(this.tenant.doc('contacts', before.contactId), patch);
  }

  /** ¿Hay que fijar `firstWonAt`? Solo al ganar y si el contacto aún no la tiene. */
  private async firstWonMissing(contactId: string | null, after: DealState): Promise<boolean> {
    if (!contactId || after.stage !== 'won') return false;
    const snap = await getDoc(this.tenant.doc('contacts', contactId));
    return !snap.data()?.['firstWonAt'];
  }
}

function clean<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = typeof v === 'string' ? v.trim() : v;
  }
  return out as T;
}
