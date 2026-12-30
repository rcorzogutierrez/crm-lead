import { Service, computed, effect, inject } from '@angular/core';
import {
  DocumentData,
  Timestamp,
  doc,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import { AuthService } from './auth.service';
import { STATS_VERSION } from './contact-stats';
import { CustomValues, mapValues } from './custom-fields';
import { CascadeCounts, DeletionsService, addCounts, cascadeDetail } from './deletions.service';
import { FIRESTORE } from './firebase';
import { TenantService } from './tenant.service';
import { toDate } from './firestore-utils';
import { FollowUpsService } from './followups.service';
import { t } from './i18n/i18n';
import { LeadsService } from './leads.service';
import { ImportRow, PhoneMode, customFromRow, phonePatch, readyToCall } from './contact-import';
import type { FieldDef } from './custom-fields';
import { Contact, ContactDraft, ContactStats, Lead, isClosed, wonDate } from './models';
import { teamQuery } from './team-query';
import { PhoneSet, allPhones, companyPhoneCleanup, hasPhone, mapPhoneFields, replacePrimary } from './contact-phones';
import { ProspectingService } from './prospecting.service';
import { MAX_ROLE, PeoplePatch, PrimaryPatch, mapPeople, peopleText } from './contact-people';

function mapContact(id: string, d: DocumentData): Contact {
  return {
    id,
    name: d['name'] ?? '',
    company: d['company'] ?? '',
    email: d['email'] ?? '',
    phone: d['phone'] ?? '',
    ...mapPhoneFields(d),
    role: typeof d['role'] === 'string' ? d['role'] : '',
    people: mapPeople(d['people']),
    peoplePhones: Array.isArray(d['peoplePhones']) ? d['peoplePhones'].filter((p: unknown): p is string => typeof p === 'string' && !!p) : [],
    address: d['address'] ?? '',
    assigneeId: d['assigneeId'] ?? '',
    notes: d['notes'] ?? '',
    toComplete: d['toComplete'] === true,
    toCall: d['toCall'] === true,
    callAttempts: Number(d['callAttempts'] ?? 0),
    lastCallAt: toDate(d['lastCallAt']),
    createdBy: d['createdBy'] ?? '',
    createdAt: toDate(d['createdAt']),
    updatedAt: toDate(d['updatedAt']),
    stats:
      d['statsV'] === STATS_VERSION
        ? {
            wonCount: Number(d['wonCount'] ?? 0),
            wonTotal: Number(d['wonTotal'] ?? 0),
            firstWonAt: toDate(d['firstWonAt']),
            openBy: cleanOpenBy(d['openBy']),
          }
        : null,
    archived: d['archived'] === true,
    archivedAt: toDate(d['archivedAt']),
    custom: mapValues(d['custom']),
  };
}

function cleanOpenBy(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (v && typeof v === 'object') {
    for (const [uid, n] of Object.entries(v)) if (typeof n === 'number' && n > 0) out[uid] = n;
  }
  return out;
}

/**
 * Lo que se sabe de un contacto. `open`/`won`/`lost` son los leads que el usuario puede ver
 * (todos si es admin, los suyos si es vendedor); los totales vienen del resumen guardado
 * en el contacto, así un vendedor sabe que es cliente aunque lo haya vendido otro.
 */
export interface ContactSummary {
  open: Lead[];
  won: Lead[];
  lost: Lead[];
  /** Compras ganadas, de cualquier vendedor. */
  wonCount: number;
  /** Suma de lo ganado. */
  totalWon: number;
  /** Fecha de la primera venta ganada; null = prospecto. */
  customerSince: Date | null;
  /** Negocios abiertos, de cualquier vendedor. */
  openCount: number;
  /** Otros vendedores con un negocio abierto con este contacto que el usuario no ve. */
  othersOpen: string[];
  /** Próximo follow-up entre sus leads abiertos visibles. */
  nextAt: Date | null;
  lastContactAt: Date | null;
}

type VisibleSummary = Pick<ContactSummary, 'open' | 'won' | 'lost' | 'totalWon' | 'customerSince' | 'nextAt' | 'lastContactAt'>;

const EMPTY_VISIBLE: VisibleSummary = {
  open: [],
  won: [],
  lost: [],
  totalWon: 0,
  customerSince: null,
  nextAt: null,
  lastContactAt: null,
};

export { normEmail, normalizeText, phoneDigits, samePhone } from './text';
import { normEmail, normalizeText, phoneDigits } from './text';
import { normalizePhone } from './phone';

/** Contactos del equipo (prospectos y clientes) y el resumen de sus leads. */
@Service()
export class ContactsService {
  private readonly db = inject(FIRESTORE);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly leadsService = inject(LeadsService);
  private readonly followUps = inject(FollowUpsService);
  private readonly deletions = inject(DeletionsService);
  private readonly prospecting = inject(ProspectingService);
  private readonly live = teamQuery(() => query(this.tenant.col('contacts'), orderBy('name')), mapContact);

  readonly contacts = this.live.data;
  /** Documentos cuyo teléfono no se pudo normalizar (ver `normalizePhones`). */
  private readonly phoneSkip = new Set<string>();
  readonly loading = computed(() => this.live.loading() || this.leadsService.loading());
  readonly error = this.live.error;
  readonly byId = computed(() => new Map(this.contacts().map((c) => [c.id, c])));

  /** Resumen de los leads visibles, agrupados por contacto. */
  private readonly visible = computed(() => {
    const map = new Map<string, VisibleSummary>();
    for (const l of this.leadsService.leads()) {
      if (!l.contactId) continue;
      let s = map.get(l.contactId);
      if (!s) {
        s = { ...EMPTY_VISIBLE, open: [], won: [], lost: [] };
        map.set(l.contactId, s);
      }
      if (l.stage === 'won') {
        s.won.push(l);
        s.totalWon += l.value;
        const d = wonDate(l);
        if (d && (!s.customerSince || d < s.customerSince)) s.customerSince = d;
      } else if (l.stage === 'lost') {
        s.lost.push(l);
      } else {
        s.open.push(l);
      }
      if (!isClosed(l.stage) && l.nextFollowUpAt && (!s.nextAt || l.nextFollowUpAt < s.nextAt)) s.nextAt = l.nextFollowUpAt;
      if (l.lastContactAt && (!s.lastContactAt || l.lastContactAt > s.lastContactAt)) s.lastContactAt = l.lastContactAt;
    }
    for (const s of map.values()) s.won.sort((a, b) => (wonDate(b)?.getTime() ?? 0) - (wonDate(a)?.getTime() ?? 0));
    return map;
  });

  /** Leads que aún no tienen contacto (anteriores a esta versión). */
  readonly unlinkedLeads = computed(() => this.leadsService.leads().filter((l) => !l.contactId));

  constructor() {
    // Un admin ve todos los leads: recalcula el resumen guardado en cada contacto cuando
    // no coincide (contactos anteriores, o un cambio que se coló sin actualizarlo).
    let timer: ReturnType<typeof setTimeout> | undefined;
    effect((onCleanup) => {
      if (!this.auth.isAdmin() || this.loading() || this.leadsService.error() || this.live.error()) return;
      const contacts = this.contacts();
      const leads = this.leadsService.leads();
      timer = setTimeout(() => {
        void this.syncStats(contacts, leads).catch((err) => console.error(err));
        void this.normalizePhones(contacts, leads).catch((err) => console.error(err));
        void this.fixPhoneCompanies(contacts, leads).catch((err) => console.error(err));
      }, 2000);
      onCleanup(() => clearTimeout(timer));
    });

    // Los por completar que ya tienen teléfono pasan a "por llamar" (ver `promoteReady`).
    effect((onCleanup) => {
      if (this.loading() || this.live.error()) return;
      const contacts = this.contacts();
      if (!contacts.some((c) => c.toComplete && readyToCall(c))) return;
      const id = setTimeout(() => void this.promoteReady(contacts).catch((err) => console.error(err)), 1000);
      onCleanup(() => clearTimeout(id));
    });
  }

  /**
   * Contactos por completar que ya tienen teléfono (cargados o completados cuando además hacía
   * falta la persona): pasan a "por llamar". Cada uno mueve los suyos; el admin, todos. Solo
   * escribe los que cambian, así que tras la primera pasada no hace nada.
   */
  private async promoteReady(contacts: Contact[]): Promise<void> {
    const uid = this.auth.uid();
    const admin = this.auth.isAdmin();
    const ready = contacts.filter((c) => c.toComplete && !c.archived && readyToCall(c) && (admin || c.assigneeId === uid));
    for (let i = 0; i < ready.length; i += 400) {
      const batch = writeBatch(this.db);
      for (const c of ready.slice(i, i + 400)) batch.update(this.tenant.doc('contacts', c.id), { toComplete: false, toCall: true });
      await batch.commit();
    }
  }

  summary(contactId: string | null): ContactSummary {
    const v = (contactId && this.visible().get(contactId)) || EMPTY_VISIBLE;
    const stats = contactId ? (this.byId().get(contactId)?.stats ?? null) : null;
    const visibleOwners = new Set(v.open.map((l) => l.assigneeId));
    return {
      ...v,
      wonCount: stats ? Math.max(stats.wonCount, v.won.length) : v.won.length,
      totalWon: stats ? Math.max(stats.wonTotal, v.totalWon) : v.totalWon,
      customerSince: stats?.firstWonAt ?? v.customerSince,
      openCount: stats ? Math.max(sum(stats.openBy), v.open.length) : v.open.length,
      othersOpen: stats ? Object.keys(stats.openBy).filter((uid) => !visibleOwners.has(uid)) : [],
    };
  }

  isCustomer(contactId: string | null): boolean {
    return this.summary(contactId).wonCount > 0;
  }

  /** Resumen que corresponde a cada contacto según todos los leads (solo tiene sentido para un admin). */
  private async syncStats(contacts: Contact[], leads: Lead[]): Promise<void> {
    const expected = new Map<string, ContactStats>();
    for (const l of leads) {
      if (!l.contactId) continue;
      let s = expected.get(l.contactId);
      if (!s) {
        s = { wonCount: 0, wonTotal: 0, firstWonAt: null, openBy: {} };
        expected.set(l.contactId, s);
      }
      if (l.stage === 'won') {
        s.wonCount++;
        s.wonTotal += l.value;
        const d = wonDate(l);
        if (d && (!s.firstWonAt || d < s.firstWonAt)) s.firstWonAt = d;
      } else if (!isClosed(l.stage)) {
        s.openBy[l.assigneeId] = (s.openBy[l.assigneeId] ?? 0) + 1;
      }
    }
    const writes: { id: string; data: Record<string, unknown> }[] = [];
    for (const c of contacts) {
      const want = expected.get(c.id) ?? { wonCount: 0, wonTotal: 0, firstWonAt: null, openBy: {} };
      const have = c.stats;
      // La primera compra guardada se respeta si sigue habiendo compras (es la fecha real de la venta).
      const firstWonAt = want.wonCount ? (have?.firstWonAt ?? want.firstWonAt) : null;
      const same =
        have &&
        have.wonCount === want.wonCount &&
        Math.abs(have.wonTotal - want.wonTotal) < 0.01 &&
        sameOpenBy(have.openBy, want.openBy) &&
        (have.firstWonAt?.getTime() ?? null) === (firstWonAt?.getTime() ?? null);
      if (same) continue;
      writes.push({
        id: c.id,
        data: {
          statsV: STATS_VERSION,
          wonCount: want.wonCount,
          wonTotal: Math.round(want.wonTotal * 100) / 100,
          firstWonAt: firstWonAt ? Timestamp.fromDate(firstWonAt) : null,
          openBy: want.openBy,
        },
      });
    }
    for (let i = 0; i < writes.length; i += 400) {
      const batch = writeBatch(this.db);
      for (const w of writes.slice(i, i + 400)) batch.update(this.tenant.doc('contacts', w.id), w.data);
      await batch.commit();
    }
  }

  /**
   * Teléfonos guardados antes del formato único ("305 558 9114", "(305) 558-9114"…): un admin
   * los pasa a "+13055589114" en contactos y negocios. Solo escribe los que cambian, así que
   * tras la primera pasada no hace nada. No toca `updatedAt`: no es un cambio de la persona.
   */
  /**
   * Contactos guardados con un teléfono en la empresa (antes de que el formulario lo impidiera):
   * un admin deja la empresa vacía y pasa el número a sus teléfonos, también en la copia de sus
   * negocios y acciones pendientes. Como `normalizePhones`, no toca `updatedAt` y tras la primera
   * pasada no hace nada; el que las reglas rechacen no se reintenta en esta sesión.
   */
  private async fixPhoneCompanies(contacts: Contact[], leads: Lead[]): Promise<void> {
    for (const c of contacts) {
      const fix = this.phoneSkip.has(`company/${c.id}`) ? null : companyPhoneCleanup(c);
      if (!fix) continue;
      const batch = writeBatch(this.db);
      batch.update(this.tenant.doc('contacts', c.id), fix);
      for (const l of leads.filter((l) => l.contactId === c.id)) {
        batch.update(this.tenant.doc('leads', l.id), { company: '', ...(fix.phone && fix.phone !== c.phone ? { phone: fix.phone } : {}) });
        for (const fu of this.followUps.forLead(l.id)) batch.update(this.tenant.doc('followups', fu.id), { company: '' });
      }
      await batch.commit().catch(() => this.phoneSkip.add(`company/${c.id}`));
    }
  }

  private async normalizePhones(contacts: Contact[], leads: Lead[]): Promise<void> {
    const writes: { col: 'contacts' | 'leads'; id: string; phone: string }[] = [];
    for (const c of contacts) {
      const phone = normalizePhone(c.phone);
      if (phone !== c.phone) writes.push({ col: 'contacts', id: c.id, phone });
    }
    for (const l of leads) {
      const phone = normalizePhone(l.phone);
      if (phone !== l.phone) writes.push({ col: 'leads', id: l.id, phone });
    }
    const pending = writes.filter((w) => !this.phoneSkip.has(`${w.col}/${w.id}`));
    for (let i = 0; i < pending.length; i += 400) {
      const chunk = pending.slice(i, i + 400);
      const batch = writeBatch(this.db);
      for (const w of chunk) batch.update(this.tenant.doc(w.col, w.id), { phone: w.phone });
      try {
        await batch.commit();
      } catch {
        // Un documento antiguo que las reglas ya no aceptan no frena a los demás: uno a uno,
        // y el que falle no se reintenta en esta sesión.
        for (const w of chunk) {
          await updateDoc(this.tenant.doc(w.col, w.id), { phone: w.phone }).catch(() => this.phoneSkip.add(`${w.col}/${w.id}`));
        }
      }
    }
  }

  /** Contactos que coinciden con lo escrito (nombre, empresa, email o dígitos del teléfono), clientes primero. */
  search(text: string, max = 6): Contact[] {
    const q = normalizeText(text.trim());
    if (q.length < 2) return [];
    const digits = phoneDigits(text);
    return this.contacts()
      .filter((c) => {
        if (normalizeText(`${c.name} ${c.company} ${c.email} ${peopleText(c.people)}`).includes(q)) return true;
        return digits.length >= 3 && allPhones(c).some((p) => phoneDigits(p).includes(digits));
      })
      .sort((a, b) => {
        const sa = normalizeText(a.name).startsWith(q) ? 0 : 1;
        const sb = normalizeText(b.name).startsWith(q) ? 0 : 1;
        return (
          Number(a.archived) - Number(b.archived) ||
          sa - sb ||
          Number(this.isCustomer(b.id)) - Number(this.isCustomer(a.id)) ||
          a.name.localeCompare(b.name)
        );
      })
      .slice(0, max);
  }

  /** Busca un contacto existente con el mismo email o con ese teléfono entre los suyos. */
  findMatch(email: string, phone: string): Contact | null {
    const e = normEmail(email);
    return this.contacts().find((c) => (e && c.email && normEmail(c.email) === e) || hasPhone(c, phone)) ?? null;
  }

  /** Actualiza el contacto y su copia en cada lead y follow-up pendiente. */
  async update(contact: Contact, patch: ContactDraft, custom?: CustomValues): Promise<void> {
    const phone = normalizePhone(patch.phone);
    // Cambiar el principal desde el formulario conserva su etiqueta y los demás números.
    const phones = phone === contact.phone ? null : replacePrimary(contact, phone);
    const data = {
      name: patch.name.trim(),
      company: patch.company.trim(),
      email: normEmail(patch.email),
      phone: phones?.phone ?? phone,
      address: patch.address.trim(),
      assigneeId: patch.assigneeId,
      notes: patch.notes.trim(),
    };
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('contacts', contact.id), {
      ...data,
      ...(patch.role !== undefined ? { role: patch.role.trim().slice(0, MAX_ROLE) } : {}),
      ...(phones ? { otherPhones: phones.otherPhones, phoneLabels: phones.phoneLabels } : {}),
      ...(custom ? { custom } : {}),
      updatedAt: serverTimestamp(),
    });
    this.copyToLeads(batch, contact, data);
    await batch.commit();
  }

  /** La copia del contacto en cada lead suyo y en sus follow-ups pendientes, en el mismo lote. */
  private copyToLeads(batch: WriteBatch, contact: Contact, data: Pick<Contact, 'name' | 'company' | 'email' | 'phone'>): void {
    for (const l of this.leadsService.leads().filter((l) => l.contactId === contact.id)) {
      batch.update(this.tenant.doc('leads', l.id), {
        name: data.name,
        company: data.company,
        email: data.email,
        phone: data.phone,
        updatedAt: serverTimestamp(),
      });
      for (const fu of this.followUps.forLead(l.id)) {
        batch.update(this.tenant.doc('followups', fu.id), { leadName: data.name, company: data.company });
      }
    }
  }

  /**
   * Guarda las personas del contacto (añadir, editar, quitar, pasar un teléfono a persona). Si
   * cambia la principal, el contacto toma su nombre, teléfono y email, y lo copia a sus negocios
   * en el mismo lote, como `update`.
   */
  async savePeople(contact: Contact, next: PeoplePatch | PrimaryPatch | (PeoplePatch & Pick<PhoneSet, 'otherPhones' | 'phoneLabels'>)): Promise<void> {
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('contacts', contact.id), { ...next, updatedAt: serverTimestamp() });
    if ('name' in next) this.copyToLeads(batch, contact, { name: next.name, company: contact.company, email: next.email, phone: next.phone });
    await batch.commit();
  }

  /**
   * Guarda los teléfonos del contacto (añadir, quitar, cambiar el principal o una etiqueta). Si
   * cambia el principal, lo copia a sus negocios en el mismo lote, como `update`.
   */
  async savePhones(contact: Contact, next: PhoneSet): Promise<void> {
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('contacts', contact.id), {
      phone: next.phone,
      otherPhones: next.otherPhones,
      phoneLabels: next.phoneLabels,
      updatedAt: serverTimestamp(),
    });
    if (next.phone !== contact.phone) {
      for (const l of this.leadsService.leads().filter((l) => l.contactId === contact.id)) {
        batch.update(this.tenant.doc('leads', l.id), { phone: next.phone, updatedAt: serverTimestamp() });
      }
    }
    await batch.commit();
  }

  /**
   * Solo admin: archiva el contacto (deja de aparecer en la lista, conserva su historial).
   * Sus negocios abiertos pasan a Perdido con `reason` y sus follow-ups pendientes se
   * cancelan en el mismo batch, para que ningún lead activo quede sin próxima acción.
   */
  async archive(contact: Contact, reason: string): Promise<void> {
    const uid = this.auth.uid();
    const open = this.leadsService.leads().filter((l) => l.contactId === contact.id && !isClosed(l.stage));
    const batch = writeBatch(this.db);
    for (const l of open) {
      batch.update(this.tenant.doc('leads', l.id), {
        stage: 'lost',
        lostReason: reason,
        wonAt: null,
        lostAt: serverTimestamp(),
        nextFollowUpAt: null,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(this.tenant.col('leads', l.id, 'activities')), {
        type: 'stage',
        from: l.stage,
        to: 'lost',
        body: reason,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
      for (const fu of this.followUps.forLead(l.id)) batch.update(this.tenant.doc('followups', fu.id), { status: 'cancelled' });
    }
    // Un admin ve todos los leads: si había abiertos, ya no queda ninguno.
    batch.update(this.tenant.doc('contacts', contact.id), {
      archived: true,
      archivedAt: serverTimestamp(),
      ...(open.length ? { openBy: {} } : {}),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  }

  /** Vuelve a mostrar el contacto. Sus negocios perdidos siguen perdidos. */
  unarchive(contact: Contact): Promise<void> {
    return updateDoc(this.tenant.doc('contacts', contact.id), { archived: false, archivedAt: null, updatedAt: serverTimestamp() });
  }

  /**
   * Solo admin: borra el contacto con todos sus negocios (también ventas ganadas), su historial,
   * sus follow-ups y sus facturas anuladas, y lo anota en el registro de borrados. Una venta con
   * factura vigente lo impide: primero se anula la factura.
   */
  async remove(contact: Contact): Promise<CascadeCounts> {
    const leads = this.leadsService.leads().filter((l) => l.contactId === contact.id);
    if (leads.some((l) => l.invoiceId)) throw new Error(t('contact.deleteInvoiced'));
    let counts: CascadeCounts = { deals: leads.length };
    for (const l of leads) counts = addCounts(counts, await this.leadsService.remove(l, true));
    const batch = writeBatch(this.db);
    batch.delete(this.tenant.doc('contacts', contact.id));
    this.deletions.record(batch, {
      kind: 'contact',
      refId: contact.id,
      label: [contact.name, contact.company].filter(Boolean).join(' · '),
      detail: cascadeDetail(counts),
      snapshot: { contact, deals: leads },
    });
    await batch.commit();
    return counts;
  }

  /**
   * Carga las filas de un listado como contactos nuevos de `assigneeId` (un vendedor, siempre
   * a su nombre). Ninguno lleva negocio todavía: aún no se sabe si sirven. Los que traen
   * teléfono quedan "por llamar" (la persona se pregunta al llamar); el resto, "por completar".
   * Va en lotes de 100 para no pasar el límite de las reglas. Devuelve cuántos entraron.
   */
  async importRows(
    rows: ImportRow[],
    assigneeId: string,
    onProgress?: (done: number) => void,
    customDefs: readonly FieldDef[] = [],
  ): Promise<number> {
    const uid = this.auth.uid();
    const owner = (this.auth.isAdmin() && assigneeId) || uid;
    for (let i = 0; i < rows.length; i += 100) {
      const batch = writeBatch(this.db);
      for (const r of rows.slice(i, i + 100)) {
        batch.set(doc(this.tenant.col('contacts')), this.prospectData(r, owner, customFromRow(r, customDefs).values));
      }
      await batch.commit();
      onProgress?.(Math.min(rows.length, i + 100));
    }
    return rows.length;
  }

  /**
   * Un prospecto suelto, aún sin hablar con él (p. ej. sacado de Google Maps): entra en las
   * colas como una fila de un listado, sin negocio. Con teléfono queda "por llamar"; sin él,
   * "por completar". Devuelve su id.
   */
  async addProspect(r: Omit<ImportRow, 'line' | 'custom'>, assigneeId: string): Promise<string> {
    const owner = (this.auth.isAdmin() && assigneeId) || this.auth.uid();
    const ref = doc(this.tenant.col('contacts'));
    const batch = writeBatch(this.db);
    batch.set(ref, this.prospectData({ ...r, line: 1, custom: {} }, owner, {}));
    await batch.commit();
    return ref.id;
  }

  /**
   * Un contacto que ya existe vuelve a la cola para llamarlo (o completarlo si no tiene
   * teléfono), sin abrir negocio. Si estaba archivado, se reactiva.
   */
  async queueToCall(contact: Contact): Promise<void> {
    const ready = readyToCall(contact);
    await updateDoc(this.tenant.doc('contacts', contact.id), {
      toCall: ready,
      toComplete: !ready,
      ...(contact.archived ? { archived: false, archivedAt: null } : {}),
      updatedAt: serverTimestamp(),
    });
  }

  /** Datos de un contacto nuevo de las colas (listado o prospecto suelto). */
  private prospectData(r: ImportRow, owner: string, custom: CustomValues): Record<string, unknown> {
    const complete = readyToCall(r);
    return {
      statsV: STATS_VERSION,
      wonCount: 0,
      wonTotal: 0,
      firstWonAt: null,
      openBy: {},
      // Sin persona, el contacto se llama como el negocio hasta que se sepa con quién hablar.
      name: r.person || r.business,
      company: r.person ? r.business : '',
      email: normEmail(r.email),
      phone: normalizePhone(r.phone),
      address: r.address.trim(),
      notes: r.notes.trim(),
      assigneeId: owner,
      toComplete: !complete,
      toCall: complete,
      callAttempts: 0,
      ...(Object.keys(custom).length ? { custom } : {}),
      createdBy: this.auth.uid(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  }

  /**
   * Completa contactos que ya existían con lo que trae un listado: la dirección si no tenían, y
   * el teléfono elegido (ver `phonePatch`). Un contacto por completar que recibe teléfono pasa a
   * "Por llamar", como al completarlo a mano. Un teléfono principal nuevo se copia a sus negocios
   * en el mismo lote, como `update`. Lotes de 40 contactos (cada uno arrastra sus negocios).
   * Devuelve cuántos cambiaron y cuántos pasaron a "Por llamar".
   */
  async updateFromList(updates: readonly { contact: Contact; address?: string; phone?: { number: string; mode: PhoneMode | 'fill' } }[]): Promise<{ updated: number; toCall: number }> {
    let updated = 0;
    let toCall = 0;
    for (let i = 0; i < updates.length; i += 40) {
      const batch = writeBatch(this.db);
      let writes = 0;
      for (const u of updates.slice(i, i + 40)) {
        const c = u.contact;
        const address = c.address.trim() ? '' : (u.address ?? '').trim().slice(0, 500);
        const phones = u.phone ? phonePatch(c, normalizePhone(u.phone.number), u.phone.mode) : null;
        if (!address && !phones) continue;
        const ready = !!phones?.phone && c.toComplete && !c.archived;
        batch.update(this.tenant.doc('contacts', c.id), {
          ...(address ? { address } : {}),
          ...(phones ?? {}),
          ...(ready ? { toComplete: false, toCall: true } : {}),
          updatedAt: serverTimestamp(),
        });
        if (phones && phones.phone !== c.phone) this.copyToLeads(batch, c, { name: c.name, company: c.company, email: c.email, phone: phones.phone });
        updated++;
        writes++;
        if (ready) toCall++;
      }
      if (writes) await batch.commit();
    }
    return { updated, toCall };
  }

  /**
   * Guarda lo que se encontró de un contacto por completar. Con teléfono pasa a "por llamar",
   * aunque falte la persona. Devuelve si quedó listo para llamar.
   */
  async complete(contact: Contact, found: { person: string; phone: string; email: string }): Promise<boolean> {
    const person = found.person.trim();
    const phone = normalizePhone(found.phone);
    // El negocio es el nombre que traía mientras faltaba la persona.
    const business = contact.company.trim() || contact.name;
    const ready = readyToCall({ phone });
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('contacts', contact.id), {
      name: person || business,
      company: person ? business : '',
      phone,
      email: normEmail(found.email),
      ...(ready ? { toComplete: false, toCall: true } : {}),
      updatedAt: serverTimestamp(),
    });
    // Para Reportes cuenta cuando queda listo para llamar (antes solo se guardó a medias).
    if (ready && contact.toComplete) this.prospecting.log(batch, { ...contact, name: person || business, company: person ? business : '' }, 'completed');
    await batch.commit();
    return ready;
  }

  /**
   * La persona con quien hablar, apuntada desde "Por llamar" (el contacto entró solo con el
   * teléfono). El negocio pasa a `company`, como al completarlo.
   */
  setPerson(contact: Contact, person: string): Promise<void> {
    const name = person.trim();
    const business = contact.company.trim() || contact.name;
    return updateDoc(this.tenant.doc('contacts', contact.id), { name, company: business, updatedAt: serverTimestamp() });
  }

  /** Llamada sin respuesta desde la cola: se apunta el intento y el contacto pasa al final. */
  noAnswer(contact: Contact): Promise<void> {
    const batch = writeBatch(this.db);
    batch.update(this.tenant.doc('contacts', contact.id), {
      callAttempts: contact.callAttempts + 1,
      lastCallAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    this.prospecting.log(batch, contact, 'no-answer');
    return batch.commit();
  }

  /**
   * No le sirve: sale de la cola. Un admin lo archiva (no tiene negocios); un vendedor, que no
   * puede archivar, solo lo saca de la cola y queda como prospecto.
   */
  async discard(contact: Contact): Promise<void> {
    const batch = writeBatch(this.db);
    const ref = this.tenant.doc('contacts', contact.id);
    if (this.auth.isAdmin()) {
      batch.update(ref, { toCall: false, toComplete: false, archived: true, archivedAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      batch.update(ref, { toCall: false, toComplete: false, updatedAt: serverTimestamp() });
    }
    this.prospecting.log(batch, contact, 'discarded');
    await batch.commit();
  }

  /**
   * Crea un contacto por cada persona de los leads antiguos (agrupando por email o teléfono)
   * y los vincula. Se puede repetir: solo toca leads sin contacto.
   */
  async migrateLegacy(): Promise<number> {
    const pending = this.unlinkedLeads();
    if (!pending.length) return 0;
    const uid = this.auth.uid();
    const known = [...this.contacts()];
    const ops: { kind: 'contact'; id: string; data: Record<string, unknown> }[] = [];
    const links: { leadId: string; contactId: string }[] = [];

    // Del más antiguo al más nuevo, para que el contacto tome los datos del primer lead.
    const ordered = [...pending].sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0));
    for (const l of ordered) {
      const e = normEmail(l.email);
      let match = known.find((c) => (e && normEmail(c.email) === e) || hasPhone(c, l.phone));
      if (!match) {
        const ref = doc(this.tenant.col('contacts'));
        match = {
          id: ref.id,
          name: l.name,
          company: l.company,
          email: e,
          phone: l.phone,
          otherPhones: [],
          phoneLabels: {},
          role: '',
          people: [],
          peoplePhones: [],
          address: '',
          assigneeId: l.assigneeId,
          notes: '',
          toComplete: false,
          toCall: false,
          callAttempts: 0,
          lastCallAt: null,
          createdBy: uid,
          createdAt: null,
          updatedAt: null,
          stats: null,
          archived: false,
          archivedAt: null,
          custom: {},
        };
        known.push(match);
        ops.push({
          kind: 'contact',
          id: ref.id,
          data: {
            name: match.name,
            company: match.company,
            email: match.email,
            phone: match.phone,
            assigneeId: match.assigneeId || uid,
            notes: '',
            createdBy: uid,
            createdAt: l.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        });
      }
      links.push({ leadId: l.id, contactId: match.id });
    }

    // Lotes de hasta 400 escrituras; cada contacto va en el mismo lote que su primer lead.
    let batch = writeBatch(this.db);
    let count = 0;
    const flush = async () => {
      if (count) await batch.commit();
      batch = writeBatch(this.db);
      count = 0;
    };
    const created = new Set<string>();
    for (const link of links) {
      if (!created.has(link.contactId)) {
        const op = ops.find((o) => o.id === link.contactId);
        if (op) batch.set(this.tenant.doc('contacts', op.id), op.data);
        created.add(link.contactId);
        count++;
      }
      batch.update(this.tenant.doc('leads', link.leadId), { contactId: link.contactId, updatedAt: serverTimestamp() });
      count++;
      if (count >= 400) await flush();
    }
    await flush();
    return links.length;
  }
}

function sum(m: Record<string, number>): number {
  return Object.values(m).reduce((a, b) => a + b, 0);
}

function sameOpenBy(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}
