import { Component, Injector, afterNextRender, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormField, form, maxLength, required, submit } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideBuilding2, LucideCheck, LucideCopy, LucideGlobe, LucideInbox, LucideKeyRound, LucideTriangleAlert } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { agoLabel, fullLabel, moneyLabel } from '../../core/dates';
import { LiveQuery, firestoreErrorMessage } from '../../core/firestore-utils';
import { I18nKey, intlLocale, t } from '../../core/i18n/i18n';
import { MemberRole } from '../../core/models';
import { PlatformService } from '../../core/platform.service';
import { SetupStep, emptyStats, setupOf, tenantStats } from '../../core/platform-stats';
import { TenantService } from '../../core/tenant.service';
import { STEP_TITLES } from './platform-companies';
import { NewSite, SiteKey, rejectionNotice } from '../../core/sites.service';
import { ToastService } from '../../core/toast.service';
import { Avatar } from '../../shared/avatar';
import { EmptyState } from '../../shared/empty-state';
import { UnsavedChanges } from '../../core/unsaved-changes';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
  imports: [FormField, RouterLink, Avatar, EmptyState, LucideArrowLeft, LucideBuilding2, LucideCheck, LucideCopy, LucideGlobe, LucideInbox, LucideKeyRound, LucideTriangleAlert],
  templateUrl: './platform-company.html',
})
export class PlatformCompany {
  protected readonly platform = inject(PlatformService);
  private readonly toast = inject(ToastService);
  private readonly clock = inject(Clock);
  private readonly injector = inject(Injector);
  private readonly auth = inject(AuthService);
  private readonly tenant = inject(TenantService);
  private readonly router = inject(Router);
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

  /** Puesta en marcha: admin con acceso → sitio conectado → primer formulario. */
  protected readonly steps: readonly SetupStep[] = ['admin', 'site', 'form'];
  protected readonly setup = computed(() =>
    setupOf(
      this.id(),
      this.platform.members(),
      this.sites().map((s) => ({ tenantId: this.id(), id: s.id, active: s.active, receivedCount: s.receivedCount })),
    ),
  );
  protected readonly adminNames = computed(() =>
    this.activeTeam()
      .filter((m) => m.role === 'admin')
      .map((m) => m.displayName || m.email)
      .join(', '),
  );
  protected readonly adminInvites = computed(() => this.invites().filter((i) => i.role === 'admin'));
  protected readonly activeSites = computed(() => this.sites().filter((s) => s.active).length);
  protected stepTitle(step: SetupStep): I18nKey {
    return STEP_TITLES[step];
  }

  protected readonly isCurrent = computed(() => this.auth.status() === 'member' && this.tenant.id() === this.id());
  protected readonly entering = signal(false);
  protected readonly busy = signal(false);
  protected readonly inviteEmail = signal('');
  protected readonly inviteError = signal<I18nKey | null>(null);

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
    inject(UnsavedChanges).watch(() => this.siteForm().dirty());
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

  /** El último envío del sitio se rechazó (ese lead no entró), o null. */
  protected rejected(s: SiteKey): string | null {
    return rejectionNotice(s, (d) => agoLabel(d, this.clock.now()));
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

  /** Entra en la empresa; si aún no es de ella, como admin de la plataforma. */
  protected async enter(): Promise<void> {
    const id = this.id();
    this.entering.set(true);
    try {
      if (this.auth.tenants().some((m) => m.id === id)) this.auth.enterTenant(id);
      else await this.auth.enterAsPlatform(id);
      await this.auth.settled();
      if (this.auth.status() === 'member' && this.tenant.id() === id) void this.router.navigateByUrl('/today');
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.entering.set(false);
    }
  }

  protected setInviteEmail(value: string): void {
    this.inviteEmail.set(value);
    this.inviteError.set(null);
  }

  protected async sendInvite(event: Event): Promise<void> {
    event.preventDefault();
    const mail = this.inviteEmail().trim().toLowerCase();
    if (!mail) return this.inviteError.set('team.emailRequired');
    if (!EMAIL_RE.test(mail)) return this.inviteError.set('form.emailInvalid');
    if (this.invites().some((i) => i.email === mail)) return this.inviteError.set('platform.alreadyInvited');
    if (this.team().some((m) => m.role === 'admin' && m.email.toLowerCase() === mail)) {
      return this.inviteError.set('platform.alreadyAdmin');
    }
    this.busy.set(true);
    try {
      await this.platform.inviteAdmin(this.id(), mail);
      this.toast.show(t('platform.invited', { email: mail, name: this.company()?.name ?? '' }));
      this.inviteEmail.set('');
      // Si se invitó a sí mismo, entra ya en la empresa.
      if (mail === (this.auth.user()?.email ?? '').toLowerCase()) await this.auth.recheck();
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Enlace para entrar al CRM, para mandárselo al admin invitado. */
  protected async copyLogin(): Promise<void> {
    try {
      await navigator.clipboard.writeText(`${location.origin}/login`);
      this.toast.show(t('setup.loginCopied'));
    } catch {
      this.toast.error(t('sites.copyFailed'));
    }
  }

  protected goCreateSite(): void {
    const el = document.getElementById('site-name');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el?.focus({ preventScroll: true });
  }

  protected readonly deleteId = signal<string | null>(null);
  protected readonly deleting = signal(false);

  // ---- Solicitudes de CRM Lead (landing y login) ----
  protected readonly salesBusy = signal(false);
  /** Este sitio es por el que entran como negocios las solicitudes de la landing y del login. */
  protected isSales(s: SiteKey): boolean {
    const target = this.platform.sales();
    return !!target && target.tenantId === this.id() && target.keyId === s.id;
  }
  /**
   * Solo se elige donde aún no hay ninguna o en la empresa ya elegida: así un clic en otra
   * empresa no se lleva los negocios de CRM Lead a la de un cliente. Para cambiar, primero se deja.
   */
  protected readonly canUseForSales = computed(() => {
    const target = this.platform.sales();
    return !target || target.tenantId === this.id();
  });
  protected async useForSales(s: SiteKey): Promise<void> {
    this.salesBusy.set(true);
    try {
      await this.platform.setSales(this.id(), s.id);
      this.toast.show(t('sales.used', { site: s.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.salesBusy.set(false);
    }
  }
  protected async stopSales(): Promise<void> {
    this.salesBusy.set(true);
    try {
      await this.platform.clearSales();
      this.toast.show(t('sales.stopped'));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.salesBusy.set(false);
    }
  }
  protected askDelete(s: SiteKey): void {
    this.confirmId.set(null);
    this.deleteId.set(s.id);
    this.focusLater('site-del-ok-' + s.id);
  }
  protected cancelDelete(s: SiteKey): void {
    this.deleteId.set(null);
    this.focusLater('site-del-' + s.id);
  }
  /** Borra un sitio desactivado (queda en Ajustes → Registro). */
  protected async remove(s: SiteKey): Promise<void> {
    this.deleting.set(true);
    try {
      await this.platform.deleteSite(this.id(), s);
      this.deleteId.set(null);
      this.toast.show(t('sites.deleted', { site: s.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.deleting.set(false);
    }
  }

  private focusLater(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }
}
