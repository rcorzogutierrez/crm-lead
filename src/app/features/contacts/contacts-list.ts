import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideListChecks, LucidePhone, LucidePlus, LucideSearch, LucideUpload } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { allPhones } from '../../core/contact-phones';
import { ContactSummary, ContactsService, normalizeText, phoneDigits } from '../../core/contacts.service';
import { CustomValues, FieldDef, FieldValue, dueInfo, formatValue } from '../../core/custom-fields';
import { moneyLabel } from '../../core/dates';
import { Clock } from '../../core/clock.service';
import { FieldsService } from '../../core/fields.service';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { I18nKey, intlLocale, t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { Contact } from '../../core/models';
import { contactMissing, missingKey, who } from '../../core/contact-import';
import { ToastService } from '../../core/toast.service';
import { UiService } from '../../core/ui.service';
import { Avatar } from '../../shared/avatar';
import { DueChip } from '../../shared/due-chip';
import { EmptyState } from '../../shared/empty-state';
import { PhonePipe } from '../../shared/phone-pipe';

/** Valor de filtro para "sin dato". */
const NONE = '-';

/** Filtro por un campo propio de lista o sí/no: `?field-{id}=valor` en la URL. */
export interface FieldFilter {
  def: FieldDef;
  options: { value: string; label: string }[];
}

type Kind = 'all' | 'to-complete' | 'to-call' | 'customers' | 'prospects' | 'idle' | 'archived';

const KINDS: { id: Kind; label: I18nKey }[] = [
  { id: 'all', label: 'contacts.all' },
  { id: 'to-complete', label: 'contacts.toComplete' },
  { id: 'to-call', label: 'contacts.toCall' },
  { id: 'customers', label: 'contacts.customers' },
  { id: 'prospects', label: 'contacts.prospects' },
  { id: 'idle', label: 'contacts.idle' },
  { id: 'archived', label: 'contacts.archived' },
];

/** Clientes y prospectos, con lo que han comprado y lo que tienen abierto. */
@Component({
  selector: 'app-contacts-list',
  imports: [PhonePipe, RouterLink, Avatar, DueChip, EmptyState, LucideListChecks, LucidePhone, LucidePlus, LucideSearch, LucideUpload],
  templateUrl: './contacts-list.html',
})
export class ContactsList {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected readonly auth = inject(AuthService);
  protected readonly contacts = inject(ContactsService);
  protected readonly members = inject(MembersService);
  protected readonly ui = inject(UiService);
  private readonly toast = inject(ToastService);
  private readonly fields = inject(FieldsService);
  private readonly clock = inject(Clock);

  protected readonly t = t;
  /** "Archivados" solo aparece si hay alguno (o si ya está elegido en la URL). */
  /** Igual "Por completar": solo si hay contactos de un listado sin teléfono o persona. */
  protected readonly kinds = computed(() =>
    KINDS.filter(
      (k) =>
        (k.id !== 'archived' || this.kind() === 'archived' || this.contacts.contacts().some((c) => c.archived)) &&
        (k.id !== 'to-complete' || this.kind() === 'to-complete' || this.toCompleteCount() > 0) &&
        (k.id !== 'to-call' || this.kind() === 'to-call' || this.toCallCount() > 0),
    ),
  );
  protected readonly toCompleteCount = computed(() => this.contacts.contacts().filter((c) => c.toComplete && !c.archived).length);
  protected readonly toCallCount = computed(() => this.contacts.contacts().filter((c) => c.toCall && !c.archived).length);
  protected readonly missingKey = missingKey;
  protected readonly contactMissing = contactMissing;
  protected readonly money = moneyLabel;

  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly search = computed(() => this.params().get('search') ?? '');
  protected readonly kind = computed<Kind>(() => (this.params().get('type') as Kind) || 'all');
  protected readonly migrating = signal(false);

  /** Campos del contacto marcados "Mostrar como columna". */
  protected readonly columns = computed(() => this.fields.contact().filter((f) => f.showInList));
  /** Campos de lista o sí/no (del contacto o de sus ventas) marcados como columna: se puede filtrar por ellos. */
  protected readonly filters = computed<FieldFilter[]>(() =>
    [...this.fields.contact(), ...this.fields.sale()]
      .filter((f) => f.showInList && (f.type === 'select' || f.type === 'bool'))
      .map((def) => ({
        def,
        options: [
          ...(def.type === 'bool'
            ? [
                { value: 'yes', label: t('common.yes') },
                { value: 'no', label: t('common.no') },
              ]
            : def.options.map((o) => ({ value: o, label: o }))),
          { value: NONE, label: t('contacts.fieldNone') },
        ],
      })),
  );
  /** Filtros activos de la URL: id del campo → valor elegido. */
  protected readonly active = computed(() => {
    const out = new Map<string, string>();
    for (const f of this.filters()) {
      const v = this.params().get(`field-${f.def.id}`);
      if (v) out.set(f.def.id, v);
    }
    return out;
  });

  /** ¿Cumple el filtro? En un campo de la venta basta con que una de sus ventas lo cumpla. */
  private matches(def: FieldDef, want: string, c: Contact, won: readonly { custom: CustomValues }[]): boolean {
    const values: (FieldValue | undefined)[] = def.target === 'contact' ? [c.custom[def.id]] : won.map((l) => l.custom[def.id]);
    const hit = (v: FieldValue | undefined) =>
      want === NONE ? v === undefined : def.type === 'bool' ? v === (want === 'yes') : v === want;
    return want === NONE && def.target === 'sale' ? values.every(hit) : values.some(hit);
  }

  protected readonly rows = computed(() => {
    const q = normalizeText(this.search().trim());
    const digits = phoneDigits(this.search());
    const kind = this.kind();
    const active = [...this.active()].map(([id, want]) => ({ def: this.filters().find((f) => f.def.id === id)!.def, want }));
    const textCols = this.fields.contact().filter((f) => f.type === 'text');
    return this.contacts
      .contacts()
      .map((c) => ({ c, s: this.contacts.summary(c.id), ...who(c) }))
      .filter(({ c, s }) => {
        // Los archivados se ocultan salvo en su propio filtro.
        if (c.archived !== (kind === 'archived')) return false;
        const customer = s.wonCount > 0;
        if (kind === 'customers' && !customer) return false;
        if (kind === 'prospects' && customer) return false;
        if (kind === 'idle' && (!customer || s.openCount > 0)) return false;
        if (kind === 'to-complete' && !c.toComplete) return false;
        if (kind === 'to-call' && !c.toCall) return false;
        // El teléfono se compara por dígitos: "55 1234" encuentra "+52 (55) 1234-5678".
        const phoneHit = digits.length >= 3 && allPhones(c).some((p) => phoneDigits(p).includes(digits));
        // La búsqueda también mira los campos de texto propios (nº de cliente, referido por…).
        const extra = textCols.map((f) => c.custom[f.id] ?? '').join(' ');
        if (q && !phoneHit && !normalizeText(`${c.name} ${c.company} ${c.email} ${c.phone} ${extra}`).includes(q)) return false;
        if (active.some(({ def, want }) => !this.matches(def, want, c, s.won))) return false;
        return true;
      })
      // Por empresa y, dentro de ella, por persona: el negocio no cambia de sitio al apuntar con quién se habló.
      .sort((a, b) => (a.business || a.person).localeCompare(b.business || b.person, intlLocale()) || a.person.localeCompare(b.person, intlLocale()));
  });
  /** La columna Empresa solo aparece si algún contacto tiene una (una cartera de particulares no la necesita). */
  protected readonly showBusiness = computed(() => this.rows().some((r) => r.business));

  protected setParam(key: string, value: string | null): void {
    void this.router.navigate([], { queryParams: { [key]: value || null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected cell(def: FieldDef, c: Contact): string {
    return c.custom[def.id] === undefined ? '—' : formatValue(def, c.custom[def.id]);
  }
  protected due(def: FieldDef, c: Contact) {
    return dueInfo(def, c.custom[def.id], this.clock.now());
  }
  protected clearFilters(): void {
    const q: Record<string, null> = {};
    for (const id of this.active().keys()) q[`field-${id}`] = null;
    void this.router.navigate([], { queryParams: q, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected open(c: Contact): void {
    void this.router.navigate(['/contacts', c.id]);
  }

  protected since(s: ContactSummary): string {
    return s.customerSince
      ? new Intl.DateTimeFormat(intlLocale(), { month: 'short', year: 'numeric' }).format(s.customerSince).replace('.', '')
      : '';
  }

  protected async migrate(): Promise<void> {
    this.migrating.set(true);
    try {
      const n = await this.contacts.migrateLegacy();
      this.toast.show(t('contacts.migrated', { n }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.migrating.set(false);
    }
  }
}
