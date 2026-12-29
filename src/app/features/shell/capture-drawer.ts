import { CustomValues, fromInput, invalidInput, mergeValues, missingRequired } from '../../core/custom-fields';
import { FieldsService } from '../../core/fields.service';
import { CustomFieldsForm } from '../../shared/custom-fields-form';
import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';
import { FormField, email, form, required, submit } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { RouterLink } from '@angular/router';
import { LucideDynamicIcon } from '@lucide/angular';
import { CatalogService } from '../../core/catalog.service';
import { ContactsService } from '../../core/contacts.service';
import { moneyLabel, qtyLabel, unitPriceLabel } from '../../core/dates';
import { AuthService } from '../../core/auth.service';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { FollowUpsService } from '../../core/followups.service';
import { I18nKey, t } from '../../core/i18n/i18n';
import { IconName } from '../../shared/icons';
import { LeadsService } from '../../core/leads.service';
import { MembersService } from '../../core/members.service';
import { EditLine, linesOfficial, linesPricing, linesValue, pricedLines } from '../../core/deal-lines';
import { Contact, ContactChannel, LeadSource, OPEN_STAGES, pickableSources, SaleTier, Stage } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { UiService } from '../../core/ui.service';
import { ChannelPicker } from '../../shared/channel-picker';
import { LinesEditor } from '../../shared/lines-editor';
import { TierPicker } from '../../shared/tier-picker';
import { WhenPicker } from '../../shared/when-picker';
import { presetDate } from '../../core/dates';
import { UnsavedChanges } from '../../core/unsaved-changes';
import { PhonePipe } from '../../shared/phone-pipe';
import { PhoneInput } from '../../shared/phone-input';
import { CompanyPhone, companyNotPhone } from '../../shared/company-phone';
import { formatPhone } from '../../core/phone';

interface CaptureModel {
  name: string;
  company: string;
  address: string;
  phone: string;
  email: string;
  source: LeadSource;
  stage: Stage;
  assigneeId: string;
  notes: string;
  detail: string;
}

function emptyModel(uid: string): CaptureModel {
  return {
    name: '',
    company: '',
    address: '',
    phone: '',
    email: '',
    source: 'manual',
    stage: 'new',
    assigneeId: uid,
    notes: '',
    detail: '',
  };
}

/**
 * Captura rápida: quién (o un contacto que ya existe), qué servicio quiere y cómo quedó.
 * "Le interesa" programa la primera próxima acción (por defecto, para que ningún negocio
 * nazca huérfano); "Vendido" lo guarda ya ganado, con la postventa programada.
 * Crea el contacto y su negocio en un solo paso.
 */
@Component({
  selector: 'app-capture-drawer',
  imports: [PhonePipe, PhoneInput, CompanyPhone, CustomFieldsForm, FormField, RouterLink, ChannelPicker, WhenPicker, TierPicker, LinesEditor, LucideDynamicIcon],
  templateUrl: './capture-drawer.html',
})
export class CaptureDrawer {
  protected readonly ui = inject(UiService);
  protected readonly auth = inject(AuthService);
  private readonly leads = inject(LeadsService);
  private readonly followUps = inject(FollowUpsService);
  protected readonly members = inject(MembersService);
  protected readonly catalog = inject(CatalogService);
  protected readonly contacts = inject(ContactsService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly t = t;
  protected readonly sources = pickableSources();
  protected readonly stages = OPEN_STAGES;

  protected readonly model = signal<CaptureModel>(emptyModel(''));
  protected readonly f = form(this.model, (p) => {
    required(p.name, { message: 'form.nameRequired' });
    companyNotPhone(p.company);
    email(p.email, { message: 'form.emailInvalid' });
  });

  /** Contacto elegido en el buscador o al abrir desde su ficha ("Nuevo negocio"). */
  protected readonly chosenId = signal<string | null>(null);
  protected readonly fixedContact = computed(() => {
    const id = this.chosenId();
    return id ? (this.contacts.byId().get(id) ?? null) : null;
  });

  // Buscador "¿Para quién?": sugiere contactos mientras se escribe el nombre.
  protected readonly suggestOpen = signal(false);
  protected readonly activeIndex = signal(0);
  protected readonly suggestions = computed(() => this.contacts.search(this.model().name));
  /** Opciones del listbox: los contactos y, al final, "nuevo contacto". */
  protected readonly optionCount = computed(() => this.suggestions().length + 1);
  /** Con 2+ letras la lista se abre siempre: si nadie coincide, ofrece solo "Nuevo contacto". */
  protected readonly showSuggestions = computed(() => this.suggestOpen() && this.model().name.trim().length >= 2);
  /** Contacto existente con el mismo email o teléfono que lo escrito. */
  protected readonly match = computed<Contact | null>(() => {
    if (this.fixedContact()) return null;
    const m = this.model();
    return this.contacts.findMatch(m.email, m.phone);
  });
  /** Ante una coincidencia: añadir el negocio a ese contacto o crear otro. */
  protected readonly useMatch = signal(true);
  protected readonly targetContact = computed(() => this.fixedContact() ?? (this.useMatch() ? this.match() : null));

  /** Bronce por defecto; en empresas que venden a precio final, sin categoría. */
  protected readonly tier = linkedSignal<SaleTier>(() => this.catalog.defaultTier());
  /** Servicios que quiere comprar (uno o varios) y su precio oficial de hoy. */
  protected readonly lines = signal<EditLine[]>([{ serviceId: '', quantity: 1 }]);
  protected readonly priced = computed(() => pricedLines(this.lines(), this.catalog.byId()));
  protected readonly official = computed(() => linesOfficial(this.priced()));
  protected readonly money = moneyLabel;
  protected readonly unitPrice = unitPriceLabel;
  protected readonly qty = qtyLabel;
  protected readonly value = computed(() => linesValue(this.priced(), this.catalog.rate(this.tier())));

  /**
   * Cómo quedó: "prospect" = aún no contactado (va a la cola Por llamar, sin negocio, como el
   * lead sin calificar de los CRM), "open" = le interesa (sigue con próxima acción), "won" = ya compró.
   */
  protected readonly outcome = signal<'prospect' | 'open' | 'won'>('open');
  protected readonly sold = computed(() => this.outcome() === 'won');
  protected readonly outcomes = [
    { id: 'prospect', icon: 'phone', label: 'capture.prospect', hint: 'capture.prospectHint' },
    { id: 'open', icon: 'calendar-clock', label: 'capture.interested', hint: 'capture.interestedHint' },
    { id: 'won', icon: 'badge-check', label: 'capture.sold', hint: 'capture.soldHint' },
  ] as const satisfies readonly { id: 'prospect' | 'open' | 'won'; icon: IconName; label: I18nKey; hint: I18nKey }[];
  protected readonly prospect = computed(() => this.outcome() === 'prospect');
  /** Aún no contactado: sin teléfono no se puede llamar, así que queda por completar. */
  protected readonly prospectQueue = computed<'call' | 'complete'>(() => {
    const phone = this.targetContact()?.phone ?? this.model().phone;
    return phone.trim() ? 'call' : 'complete';
  });
  protected readonly postSale = signal(true);
  private readonly fields = inject(FieldsService);
  /** Vendido: los campos de la venta (Ajustes → Campos) de los servicios elegidos. */
  protected readonly saleFields = computed(() => (this.sold() ? this.fields.for('sale', this.priced().map((l) => l.serviceId)) : []));
  protected readonly customRaw = signal<Record<string, string>>({});
  protected readonly customErrors = signal(false);
  /** Una venta necesita saber qué se vendió (si hay catálogo). */
  /** Un negocio es un servicio para un contacto: con catálogo, siempre se elige al menos uno. */
  protected readonly needService = computed(() => !this.prospect() && this.catalog.active().length > 0 && !this.priced().length);
  protected readonly showNeedService = signal(false);

  protected readonly scheduleNext = signal(true);
  protected readonly nextAt = signal(presetDate('tomorrow', new Date()));
  protected readonly nextChannel = signal<ContactChannel>('call');
  protected readonly nextNote = signal('');
  protected readonly saveError = signal<string | null>(null);
  /** Pregunta en línea antes de cerrar si ya se escribió algo (Esc, fondo, Cancelar). */
  protected readonly confirmDiscard = signal(false);

  /** Hay algo escrito que se perdería al cerrar. Los datos que vienen de la ficha del contacto no cuentan. */
  private readonly hasDraft = computed(() => {
    const m = this.model();
    const typedContact = !this.ui.captureContactId() && [m.name, m.company, m.address, m.phone, m.email].some((v) => v.trim());
    return typedContact || this.lines().some((l) => l.serviceId) || !!m.detail.trim() || !!m.notes.trim() || !!this.nextNote().trim();
  });

  constructor() {
    inject(UnsavedChanges).watch(() => this.ui.captureOpen() && this.hasDraft());
    effect(() => {
      const el = this.dialog().nativeElement;
      if (this.ui.captureOpen()) {
        if (!el.open) {
          this.reset();
          el.showModal();
        }
      } else if (el.open) {
        el.close();
      }
    });
  }

  protected onNameInput(): void {
    this.suggestOpen.set(true);
    this.activeIndex.set(0);
  }

  protected onNameKey(event: KeyboardEvent): void {
    if (!this.showSuggestions()) return;
    const n = this.optionCount();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activeIndex.update((i) => (i + 1) % n);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeIndex.update((i) => (i - 1 + n) % n);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const c = this.suggestions()[this.activeIndex()];
      if (c) this.choose(c);
      else this.chooseNew();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.suggestOpen.set(false);
    }
  }

  protected choose(c: Contact): void {
    this.chosenId.set(c.id);
    this.suggestOpen.set(false);
    this.model.update((m) => ({ ...m, name: c.name, company: c.company, address: c.address, email: c.email, phone: formatPhone(c.phone), assigneeId: this.ownerOf(c) }));
    // Directo a "qué quiere comprar".
    this.focusLater(() => document.getElementById('c-service')?.focus());
  }

  /** Contacto nuevo: cierra la lista y sigue con sus datos. */
  protected chooseNew(): void {
    this.suggestOpen.set(false);
    this.focusLater(() => document.getElementById('c-phone')?.focus());
  }

  /** Vuelve a la búsqueda (solo si no se abrió desde la ficha del contacto). */
  protected unchoose(): void {
    this.chosenId.set(null);
    this.model.update((m) => ({ ...m, name: '', company: '', address: '', email: '', phone: '' }));
    this.focusLater(() => document.getElementById('c-name')?.focus());
  }

  protected boughtLabel(n: number): string {
    return n === 1 ? t('capture.bought1') : t('capture.boughtN', { n });
  }

  protected close(): void {
    this.ui.captureOpen.set(false);
    this.ui.captureContactId.set(null);
  }

  /** Cerrar sin guardar: si hay algo escrito, primero se pregunta en el pie del panel. */
  protected requestClose(): void {
    if (!this.hasDraft() || this.confirmDiscard()) {
      this.close();
      return;
    }
    this.confirmDiscard.set(true);
    this.focusLater(() => document.getElementById('c-keep')?.focus());
  }

  /** Esc nativo del <dialog>: se detiene para preguntar; un segundo Esc ya cierra. */
  protected onCancel(event: Event): void {
    if (this.hasDraft() && !this.confirmDiscard()) {
      event.preventDefault();
      this.requestClose();
    }
  }

  protected keepEditing(): void {
    this.confirmDiscard.set(false);
    this.focusLater(() => document.getElementById('c-name')?.focus() ?? document.getElementById('c-service')?.focus());
  }

  protected onBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.requestClose();
  }

  protected async save(event: Event, openAfter: boolean): Promise<void> {
    event.preventDefault();
    this.saveError.set(null);
    if (this.needService()) {
      this.showNeedService.set(true);
      document.getElementById('c-service')?.focus();
      return;
    }
    let custom: CustomValues | undefined;
    const defs = this.saleFields();
    if (defs.length) {
      const raw = this.customRaw();
      const next: Record<string, ReturnType<typeof fromInput>> = {};
      for (const def of defs) next[def.id] = fromInput(def, raw[def.id] ?? '');
      custom = mergeValues({}, defs, next);
      if (defs.some((def) => invalidInput(def, raw[def.id] ?? '')) || missingRequired(defs, custom).length) {
        this.customErrors.set(true);
        this.saveError.set(t('close.saleFieldsMissing'));
        return;
      }
    }
    if (this.prospect()) {
      await submit(this.f, () => this.saveProspect(openAfter));
      return;
    }
    await submit(this.f, async () => {
      try {
        const m = this.model();
        const contact = this.targetContact();
        const lines = this.priced();
        const pricing = lines.length ? linesPricing(lines, this.tier(), this.catalog.rate(this.tier())) : null;
        const person = contact ?? m;
        const { leadId: id } = await this.leads.create({
          contactId: contact?.id ?? null,
          contact: {
            name: person.name,
            company: person.company,
            email: person.email,
            phone: person.phone,
            address: contact?.address ?? m.address,
            assigneeId: m.assigneeId,
            notes: '',
          },
          source: m.source,
          stage: this.sold() ? 'won' : m.stage,
          assigneeId: m.assigneeId,
          notes: m.notes,
          detail: m.detail,
          pricing,
          firstFollowUp: this.firstFollowUp(),
          custom,
        });
        this.toast.show(t(this.sold() ? 'capture.savedSale' : 'capture.saved', { name: person.name }), {
          action: openAfter ? undefined : { label: t('common.open'), run: () => this.router.navigate(['/leads', id]) },
        });
        this.close();
        if (openAfter) void this.router.navigate(['/leads', id]);
      } catch (err) {
        this.saveError.set(firestoreErrorMessage(err));
      }
      return undefined;
    });
  }

  /**
   * Aún no contactado: el contacto entra en Por llamar (o Por completar, sin teléfono) sin
   * abrir negocio; «Le interesa» en esa cola lo abrirá cuando hable con él.
   */
  private async saveProspect(openAfter: boolean): Promise<undefined> {
    try {
      const m = this.model();
      const existing = this.targetContact();
      const queue = this.prospectQueue();
      let id: string;
      if (existing) {
        await this.contacts.queueToCall(existing);
        id = existing.id;
      } else {
        id = await this.contacts.addProspect(
          { business: m.company, person: m.name, phone: m.phone, email: m.email, address: m.address, notes: m.notes },
          m.assigneeId,
        );
      }
      const path = queue === 'call' ? '/contacts/call' : '/contacts/complete';
      const open = () => this.router.navigate([path], { queryParams: { id } });
      const name = existing?.name ?? m.name;
      this.toast.show(t(queue === 'call' ? 'capture.savedToCall' : 'capture.savedToComplete', { name }), {
        action: openAfter ? undefined : { label: t('common.open'), run: () => void open() },
      });
      this.close();
      if (openAfter) void open();
    } catch (err) {
      this.saveError.set(firestoreErrorMessage(err));
    }
    return undefined;
  }

  /** Vendido: la postventa (si se deja marcada). Le interesa: la próxima acción elegida. */
  private firstFollowUp(): { dueAt: Date; channel: ContactChannel; note: string } | null {
    if (this.sold()) {
      return this.postSale() ? { dueAt: this.followUps.postSaleDate(), channel: 'call', note: t('postsale.note') } : null;
    }
    return this.scheduleNext() ? { dueAt: this.nextAt(), channel: this.nextChannel(), note: this.nextNote() } : null;
  }

  /**
   * Responsable del negocio nuevo: el dueño de la cuenta del contacto, si sigue activo.
   * Solo cuenta para un admin; un vendedor siempre crea negocios a su nombre.
   */
  private ownerOf(c: Contact): string {
    const me = this.auth.uid();
    if (!this.auth.isAdmin()) return me;
    return this.members.active().some((m) => m.uid === c.assigneeId) ? c.assigneeId : me;
  }

  /** Mueve el foco cuando el cambio ya está pintado. */
  private focusLater(focus: () => void): void {
    afterNextRender(focus, { injector: this.injector });
  }

  private reset(): void {
    const model = emptyModel(this.auth.uid());
    this.chosenId.set(untracked(() => this.ui.captureContactId()));
    this.suggestOpen.set(false);
    const fixed = untracked(() => this.fixedContact());
    if (fixed) {
      Object.assign(model, { name: fixed.name, company: fixed.company, address: fixed.address, email: fixed.email, phone: formatPhone(fixed.phone), assigneeId: this.ownerOf(fixed) });
      // Un contacto del listado al que se acaba de llamar: el negocio viene del listado.
      if (fixed.toCall || fixed.toComplete) model.source = 'list';
    }
    this.model.set(model);
    this.f().reset();
    this.useMatch.set(true);
    this.lines.set([{ serviceId: '', quantity: 1 }]);
    this.tier.set(this.catalog.defaultTier());
    this.outcome.set('open');
    this.postSale.set(true);
    this.customRaw.set({});
    this.customErrors.set(false);
    this.showNeedService.set(false);
    this.scheduleNext.set(true);
    this.nextAt.set(presetDate('tomorrow', new Date()));
    this.nextChannel.set('call');
    this.nextNote.set('');
    this.saveError.set(null);
    this.confirmDiscard.set(false);
  }
}
