import { Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { LucideSearch, LucideX } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { agoLabel, moneyLabel } from '../../core/dates';
import { dealServices } from '../../core/deal-lines';
import { intlLocale, t } from '../../core/i18n/i18n';
import { STAGES, SOURCES, isClosed, sourceLabel } from '../../core/models';
import { PlatformService } from '../../core/platform.service';
import { PlatformLead } from '../../core/platform-stats';
import { DueChip } from '../../shared/due-chip';
import { EmptyState } from '../../shared/empty-state';
import { StageBadge } from '../../shared/stage-badge';
import { PhonePipe } from '../../shared/phone-pipe';

/** Filas que se pintan como máximo: con más, se pide filtrar. */
const MAX_ROWS = 300;

/**
 * Plataforma → Negocios: los negocios de todas las empresas, en solo lectura, con la empresa de
 * cada uno y los filtros de siempre. Al elegir uno se ve su resumen al lado (o debajo en el móvil).
 */
@Component({
  selector: 'app-platform-deals',
  imports: [PhonePipe, DueChip, EmptyState, StageBadge, LucideSearch, LucideX],
  templateUrl: './platform-deals.html',
})
export class PlatformDeals {
  protected readonly platform = inject(PlatformService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  private readonly clock = inject(Clock);
  private readonly injector = inject(Injector);
  protected readonly t = t;
  protected readonly stages = STAGES;
  protected readonly sources = SOURCES;
  protected readonly money = moneyLabel;
  protected readonly sourceName = sourceLabel;
  protected readonly services = dealServices;
  protected readonly closed = isClosed;
  protected readonly max = MAX_ROWS;

  /** Filtros en la URL: `?search=&company=&stage=open|all|<etapa>&source=`. Por defecto, abiertos. */
  protected readonly search = computed(() => this.params().get('search') ?? '');
  protected readonly company = computed(() => this.params().get('company') ?? '');
  protected readonly stage = computed(() => this.params().get('stage') ?? '');
  protected readonly source = computed(() => this.params().get('source') ?? '');

  protected readonly stageFilter = computed(() => this.stage() || 'open');

  /** Negocio elegido: `empresa/id`. */
  protected readonly selectedKey = signal<string | null>(null);

  protected readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const company = this.company();
    const stage = this.stageFilter();
    const source = this.source();
    return this.platform
      .leads()
      .filter(
        (l) =>
          (!company || l.tenantId === company) &&
          (stage === 'all' || (stage === 'open' ? !isClosed(l.stage) : l.stage === stage)) &&
          (!source || l.source === source) &&
          (!q || `${l.name} ${l.company} ${l.email} ${l.phone} ${dealServices(l)}`.toLowerCase().includes(q)),
      )
      .sort((a, b) => (b.updatedAt ?? b.createdAt ?? new Date(0)).getTime() - (a.updatedAt ?? a.createdAt ?? new Date(0)).getTime());
  });
  protected readonly shown = computed(() => this.filtered().slice(0, MAX_ROWS));
  protected readonly openValue = computed(() =>
    moneyLabel(this.filtered().reduce((s, l) => s + (isClosed(l.stage) ? 0 : l.value), 0)),
  );

  protected readonly selected = computed(() => {
    const key = this.selectedKey();
    return key ? (this.platform.leads().find((l) => this.key(l) === key) ?? null) : null;
  });

  protected readonly hasFilters = computed(() => !!(this.search() || this.company() || this.stage() || this.source()));

  protected key(l: PlatformLead): string {
    return `${l.tenantId}/${l.id}`;
  }

  protected companyName(id: string): string {
    return this.platform.tenantName().get(id) ?? id;
  }

  protected assignee(l: PlatformLead): string {
    return this.platform.memberName().get(`${l.tenantId}/${l.assigneeId}`) ?? '—';
  }

  protected ago(d: Date | null): string {
    return agoLabel(d, this.clock.now());
  }

  protected dateLabel(d: Date | null): string {
    return d ? d.toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  }

  /** Es miembro activo de esa empresa: puede abrir el negocio en ella (con su rol de allí). */
  protected canOpen(l: PlatformLead): boolean {
    return this.auth.tenants().some((m) => m.id === l.tenantId);
  }

  protected async openInCompany(l: PlatformLead): Promise<void> {
    this.auth.enterTenant(l.tenantId);
    await this.auth.settled();
    if (this.auth.status() === 'member') void this.router.navigate(['/leads', l.id]);
  }

  protected select(l: PlatformLead): void {
    this.selectedKey.set(this.key(l));
    afterNextRender(() => document.getElementById('deal-summary')?.focus({ preventScroll: window.innerWidth >= 1024 }), {
      injector: this.injector,
    });
  }

  protected close(): void {
    const key = this.selectedKey();
    this.selectedKey.set(null);
    if (key) afterNextRender(() => document.getElementById('row-' + key)?.focus(), { injector: this.injector });
  }

  protected setParam(key: string, value: string | null): void {
    void this.router.navigate([], { queryParams: { [key]: value || null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected setStage(value: string): void {
    this.setParam('stage', value === 'open' ? null : value);
  }

  protected clearFilters(): void {
    void this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }
}
