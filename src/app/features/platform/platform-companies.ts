import { Component, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { FormField, email, form, required, submit } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideArrowRight, LucideBuilding2, LucideChevronRight, LucideCircleCheck, LucideUserPlus } from '@lucide/angular';
import { Clock } from '../../core/clock.service';
import { agoLabel, moneyLabel } from '../../core/dates';
import { AuthService } from '../../core/auth.service';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { I18nKey, intlLocale, t } from '../../core/i18n/i18n';
import { PlatformService, Tenant, TenantAdmins } from '../../core/platform.service';
import { InboxService } from '../../core/inbox.service';
import { TenantService } from '../../core/tenant.service';
import { ToastService } from '../../core/toast.service';
import { Setup, SetupStep, TenantStats, emptyStats, setupOf, tenantStats, trialCallAt } from '../../core/platform-stats';
import { LeadsService } from '../../core/leads.service';
import { FollowUpsService } from '../../core/followups.service';
import { STAGES, isClosed } from '../../core/models';
import { EmptyState } from '../../shared/empty-state';
import { UnsavedChanges } from '../../core/unsaved-changes';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const STEP_TITLES: Record<SetupStep, I18nKey> = {
  admin: 'setup.adminTitle',
  site: 'setup.siteTitle',
  form: 'setup.formTitle',
};

/**
 * Plataforma → Empresas: cada empresa con su admin y sus cifras (usuarios, negocios abiertos,
 * sin próxima acción, ventas, entradas por la web), crear una nueva, invitar admin y suspender.
 */
@Component({
  selector: 'app-platform-companies',
  imports: [FormField, RouterLink, EmptyState, LucideArrowRight, LucideBuilding2, LucideChevronRight, LucideCircleCheck, LucideUserPlus],
  templateUrl: './platform-companies.html',
})
export class PlatformCompanies {
  protected readonly auth = inject(AuthService);
  protected readonly platform = inject(PlatformService);
  private readonly tenant = inject(TenantService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  protected readonly t = t;

  private readonly clock = inject(Clock);
  protected readonly money = moneyLabel;

  private readonly stats = computed(() => tenantStats(this.platform.leads(), this.platform.members(), this.clock.now()));
  private readonly inbox = inject(InboxService);
  private readonly companyName = viewChild<ElementRef<HTMLInputElement>>('companyName');
  /**
   * Viene de "Crear su empresa" en una solicitud de acceso (`?request=&name=&email=&from=`):
   * el formulario llega relleno y, al crear la empresa, la solicitud queda atendida.
   */
  protected readonly fromRequest = signal<{ id: string; from: string } | null>(null);
  /**
   * Viene de "Crear su empresa" en un negocio de la empresa de ventas (`?lead=&tenant=&name=&email=&from=`):
   * al crearla, ese negocio pasa a Propuesta con una llamada para cuando acabe la prueba.
   */
  protected readonly fromLead = signal<{ id: string; tenant: string; from: string } | null>(null);
  private readonly leadsSvc = inject(LeadsService);
  private readonly followUps = inject(FollowUpsService);

  constructor() {
    inject(UnsavedChanges).watch(() => this.createForm().dirty());
    const q = inject(ActivatedRoute).snapshot.queryParamMap;
    const request = q.get('request');
    const lead = q.get('lead');
    if (request || lead) {
      this.createModel.set({ name: q.get('name') ?? '', email: q.get('email') ?? '' });
      const from = q.get('from') || q.get('name') || '';
      if (request) this.fromRequest.set({ id: request, from });
      else this.fromLead.set({ id: lead!, tenant: q.get('tenant') ?? '', from });
      afterNextRender(() => {
        const el = this.companyName()?.nativeElement;
        el?.scrollIntoView({ block: 'center' });
        el?.focus({ preventScroll: true });
      });
    }
  }

  protected statsOf(id: string): TenantStats {
    return this.stats().get(id) ?? emptyStats();
  }
  protected setupOf(id: string): Setup {
    return setupOf(id, this.platform.members(), this.platform.sites());
  }
  protected stepTitle(step: SetupStep): I18nKey {
    return STEP_TITLES[step];
  }
  protected hasActiveAdmin(who: TenantAdmins): boolean {
    return who.admins.some((a) => a.active);
  }
  protected ago(d: Date | null): string {
    return agoLabel(d, this.clock.now());
  }

  protected readonly createModel = signal({ name: '', email: '' });
  protected readonly createForm = form(this.createModel, (p) => {
    required(p.name, { message: 'platform.nameRequired' });
    required(p.email, { message: 'team.emailRequired' });
    email(p.email, { message: 'form.emailInvalid' });
  });

  /** Empresa a la que se está por suspender (confirmación en línea). */
  protected readonly confirmId = signal<string | null>(null);
  /** Empresa a la que se está invitando a otro admin. */
  protected readonly inviting = signal<{ id: string; email: string; error: I18nKey | null } | null>(null);
  protected readonly busy = signal(false);

  /** La empresa en la que está trabajando ahora (si es miembro de ella). */
  protected isCurrent(c: Tenant): boolean {
    return this.auth.status() === 'member' && this.tenant.id() === c.id;
  }

  /** Empresa activa en la que no está ahora: el super-admin entra en cualquiera. */
  protected canEnter(c: Tenant): boolean {
    return c.active && !this.isCurrent(c);
  }
  protected readonly entering = signal<string | null>(null);

  /** Pasa a la empresa; si aún no es de ella (o le quitaron el acceso), entra como admin de la plataforma. */
  protected async enter(c: Tenant): Promise<void> {
    this.entering.set(c.id);
    try {
      if (this.auth.tenants().some((m) => m.id === c.id)) this.auth.enterTenant(c.id);
      else await this.auth.enterAsPlatform(c.id);
      await this.auth.settled();
      if (this.auth.status() === 'member' && this.tenant.id() === c.id) void this.router.navigateByUrl('/today');
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.entering.set(null);
    }
  }

  /** Si se invitó a sí mismo, entra ya en la empresa (sin esperar a cerrar sesión y volver). */
  private async joinIfMe(mail: string): Promise<void> {
    if (mail !== (this.auth.user()?.email ?? '').toLowerCase()) return;
    await this.auth.recheck();
  }

  protected dateLabel(d: Date): string {
    return d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' });
  }

  private focusLater(fn: () => void): void {
    afterNextRender(fn, { injector: this.injector });
  }

  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.createForm, async () => {
      const { name, email: mail } = this.createModel();
      try {
        await this.platform.create(name, mail);
        const me = mail.trim().toLowerCase() === (this.auth.user()?.email ?? '').toLowerCase();
        this.toast.show(
          me
            ? t('platform.createdSelf', { name: name.trim() })
            : t('platform.created', { name: name.trim(), email: mail.trim().toLowerCase() }),
        );
        this.createModel.set({ name: '', email: '' });
        this.createForm().reset();
        const req = this.fromRequest();
        if (req) {
          this.fromRequest.set(null);
          await this.inbox.markHandled(req.id).catch((err) => console.error(err));
          void this.router.navigate([], { queryParams: {}, replaceUrl: true });
        }
        const fromLead = this.fromLead();
        if (fromLead) {
          this.fromLead.set(null);
          await this.startTrial(fromLead.id, fromLead.tenant, name.trim());
          void this.router.navigate([], { queryParams: {}, replaceUrl: true });
        }
        await this.joinIfMe(mail.trim().toLowerCase());
      } catch (err) {
        this.toast.error(firestoreErrorMessage(err));
      }
      return undefined;
    });
  }

  /**
   * Su empresa está creada, pero aún no es una venta: el negocio pasa a Propuesta (si iba antes)
   * con una llamada para cuando acabe la prueba. Solo si sigue en la empresa de ventas.
   */
  private async startTrial(leadId: string, tenantId: string, company: string): Promise<void> {
    const lead = this.tenant.id() === tenantId ? this.leadsSvc.byId().get(leadId) : undefined;
    if (!lead || isClosed(lead.stage)) {
      this.toast.show(t('sales.trialNoLead'));
      return;
    }
    try {
      if (STAGES.findIndex((s) => s.id === lead.stage) < STAGES.findIndex((s) => s.id === 'proposal')) {
        await this.leadsSvc.moveToStage(lead, 'proposal');
      }
      await this.followUps.schedule(lead, trialCallAt(this.clock.now()), 'call', t('sales.trialNote', { company }));
      this.toast.show(t('sales.trialStarted', { name: lead.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  protected askSuspend(c: Tenant): void {
    this.inviting.set(null);
    this.confirmId.set(c.id);
    this.focusLater(() => document.getElementById('suspend-q-' + c.id)?.focus());
  }

  protected cancelSuspend(c: Tenant): void {
    this.confirmId.set(null);
    this.focusLater(() => document.getElementById('suspend-' + c.id)?.focus());
  }

  protected async setActive(c: Tenant, active: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await this.platform.setActive(c.id, active);
      this.confirmId.set(null);
      this.toast.show(t(active ? 'platform.reactivated' : 'platform.suspended', { name: c.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected askInvite(c: Tenant): void {
    this.confirmId.set(null);
    this.inviting.set({ id: c.id, email: '', error: null });
    this.focusLater(() => document.getElementById('invite-email-' + c.id)?.focus());
  }

  protected cancelInvite(c: Tenant): void {
    this.inviting.set(null);
    this.focusLater(() => document.getElementById('invite-' + c.id)?.focus());
  }

  protected setInviteEmail(value: string): void {
    this.inviting.update((i) => (i ? { ...i, email: value, error: null } : i));
  }

  protected async sendInvite(event: Event, c: Tenant): Promise<void> {
    event.preventDefault();
    const inv = this.inviting();
    if (inv?.id !== c.id) return;
    const mail = inv.email.trim().toLowerCase();
    if (!mail) return this.inviting.set({ ...inv, error: 'team.emailRequired' });
    if (!EMAIL_RE.test(mail)) return this.inviting.set({ ...inv, error: 'form.emailInvalid' });
    // Ya invitado o ya admin: las reglas no dejan rehacer una invitación, y no hace falta.
    const who = this.platform.admins()[c.id];
    if (who?.invites.includes(mail)) return this.inviting.set({ ...inv, error: 'platform.alreadyInvited' });
    if (who?.admins.some((a) => a.email.toLowerCase() === mail)) {
      return this.inviting.set({ ...inv, error: 'platform.alreadyAdmin' });
    }
    this.busy.set(true);
    try {
      await this.platform.inviteAdmin(c.id, mail);
      this.toast.show(t('platform.invited', { email: mail, name: c.name }));
      this.cancelInvite(c);
      await this.joinIfMe(mail);
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
