import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LucideCheck, LucideChevronLeft, LucideChevronRight, LucidePhoneMissed } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { CatalogService } from '../../core/catalog.service';
import { Clock } from '../../core/clock.service';
import { ContactsService } from '../../core/contacts.service';
import { formatValue } from '../../core/custom-fields';
import { DateAlert, dateAlerts } from '../../core/date-alerts';
import { FieldsService } from '../../core/fields.service';
import { addDays, agoLabel, dayDiff, dueLabel, moneyLabel, startOfDay } from '../../core/dates';
import { FollowUpsService } from '../../core/followups.service';
import { intlLocale, t } from '../../core/i18n/i18n';
import { LeadsService } from '../../core/leads.service';
import { FollowUp, Lead, channelLabel, isSpam } from '../../core/models';
import { dayParam, monthParam, parseDay, parseMonth, weekStart } from '../../core/reports';
import { UiService } from '../../core/ui.service';
import { EmptyState } from '../../shared/empty-state';
import { FollowUpItem } from '../../shared/followup-item';
import { ScheduleForm } from '../../shared/schedule-form';
import { StageBadge } from '../../shared/stage-badge';
import { ChannelIcon } from '../../shared/channel-icon';
import { AgendaMonth } from './agenda-month';
import { AgendaWeek } from './agenda-week';
import { AgendaMover } from './agenda-mover';
import { quarterOf, slotAt, slotOpen } from '../../core/week-agenda';
import { Clash } from '../../core/time-clash';
import { TeamDayTable } from './team-day-table';

interface HourRow {
  hour: number;
  label: string;
  items: FollowUp[];
  /** Hechos en esa hora (atenuados, sin acciones); vacío con "Pendientes". */
  done: FollowUp[];
}

/**
 * La agenda: la página de un día (hoy por defecto, `?date=AAAA-MM-DD` para otro) con lo vencido arriba,
 * las horas con renglones, margen rojo y la cinta de "ahora"; la semana (`?view=week&week=AAAA-MM-DD`, su lunes)
 * o el mes entero (`?view=month&month=AAAA-MM`).
 */
@Component({
  selector: 'app-today',
  providers: [AgendaMover],
  imports: [RouterLink, FollowUpItem, ScheduleForm, StageBadge, EmptyState, ChannelIcon, AgendaMonth, AgendaWeek, TeamDayTable, LucideCheck, LucideChevronLeft, LucideChevronRight, LucidePhoneMissed],
  templateUrl: './today.html',
})
export class Today {
  private readonly clock = inject(Clock);
  protected readonly mover = inject(AgendaMover);
  private readonly route = inject(ActivatedRoute);
  protected readonly auth = inject(AuthService);
  protected readonly followUps = inject(FollowUpsService);
  protected readonly leads = inject(LeadsService);
  protected readonly ui = inject(UiService);
  private readonly catalog = inject(CatalogService);
  private readonly fields = inject(FieldsService);
  private readonly contacts = inject(ContactsService);

  /** Ver solo lo mío o todo el equipo. */
  protected readonly t = t;
  protected readonly scope = signal<'mine' | 'team'>('mine');
  protected readonly schedulingFor = signal<string | null>(null);

  /** Con "Todo el equipo", el admin puede mirar la agenda de un solo vendedor (tabla del equipo). */
  protected readonly seller = signal<string | null>(null);

  private readonly mineOnly = (f: { assigneeId: string }) =>
    !this.auth.isAdmin() ||
    (this.scope() === 'team' ? !this.seller() || f.assigneeId === this.seller() : f.assigneeId === this.auth.uid());

  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly view = computed(() => {
    const v = this.params().get('view');
    return v === 'month' || v === 'week' ? v : 'day';
  });
  /** Día que se mira; sin `?date=`, hoy. */
  protected readonly day = computed(() => parseDay(this.params().get('date')) ?? startOfDay(this.clock.now()), {
    equal: (a, b) => a.getTime() === b.getTime(),
  });
  protected readonly isToday = computed(() => dayDiff(this.clock.now(), this.day()) === 0);
  protected readonly isPastDay = computed(() => dayDiff(this.clock.now(), this.day()) < 0);
  /** Mes que se mira en la vista Mes; sin `?month=`, el del día. */
  protected readonly month = computed(
    () => parseMonth(this.params().get('month')) ?? new Date(this.day().getFullYear(), this.day().getMonth(), 1),
    { equal: (a, b) => a.getTime() === b.getTime() },
  );
  /** Lunes de la semana que se mira en la vista Semana; sin `?week=`, la del día. */
  protected readonly week = computed(() => weekStart(parseDay(this.params().get('week')) ?? this.day()), {
    equal: (a, b) => a.getTime() === b.getTime(),
  });
  protected readonly isThisWeek = computed(() => this.week().getTime() === weekStart(this.clock.now()).getTime());
  protected readonly weekKey = computed(() => dayParam(this.week()));

  protected readonly isThisMonth = computed(() => monthParam(this.month()) === monthParam(this.clock.now()));
  protected readonly monthKey = computed(() => monthParam(this.month()));

  /** `date` para un día a `offset` del que se mira; hoy va sin parámetro. */
  protected dayLink(offset: number): string | null {
    const d = addDays(this.day(), offset);
    return dayDiff(this.clock.now(), d) === 0 ? null : dayParam(d);
  }

  /** `month` para un mes a `offset` del que se mira; el actual va sin parámetro. */
  protected monthLink(offset: number): string | null {
    const m = monthParam(new Date(this.month().getFullYear(), this.month().getMonth() + offset, 1));
    return m === monthParam(this.clock.now()) ? null : m;
  }

  /** `week` para una semana a `offset` de la que se mira; la actual va sin parámetro. */
  protected weekLink(offset: number): string | null {
    const w = addDays(this.week(), offset * 7);
    return w.getTime() === weekStart(this.clock.now()).getTime() ? null : dayParam(w);
  }

  /** Lo pendiente que se ve, con la hora que se le está dando al arrastrarlo o moverlo con el teclado. */
  private readonly pendingShown = computed(() =>
    this.mover
      .withMoved(this.followUps.pending())
      .filter(this.mineOnly)
      .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime()),
  );
  protected readonly overdue = computed(() => this.pendingShown().filter((f) => dayDiff(this.clock.now(), f.dueAt) < 0));
  /** Pendientes del día que se mira (hoy, uno pasado con lo que quedó sin hacer, o uno futuro). */
  protected readonly today = computed(() => this.pendingShown().filter((f) => dayDiff(this.day(), f.dueAt) === 0));
  private readonly doneLive = this.followUps.doneIn(() =>
    this.view() === 'day' ? { start: this.day(), end: addDays(this.day(), 1) } : null,
  );
  protected readonly done = computed(() => this.doneLive.data().filter(this.mineOnly));
  /** ¿La agenda enseña lo hecho? Por defecto solo lo pendiente; se recuerda en este navegador. */
  protected readonly showDone = this.ui.agendaShowsDone;
  /** Hechos que se pintan en las horas (ninguno con "Pendientes"). */
  protected readonly shownDone = computed(() => (this.showDone() ? this.done() : []));
  /** Hechos que no se ven: se cuentan al pie de la hoja, con "Mostrar". */
  protected readonly hiddenDone = computed(() => (this.showDone() ? 0 : this.done().length));
  /** Hechos del día de todo el equipo, para la tabla del admin. */
  protected readonly doneAll = computed(() => this.doneLive.data());
  /** Propuestas abiertas cuyo precio oficial cambió. */
  protected readonly priceAlerts = computed(() =>
    this.leads.open().filter((l) => this.mineOnly(l) && this.catalog.hasPriceChange(l)),
  );
  protected readonly orphans = computed(() => this.leads.withoutNextStep().filter(this.mineOnly));

  /** ¿La empresa tiene algún campo de fecha con aviso? Sin él, la sección no aparece. */
  protected readonly hasDateAlerts = computed(() => this.fields.all().some((f) => !f.archived && f.type === 'date' && f.alertDays != null));
  /** Fechas de los campos propios dentro de su aviso (renovaciones, vencimientos…). */
  protected readonly dateAlerts = computed(() =>
    this.hasDateAlerts() ? dateAlerts(this.fields.all(), this.leads.leads(), this.contacts.contacts(), this.clock.now()).filter(this.mineOnly) : [],
  );
  protected readonly alertFor = signal<string | null>(null);
  protected readonly allDates = signal(false);

  protected alertDate(a: DateAlert): string {
    return formatValue(a.field, a.value);
  }
  protected alertLead(a: DateAlert): Lead | undefined {
    return a.leadId ? this.leads.byId().get(a.leadId) : undefined;
  }
  protected nextLabel(a: DateAlert): string {
    return a.nextFollowUpAt ? dueLabel(a.nextFollowUpAt, this.clock.now()) : '';
  }

  protected readonly dateTitle = computed(() => {
    if (this.view() === 'month') return new Intl.DateTimeFormat(intlLocale(), { month: 'long' }).format(this.month());
    if (this.view() === 'week') {
      // "21–27 de diciembre" o "28 de diciembre – 3 de enero"
      return new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'long' }).formatRange(this.week(), addDays(this.week(), 6));
    }
    return new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(this.day());
  });
  /** Año del título; el de una semana es el de su jueves (la semana entre dos años va con el que tiene más días). */
  protected readonly year = computed(() => {
    const v = this.view();
    return (v === 'month' ? this.month() : v === 'week' ? addDays(this.week(), 3) : this.day()).getFullYear();
  });

  /** Horas visibles: 8 a 19, ampliadas si hay citas fuera de ese rango. */
  protected readonly hours = computed<HourRow[]>(() => {
    const items = this.today();
    const done = this.shownDone();
    const hrs = [...items, ...done].map((f) => f.dueAt.getHours());
    const from = Math.min(8, ...hrs);
    const to = Math.max(19, ...hrs);
    const rows: HourRow[] = [];
    for (let h = from; h <= to; h++) {
      rows.push({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        items: items.filter((f) => f.dueAt.getHours() === h),
        done: done.filter((f) => f.dueAt.getHours() === h),
      });
    }
    return rows;
  });

  /** La cinta de "ahora" va dentro de la fila de la hora actual, a su minuto. */
  protected readonly nowHour = computed(() => this.clock.now().getHours());
  protected readonly nowPercent = computed(() => (this.clock.now().getMinutes() / 60) * 100);

  protected readonly nowLabel = computed(() =>
    new Intl.DateTimeFormat(intlLocale(), { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(this.clock.now()),
  );

  /** Próximos 7 días agrupados por día. */
  protected readonly nextDays = computed(() => {
    const now = this.clock.now();
    const items = this.followUps.upcoming().filter(this.mineOnly);
    const days: { date: Date; label: string; items: FollowUp[] }[] = [];
    for (let i = 1; i <= 7; i++) {
      const date = startOfDay(addDays(now, i));
      const dayItems = items.filter((f) => dayDiff(now, f.dueAt) === i);
      if (dayItems.length) {
        days.push({
          date,
          label:
            i === 1
              ? t('due.tomorrow')
              : new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric' }).format(date),
          items: dayItems,
        });
      }
    }
    return days;
  });

  protected readonly pipelineValue = computed(() =>
    moneyLabel(this.leads.open().filter(this.mineOnly).reduce((sum, l) => sum + l.value, 0)),
  );
  protected readonly newThisWeek = computed(() => {
    const weekAgo = addDays(this.clock.now(), -7);
    return this.leads.leads().filter((l) => this.mineOnly(l) && !isSpam(l) && l.createdAt && l.createdAt > weekAgo).length;
  });
  protected readonly openCount = computed(() => this.leads.open().filter(this.mineOnly).length);

  protected readonly summary = computed(() => {
    if (!this.isToday()) return this.daySummary();
    const parts: string[] = [];
    const o = this.overdue().length;
    const d = this.today().length;
    if (o) parts.push(t(o > 1 ? 'today.sum.overdueN' : 'today.sum.overdue1', { n: o }));
    const done = this.done().length;
    if (d || !done) parts.push(d ? t('today.sum.today', { n: d }) : t('today.sum.nothing'));
    if (done) parts.push(t(done > 1 ? 'today.sum.doneN' : 'today.sum.done1', { n: done }));
    const n = this.orphans().length;
    if (n) parts.push(t(n > 1 ? 'today.sum.orphansN' : 'today.sum.orphans1', { n }));
    return parts.join(' · ');
  });

  /** Resumen de un día que no es hoy: lo que quedó sin hacer o lo programado, y lo hecho. */
  private daySummary(): string {
    const parts: string[] = [];
    const p = this.today().length;
    const d = this.done().length;
    if (p) {
      parts.push(
        this.isPastDay()
          ? t(p > 1 ? 'today.sum.overdueN' : 'today.sum.overdue1', { n: p })
          : t(p > 1 ? 'today.sum.scheduledN' : 'today.sum.scheduled1', { n: p }),
      );
    }
    if (d) parts.push(t(d > 1 ? 'today.sum.doneN' : 'today.sum.done1', { n: d }));
    return parts.length ? parts.join(' · ') : t('today.sum.dayEmpty');
  }

  protected readonly loading = computed(() => this.followUps.loading() || this.leads.loading());
  protected readonly error = computed(() => this.followUps.error() || this.leads.error() || this.doneLive.error());

  protected isPast(r: HourRow): boolean {
    return this.isPastDay() || (this.isToday() && r.hour < this.clock.now().getHours());
  }

  /** Título de la página de un día que no es hoy: "Mañana", "Ayer" o la fecha corta. */
  protected dayHeading(): string {
    const diff = dayDiff(this.clock.now(), this.day());
    if (diff === 1) return t('due.tomorrow');
    if (diff === -1) return t('today.yesterday');
    return new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric' }).format(this.day());
  }

  protected dayKey(d: Date): string {
    return dayParam(d);
  }

  protected channelName(f: FollowUp): string {
    return channelLabel(f.channel);
  }

  protected timeOf(f: FollowUp): string {
    return `${String(f.dueAt.getHours()).padStart(2, '0')}:${String(f.dueAt.getMinutes()).padStart(2, '0')}`;
  }

  protected ago(l: Lead): string {
    return l.lastContactAt
      ? t('lead.lastContact', { ago: agoLabel(l.lastContactAt, this.clock.now()) })
      : t('lead.created', { ago: agoLabel(l.createdAt, this.clock.now()) });
  }

  // ---- Mover arrastrando a otra hora del día (tramos de 15 min) o con Alt + flechas ----

  protected readonly quarters = [0, 1, 2, 3];
  protected readonly over = signal<{ hour: number; quarter: number; at: Date; open: boolean; clash: Clash | null } | null>(null);

  protected onDragStart(event: DragEvent, fu: FollowUp, open: boolean): void {
    // Con un panel abierto (Hecho, Posponer…) no se arrastra: se escribe en él.
    this.mover.startDrag(event, !open && this.mover.canMove(fu) ? [fu.id] : []);
  }

  protected onDragEnd(): void {
    this.mover.endDrag();
    this.over.set(null);
  }

  protected onDragOver(event: DragEvent, hour: number): void {
    const [id] = this.mover.dragging();
    if (!id) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const quarter = quarterOf(event.clientY - rect.top, rect.height);
    const at = slotAt(this.day(), hour, quarter);
    const open = slotOpen(at, this.clock.now());
    if (open) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    }
    const cur = this.over();
    if (cur?.hour !== hour || cur.quarter !== quarter) this.over.set({ hour, quarter, at, open, clash: this.mover.clashFor(id, at) });
  }

  protected onDragLeave(event: DragEvent): void {
    if (this.mover.leaves(event)) this.over.set(null);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    const target = this.over();
    this.over.set(null);
    if (target?.open) this.mover.dropAt(target.at);
    else this.mover.endDrag();
  }

  /** "10:30", y "· con Dany" si ya hay otra a esa hora. */
  protected overLabel(): string {
    const o = this.over();
    if (!o) return '';
    const time = `${String(o.at.getHours()).padStart(2, '0')}:${String(o.at.getMinutes()).padStart(2, '0')}`;
    return o.clash ? `${time} · ${this.mover.clashShort(o.clash)}` : time;
  }

  protected onItemKey(event: KeyboardEvent, fu: FollowUp): void {
    // Solo desde la propia fila (no mientras se escribe en un campo de su panel).
    if ((event.target as HTMLElement).closest('input, textarea, select')) return;
    const name = (d: Date) => new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
    this.mover.onKey(event, fu, `fi-${fu.id}`, name);
  }
}
