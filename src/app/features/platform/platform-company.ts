import { Component, Injector, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormField, form, maxLength, required, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideBuilding2, LucideCopy, LucideGlobe, LucideKeyRound } from '@lucide/angular';
import { Clock } from '../../core/clock.service';
import { agoLabel, fullLabel, moneyLabel } from '../../core/dates';
import { LiveQuery, firestoreErrorMessage } from '../../core/firestore-utils';
import { intlLocale, t } from '../../core/i18n/i18n';
import { MemberRole } from '../../core/models';
import { PlatformService } from '../../core/platform.service';
import { emptyStats, tenantStats } from '../../core/platform-stats';
import { NewSite, SiteKey } from '../../core/sites.service';
import { ToastService } from '../../core/toast.service';
import { Avatar } from '../../shared/avatar';
import { EmptyState } from '../../shared/empty-state';

/** Token recién creado: se muestra una sola vez. */
interface Revealed {
  site: string;
  token: string;
}

/**
 * Plataforma → ficha de una empresa (`/platform/companies/:id`): sus cifras, su equipo y sus
 * sitios web. El super-admin crea aquí la clave de cada sitio sin entrar en la empresa; su admin
 * la sigue viendo y gestionando en Ajustes → Sitios web.
 */
@Component({
  selector: 'app-platform-company',
  imports: [FormField, RouterLink, Avatar, EmptyState, LucideArrowLeft, LucideBuilding2, LucideCopy, LucideGlobe, LucideKeyRound],
  templateUrl: './platform-company.html',
})
export class PlatformCompany {
  protected readonly platform = inject(PlatformService);
  private readonly toast = inject(ToastService);
  private readonly clock = inject(Clock);
  private readonly injector = inject(Injector);
  protected readonly t = t;
  protected readonly money = moneyLabel;
  protected readonly full = fullLabel;
  protected readonly endpoint = `${location.origin}/api/intake`;

  /** `:id` de la ruta. */
  readonly id = input.required<string>();

  protected readonly company = computed(() => this.platform.tenants().find((c) => c.id === this.id()) ?? null);
  protected readonly stats = computed(
    () => tenantStats(this.platform.leads(), this.platform.members(), this.clock.now()).get(this.id()) ?? emptyStats(),
  );
  protected readonly team = computed(() =>
    this.platform
      .members()
      .filter((m) => m.tenantId === this.id())
      .sort((a, b) => Number(b.active) - Number(a.active) || (a.displayName || a.email).localeCompare(b.displayName || b.email)),
  );
  protected readonly activeTeam = computed(() => this.team().filter((m) => m.active));
  protected readonly invites = computed(() => this.platform.invites().filter((i) => i.tenantId === this.id()));
  protected readonly hasActiveAdmin = computed(() => this.team().some((m) => m.role === 'admin' && m.active));

  private readonly live = signal<LiveQuery<SiteKey> | null>(null);
  protected readonly sites = computed(() => this.live()?.data() ?? []);
  protected readonly sitesLoading = computed(() => this.live()?.loading() ?? true);
  protected readonly sitesError = computed(() => this.live()?.error() ?? null);

  protected readonly model = signal<NewSite>({ name: '', domain: '', assigneeId: '' });
  protected readonly siteForm = form(this.model, (p) => {
    required(p.name, { message: 'sites.nameRequired' });
    maxLength(p.name, 80, { message: 'sites.nameLong' });
    maxLength(p.domain, 200, { message: 'sites.domainLong' });
  });
  protected readonly revealed = signal<Revealed | null>(null);
  /** Sitio que se está por desactivar (confirmación en línea). */
  protected readonly confirmId = signal<string | null>(null);

  constructor() {
    effect((onCleanup) => {
      const id = this.id();
      const q = untracked(() => this.platform.watchSites(id));
      this.live.set(q);
      onCleanup(() => q.stop());
    });
  }

  protected roleLabel(role: MemberRole): string {
    return t(role === 'admin' ? 'role.admin' : 'role.member');
  }
  protected ago(d: Date | null): string {
    return agoLabel(d, this.clock.now());
  }
  protected dateLabel(d: Date): string {
    return d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  }
  protected memberName(uid: string): string {
    return this.platform.memberName().get(`${this.id()}/${uid}`) ?? '—';
  }
  protected assigneeName(s: SiteKey): string {
    return s.assigneeId ? this.memberName(s.assigneeId) : t('sites.anyAdmin');
  }
  /** El responsable guardado ya no tiene acceso: sus negocios van a un admin. */
  protected assigneeGone(s: SiteKey): boolean {
    return !!s.assigneeId && !this.activeTeam().some((m) => m.uid === s.assigneeId);
  }

  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.siteForm, async () => {
      const input = this.model();
      try {
        const token = await this.platform.createSite(this.id(), input);
        this.revealed.set({ site: input.name.trim(), token });
        this.model.set({ name: '', domain: '', assigneeId: '' });
        this.siteForm().reset();
        this.focusLater('site-token');
      } catch (err) {
        this.toast.error(firestoreErrorMessage(err));
      }
    });
  }

  protected async copy(): Promise<void> {
    const r = this.revealed();
    if (!r) return;
    try {
      await navigator.clipboard.writeText(r.token);
      this.toast.show(t('sites.copied'));
    } catch {
      this.toast.error(t('sites.copyFailed'));
    }
  }

  protected done(): void {
    this.revealed.set(null);
    this.focusLater('site-new-title');
  }

  protected async pickAssignee(s: SiteKey, uid: string): Promise<void> {
    try {
      await this.platform.updateSite(this.id(), s.id, { assigneeId: uid });
      this.toast.show(t('sites.assigneeChanged', { site: s.name, name: uid ? this.memberName(uid) : t('sites.anyAdmin') }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  protected askDisable(s: SiteKey): void {
    this.confirmId.set(s.id);
    this.focusLater('site-off-ok-' + s.id);
  }
  protected cancelDisable(s: SiteKey): void {
    this.confirmId.set(null);
    this.focusLater('site-off-' + s.id);
  }
  protected async setActive(s: SiteKey, active: boolean): Promise<void> {
    try {
      await this.platform.updateSite(this.id(), s.id, { active });
      this.confirmId.set(null);
      this.toast.show(t(active ? 'sites.enabled' : 'sites.disabled', { site: s.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  private focusLater(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }
}
