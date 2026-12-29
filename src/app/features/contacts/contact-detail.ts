import { Component, Injector, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { dealServices, dealTitle } from '../../core/deal-lines';
import { FormField, email, form, maxLength, required, submit } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { LucideDynamicIcon } from '@lucide/angular';
import { CloseDeal } from '../../shared/close-deal';
import { ActivitiesService } from '../../core/activities.service';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { MAX_ROLE } from '../../core/contact-people';
import { ContactsService } from '../../core/contacts.service';
import { agoLabel, fullLabel, moneyLabel } from '../../core/dates';
import { LiveQuery, firestoreErrorMessage } from '../../core/firestore-utils';
import { FollowUpsService } from '../../core/followups.service';
import { intlLocale, t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { Activity, Contact, ContactDraft, Lead, activityLabel, lostReasonLabel, sourceLabel, stageMeta, tierLabel, wonDate } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { UiService } from '../../core/ui.service';
import { ChannelIcon } from '../../shared/channel-icon';
import { mailHref, mapHref, telHref, whatsappHref } from '../../shared/contact-links';
import { EmptyState } from '../../shared/empty-state';
import { FollowUpItem } from '../../shared/followup-item';
import { ScheduleForm } from '../../shared/schedule-form';
import { StageBadge } from '../../shared/stage-badge';
import { UnsavedChanges } from '../../core/unsaved-changes';
import { contactMissing, missingKey } from '../../core/contact-import';
import { FieldDef, dueInfo, formatValue, fromInput, invalidInput, mergeValues, missingRequired, toInput } from '../../core/custom-fields';
import { FieldsService } from '../../core/fields.service';
import { CustomFieldsForm } from '../../shared/custom-fields-form';
import { CustomValuesList } from '../../shared/custom-values';
import { ContactPeople } from '../../shared/contact-people';
import { ContactPhones } from '../../shared/contact-phones';
import { PhoneInput } from '../../shared/phone-input';
import { CompanyPhone, companyNotPhone } from '../../shared/company-phone';
import { formatPhone } from '../../core/phone';


interface HistoryEntry extends Activity {
  lead: Lead;
}

/** Ficha del cliente: sus negocios abiertos, lo que ya compró y todo su historial junto. */
@Component({
  selector: 'app-contact-detail',
  imports: [CloseDeal, ScheduleForm, ContactPhones, CompanyPhone, ContactPeople, PhoneInput, RouterLink, FormField, ChannelIcon, EmptyState, FollowUpItem, StageBadge, CustomFieldsForm, CustomValuesList, LucideDynamicIcon],
  templateUrl: './contact-detail.html',
})
export class ContactDetail {
  /** Viene de la ruta `/contacts/:id`. */
  readonly id = input.required<string>();

  private readonly clock = inject(Clock);
  protected readonly contacts = inject(ContactsService);
  private readonly activitiesService = inject(ActivitiesService);
  protected readonly followUps = inject(FollowUpsService);
  protected readonly members = inject(MembersService);
  protected readonly ui = inject(UiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  protected readonly fields = inject(FieldsService);

  protected readonly t = t;
  protected readonly lostLabel = lostReasonLabel;
  protected readonly money = moneyLabel;
  protected readonly tierName = tierLabel;

  protected readonly contact = computed(() => this.contacts.byId().get(this.id()));
  /** Los números del contacto aparte del principal del formulario (los demás y los de sus personas). */
  protected readonly otherPhones = computed(() => {
    const c = this.contact();
    return c ? [...c.otherPhones, ...c.peoplePhones] : [];
  });
  protected readonly map = computed(() => mapHref(this.contact()?.address ?? '', this.contact()?.company || this.contact()?.name));
  protected readonly loading = this.contacts.loading;
  protected readonly loadError = this.contacts.error;
  /** Origen de un negocio; si entró por un sitio web, con el nombre del sitio. */
  protected sourceOf(l: Lead): string {
    const label = sourceLabel(l.source);
    return l.source === 'web' && l.origin?.site ? `${label} · ${l.origin.site}` : label;
  }

  protected readonly summary = computed(() => this.contacts.summary(this.id()));
  /**
   * Por dónde llegó el contacto: el origen de su primer negocio (como el «Original source» del
   * contacto en HubSpot); cada negocio muestra además el suyo. Sin negocios, un contacto cargado
   * de un listado llegó por el listado.
   */
  protected readonly firstSource = computed(() => {
    const s = this.summary();
    const first = [...s.open, ...s.won, ...s.lost]
      .filter((l) => l.createdAt)
      .sort((a, b) => a.createdAt!.getTime() - b.createdAt!.getTime())[0];
    if (first) return this.sourceOf(first);
    const c = this.contact();
    return c && (c.toCall || c.toComplete) ? sourceLabel('list') : '';
  });
  /** Negocio abierto que se está cerrando desde su tarjeta (el mismo panel que en la ficha y el tablero). */
  protected readonly closing = signal<{ id: string; to: 'won' | 'lost' } | null>(null);
  /** Negocio abierto sin próxima acción cuyo formulario para programarla está abierto en su tarjeta. */
  protected readonly scheduling = signal<string | null>(null);
  protected readonly openValue = computed(() => this.summary().open.reduce((s, l) => s + l.value, 0));
  protected readonly othersNames = computed(() =>
    new Intl.ListFormat(intlLocale(), { type: 'conjunction' }).format(this.summary().othersOpen.map((uid) => this.members.name(uid))),
  );
  protected readonly showLost = signal(false);
  /** Confirmación en línea de archivar o eliminar (solo admin). */
  protected readonly confirming = signal<'archive' | 'delete' | null>(null);
  protected readonly busy = signal(false);
  protected readonly dealCount = computed(() => {
    const s = this.summary();
    return s.open.length + s.won.length + s.lost.length;
  });
  /** Ventas con factura vigente: hay que anularla antes de borrar al contacto. */
  protected readonly invoiced = computed(() => this.summary().won.filter((l) => l.invoiceId));
  /** Borrar a un cliente con ventas pide escribir su nombre. */
  protected readonly typed = signal('');
  protected readonly needsTyping = computed(() => this.summary().wonCount > 0);
  protected readonly typedOk = computed(() => {
    const name = this.contact()?.name.trim().toLocaleLowerCase() ?? '';
    return !this.needsTyping() || (!!name && this.typed().trim().toLocaleLowerCase() === name);
  });
  protected readonly editing = signal(false);

  /** Campos propios de la empresa en el contacto: lo escrito al editar y lo que había al abrir. */
  protected readonly customRaw = signal<Record<string, string>>({});
  private readonly customStart = signal('');
  protected readonly customErrors = signal(false);
  /** Campos de la venta marcados como columna: se ven en "Servicios comprados". */
  protected readonly saleColumns = computed(() => this.fields.sale().filter((f) => f.showInList));

  /** Qué le falta a un contacto del listado ("falta el teléfono"…), en minúsculas para la frase. */
  protected missingLabel(c: Contact): string {
    const key = missingKey(contactMissing(c));
    return key ? t(key).toLocaleLowerCase(intlLocale()) : '';
  }

  protected readonly tel = computed(() => telHref(this.contact()?.phone ?? ''));
  protected readonly wa = computed(() => whatsappHref(this.contact()?.phone ?? ''));
  protected readonly mail = computed(() => mailHref(this.contact()?.email ?? ''));

  /** Historial de cada lead del contacto, escuchado en vivo y mezclado por fecha. */
  private readonly histories = signal<{ lead: Lead; q: LiveQuery<Activity> }[]>([]);
  protected readonly history = computed<HistoryEntry[]>(() =>
    this.histories()
      .flatMap(({ lead, q }) => q.data().map((a) => ({ ...a, lead })))
      .sort((a, b) => (b.createdAt?.getTime() ?? Date.now()) - (a.createdAt?.getTime() ?? Date.now())),
  );
  protected readonly historyLoading = computed(() => this.histories().some(({ q }) => q.loading()));
  /** Algún historial no se pudo leer: lo que se ve puede estar incompleto. */
  protected readonly historyError = computed(() => this.histories().map(({ q }) => q.error()).find(Boolean) ?? null);
  protected readonly historyLimit = signal(15);

  protected readonly model = signal<ContactDraft & { role: string }>({ name: '', role: '', company: '', email: '', phone: '', address: '', assigneeId: '', notes: '' });
  protected readonly f = form(this.model, (p) => {
    required(p.name, { message: 'form.nameEmpty' });
    maxLength(p.role, MAX_ROLE);
    companyNotPhone(p.company);
    email(p.email, { message: 'form.emailInvalid' });
  });

  private readonly leadIds = computed(() => {
    const s = this.summary();
    return [...s.open, ...s.won, ...s.lost].map((l) => l.id).sort().join(',');
  });

  constructor() {
    inject(UnsavedChanges).watch(() => this.editing() && (this.f().dirty() || JSON.stringify(this.customRaw()) !== this.customStart()));
    effect((onCleanup) => {
      this.leadIds();
      const s = untracked(() => this.summary());
      const leads = [...s.open, ...s.won, ...s.lost];
      const entries = leads.map((lead) => ({ lead, q: this.activitiesService.watch(lead.id, 50) }));
      this.histories.set(entries);
      onCleanup(() => entries.forEach((e) => e.q.stop()));
    });
  }

  protected startEdit(): void {
    const c = this.contact();
    if (!c) return;
    this.model.set({ name: c.name, role: c.role, company: c.company, email: c.email, phone: formatPhone(c.phone), address: c.address, assigneeId: c.assigneeId, notes: c.notes });
    this.f().reset();
    const raw: Record<string, string> = {};
    for (const def of this.fields.contact()) raw[def.id] = toInput(def, c.custom[def.id]);
    this.customRaw.set(raw);
    this.customStart.set(JSON.stringify(raw));
    this.customErrors.set(false);
    this.editing.set(true);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const c = this.contact();
    if (!c) return;
    const defs = this.fields.contact();
    const raw = this.customRaw();
    const next: Record<string, ReturnType<typeof fromInput>> = {};
    for (const def of defs) next[def.id] = fromInput(def, raw[def.id] ?? '');
    const custom = mergeValues(c.custom, defs, next);
    if (defs.some((def) => invalidInput(def, raw[def.id] ?? '')) || missingRequired(defs, custom).length) {
      this.customErrors.set(true);
      return;
    }
    await submit(this.f, async () => {
      try {
        await this.contacts.update(c, this.model(), defs.length ? custom : undefined);
        this.editing.set(false);
        this.toast.show(t('detail.saved'));
      } catch (err) {
        this.toast.error(firestoreErrorMessage(err));
      }
      return undefined;
    });
  }

  /** Abre la confirmación en línea y lleva el foco a su pregunta; al cerrar, vuelve al botón. */
  protected openConfirm(kind: 'archive' | 'delete'): void {
    this.typed.set('');
    this.confirming.set(kind);
    this.focusLater('confirm-title');
  }
  protected closeConfirm(): void {
    const kind = this.confirming();
    this.confirming.set(null);
    if (kind) this.focusLater(kind === 'archive' ? 'manage-archive' : 'manage-delete');
  }
  private focusLater(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }

  protected async archive(c: Contact): Promise<void> {
    this.busy.set(true);
    try {
      await this.contacts.archive(c, t('contact.archivedReason'));
      this.confirming.set(null);
      this.focusLater('archived-banner');
      this.toast.show(t('contact.archivedMsg', { name: c.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async unarchive(c: Contact): Promise<void> {
    try {
      await this.contacts.unarchive(c);
      this.focusLater('manage-archive');
      this.toast.show(t('contact.unarchived', { name: c.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  protected async remove(c: Contact): Promise<void> {
    this.busy.set(true);
    try {
      await this.contacts.remove(c);
      this.toast.show(t('contact.deleted', { name: c.name }));
      this.confirming.set(null);
      void this.router.navigateByUrl('/contacts');
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Al cerrar o cancelar, el foco vuelve al botón (si el negocio sigue abierto) o al título de la sección. */
  protected closeDone(leadId: string): void {
    const to = this.closing()?.to;
    this.closing.set(null);
    afterNextRender(
      () => (document.getElementById(`close-${to}-${leadId}`) ?? document.getElementById('open-title'))?.focus(),
      { injector: this.injector },
    );
  }

  /** Al cancelar, el foco vuelve al botón «Programar una». */
  protected scheduleDone(leadId: string): void {
    this.scheduling.set(null);
    afterNextRender(() => document.getElementById(`schedule-${leadId}`)?.focus(), { injector: this.injector });
  }

  protected nextFor(lead: Lead) {
    return this.followUps.forLead(lead.id)[0] ?? null;
  }

  protected dealServices(l: Lead): string {
    return dealServices(l) || t('lead.noService');
  }

  protected dealTitle(l: Lead): string {
    return dealTitle(l) || t('lead.noService');
  }

  protected dateLabel(d: Date | null): string {
    return d ? new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(d).replace('.', '') : '—';
  }
  protected wonOn(l: Lead): string {
    return this.dateLabel(wonDate(l));
  }
  protected since(): string {
    const d = this.summary().customerSince;
    return d ? new Intl.DateTimeFormat(intlLocale(), { month: 'short', year: 'numeric' }).format(d).replace('.', '') : '';
  }
  protected ago(d: Date | null): string {
    return agoLabel(d, this.clock.now());
  }
  protected activityLabel(a: Activity): string {
    return a.personName ? `${activityLabel(a.type)} ${t('people.withName', { name: a.personName })}` : activityLabel(a.type);
  }
  protected activityBody(a: HistoryEntry): string {
    if (a.type === 'created' && (a.body === a.lead.serviceName || a.body === dealServices(a.lead))) return '';
    if (a.type === 'stage' && a.from && a.to && a.to !== 'lost') return `${stageMeta(a.from).label} → ${stageMeta(a.to).label}`;
    return a.body;
  }
  protected full = fullLabel;

  protected fieldValue(def: FieldDef, l: Lead): string {
    return formatValue(def, l.custom[def.id]);
  }
  protected fieldDue(def: FieldDef, l: Lead) {
    return dueInfo(def, l.custom[def.id], this.clock.now());
  }
}
