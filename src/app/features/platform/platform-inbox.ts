import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideArrowRight, LucideBuilding2, LucideCheck, LucideGlobe, LucideMail } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { agoLabel, dayDiff, timeLabel } from '../../core/dates';
import { dealServices } from '../../core/deal-lines';
import { intlLocale, t } from '../../core/i18n/i18n';
import { AccessRequest, InboxService } from '../../core/inbox.service';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { ToastService } from '../../core/toast.service';
import { sourceLabel } from '../../core/models';
import { INBOX_DAYS, byDay, unreadSince } from '../../core/platform-inbox';
import { PlatformService } from '../../core/platform.service';
import { PlatformLead } from '../../core/platform-stats';
import { TenantService } from '../../core/tenant.service';
import { EmptyState } from '../../shared/empty-state';
import { StageBadge } from '../../shared/stage-badge';
import { PhonePipe } from '../../shared/phone-pipe';
import { telHref } from '../../core/phone';

/**
 * Plataforma → Avisos: los negocios nuevos de todas las empresas de las dos últimas semanas,
 * por día, con lo que llegó desde la última visita marcado como "Nuevo". "Abrir" entra en
 * esa empresa (como admin de la plataforma si aún no estaba) y abre el negocio.
 */
@Component({
  selector: 'app-platform-inbox',
  imports: [PhonePipe, EmptyState, StageBadge, RouterLink, LucideArrowRight, LucideBuilding2, LucideCheck, LucideGlobe, LucideMail],
  templateUrl: './platform-inbox.html',
})
export class PlatformInbox {
  protected readonly inbox = inject(InboxService);
  protected readonly platform = inject(PlatformService);
  private readonly auth = inject(AuthService);
  private readonly tenant = inject(TenantService);
  private readonly router = inject(Router);
  private readonly clock = inject(Clock);
  private readonly toast = inject(ToastService);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  protected readonly t = t;
  protected readonly days = INBOX_DAYS;
  protected readonly sourceName = sourceLabel;

  /** Filtro en la URL: `?company=<id>`. */
  protected readonly company = computed(() => this.params().get('company') ?? '');

  /**
   * Desde cuándo es "Nuevo" en esta visita: se fija al llegar, antes de darlos por vistos, para
   * que las marcas no se borren mientras los lee. Lo que entre después también sale como nuevo.
   */
  private readonly since = signal<Date | null>(null);

  protected readonly groups = computed(() => {
    const company = this.company();
    const since = this.since()?.getTime() ?? Infinity;
    const items = this.inbox
      .items()
      .filter((i) => !company || i.lead.tenantId === company)
      .map((i) => ({ ...i, unread: i.lead.createdAt!.getTime() > since }));
    return byDay(items);
  });
  protected readonly count = computed(() => this.groups().reduce((n, g) => n + g.items.length, 0));
  protected readonly newCount = computed(() => this.groups().reduce((n, g) => n + g.items.filter((i) => i.unread).length, 0));

  /** Negocio que se está abriendo (`empresa/id`). */
  protected readonly opening = signal<string | null>(null);
  protected readonly openError = signal<string | null>(null);

  constructor() {
    // Al cargar: fija la marca de "Nuevo" y los da por vistos.
    effect(() => {
      if (this.inbox.loading() || this.since()) return;
      untracked(() => {
        this.since.set(unreadSince(this.inbox.seenAt(), this.clock.now()));
        void this.inbox.markSeen();
      });
    });
  }

  /** Solicitud de acceso que se está marcando atendida. */
  protected readonly handling = signal<string | null>(null);

  protected ago(d: Date | null): string {
    return agoLabel(d, this.clock.now());
  }

  protected tel(phone: string): string | null {
    return telHref(phone);
  }

  /** La da por atendida, con "Deshacer" por si fue sin querer. */
  protected async handled(r: AccessRequest): Promise<void> {
    this.handling.set(r.id);
    try {
      await this.inbox.markHandled(r.id);
      this.toast.show(t('access.doneToast', { name: r.name }), {
        action: {
          label: t('access.undo'),
          run: () => void this.inbox.reopen(r.id).catch((err) => this.toast.error(firestoreErrorMessage(err))),
        },
      });
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.handling.set(null);
    }
  }

  protected key(l: PlatformLead): string {
    return `${l.tenantId}/${l.id}`;
  }

  protected companyName(id: string): string {
    return this.platform.tenantName().get(id) ?? id;
  }

  /** Lo que pidió: el interés del formulario web o sus servicios. */
  protected what(l: PlatformLead): string {
    return l.origin?.interest || dealServices(l) || l.company;
  }

  protected assignee(l: PlatformLead): string {
    return this.platform.memberName().get(`${l.tenantId}/${l.assigneeId}`) ?? '';
  }

  protected here(l: PlatformLead): boolean {
    return this.auth.status() === 'member' && this.tenant.id() === l.tenantId;
  }

  protected dayTitle(day: Date): string {
    const diff = dayDiff(day, this.clock.now());
    if (diff === 0) return t('inbox.today');
    if (diff === 1) return t('inbox.yesterday');
    const label = day.toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  protected time(d: Date | null): string {
    return d ? timeLabel(d) : '';
  }

  protected setCompany(value: string): void {
    void this.router.navigate([], { queryParams: { company: value || null }, replaceUrl: true });
  }

  /** Entra en la empresa del negocio (si hace falta, como admin de la plataforma) y lo abre. */
  protected async open(l: PlatformLead): Promise<void> {
    this.opening.set(this.key(l));
    this.openError.set(null);
    try {
      if (this.auth.tenants().some((m) => m.id === l.tenantId)) this.auth.enterTenant(l.tenantId);
      else await this.auth.enterAsPlatform(l.tenantId);
      await this.auth.settled();
      if (this.auth.status() === 'member' && this.tenant.id() === l.tenantId) await this.router.navigate(['/leads', l.id]);
      else this.openError.set(t('inbox.openFailed', { company: this.companyName(l.tenantId) }));
    } catch (err) {
      console.error(err);
      this.openError.set(t('inbox.openFailed', { company: this.companyName(l.tenantId) }));
    } finally {
      this.opening.set(null);
    }
  }
}
