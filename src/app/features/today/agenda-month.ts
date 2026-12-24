import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideCheck } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { addDays, dayDiff } from '../../core/dates';
import { FollowUpsService } from '../../core/followups.service';
import { intlLocale, t } from '../../core/i18n/i18n';
import { CHANNELS, ContactChannel, FollowUp, channelLabel } from '../../core/models';
import { dayParam } from '../../core/reports';
import { AgendaMover } from './agenda-mover';
import { MonthDay, monthAgenda, monthRange } from '../../core/month-agenda';
import { UiService } from '../../core/ui.service';
import { ChannelIcon } from '../../shared/channel-icon';

/**
 * El mes de la agenda: cada día con sus acciones por canal, para ver de un vistazo dónde se amontonan
 * y repartirlas. Tocar un día abre su página en la agenda.
 */
@Component({
  selector: 'app-agenda-month',
  imports: [RouterLink, ChannelIcon, LucideCheck],
  templateUrl: './agenda-month.html',
  providers: [AgendaMover],
})
export class AgendaMonth {
  private readonly clock = inject(Clock);
  private readonly auth = inject(AuthService);
  private readonly followUps = inject(FollowUpsService);
  private readonly ui = inject(UiService);
  protected readonly mover = inject(AgendaMover);

  /** Día 1 del mes que se muestra. */
  readonly month = input.required<Date>();
  /** Un admin con "Todo el equipo": todo; si no, solo lo suyo. */
  readonly team = input(false);
  /** Con "Todo el equipo", un solo vendedor elegido en la tabla del equipo. */
  readonly seller = input<string | null>(null);

  protected readonly t = t;
  protected readonly channels = CHANNELS;
  /** Con "Pendientes", los hechos no entran en la cuenta del día: solo una marca aparte. */
  protected readonly showDone = this.ui.agendaShowsDone;

  private readonly range = computed(() => monthRange(this.month()), {
    equal: (a, b) => a.start.getTime() === b.start.getTime(),
  });
  private readonly doneLive = this.followUps.doneIn(() => this.range());

  private readonly mine = (f: FollowUp) =>
    !this.auth.isAdmin() ||
    (this.team()
      ? !this.seller() || f.assigneeId === this.seller()
      : f.assigneeId === this.auth.uid());

  protected readonly agenda = computed(() =>
    monthAgenda(
      this.month(),
      this.mover.withMoved(this.followUps.pending()).filter(this.mine),
      this.doneLive.data().filter(this.mine),
      this.clock.now(),
      this.showDone(),
    ),
  );

  protected readonly loading = computed(() => this.followUps.loading() || this.doneLive.loading());
  readonly error = computed(() => this.doneLive.error());

  /** Iniciales de los días de la semana (lunes primero), en el idioma de la interfaz. */
  protected readonly weekdays = computed(() => {
    const start = this.range().start;
    const long = new Intl.DateTimeFormat(intlLocale(), { weekday: 'long' });
    const short = new Intl.DateTimeFormat(intlLocale(), { weekday: 'short' });
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(start, i);
      return { long: long.format(d), short: short.format(d).replace('.', '') };
    });
  });

  protected readonly summary = computed(() => {
    const a = this.agenda();
    if (!a.total && !a.done) return '';
    const parts: string[] = [];
    if (this.showDone())
      parts.push(t(a.total === 1 ? 'month.sum.total1' : 'month.sum.totalN', { n: a.total }));
    else if (a.total)
      parts.push(t(a.total === 1 ? 'month.sum.pending1' : 'month.sum.pendingN', { n: a.total }));
    if (a.done) parts.push(t(a.done === 1 ? 'month.sum.done1' : 'month.sum.doneN', { n: a.done }));
    if (a.late) parts.push(t(a.late === 1 ? 'month.sum.late1' : 'month.sum.lateN', { n: a.late }));
    if (a.peak && a.peak.total > 1)
      parts.push(t('month.sum.peak', { day: this.dayName(a.peak.date), n: a.peak.total }));
    return parts.join(' · ');
  });

  /** Nombre accesible de la celda: fecha, acciones por canal y avisos. */
  protected label(d: MonthDay): string {
    const parts = [this.dayName(d.date)];
    parts.push(
      d.counts.length
        ? d.counts.map((c) => `${channelLabel(c.channel)}: ${c.n}`).join(', ')
        : t('month.cellEmpty'),
    );
    if (!this.showDone() && d.done)
      parts.push(t(d.done === 1 ? 'month.sum.done1' : 'month.sum.doneN', { n: d.done }));
    if (d.late) parts.push(t(d.late === 1 ? 'month.sum.late1' : 'month.sum.lateN', { n: d.late }));
    if (d.heavy) parts.push(t('month.heavy'));
    return parts.join('. ');
  }

  protected dayName(d: Date): string {
    return new Intl.DateTimeFormat(intlLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(d);
  }

  // ---- Pasar acciones de un día a otro arrastrando un canal (cada una conserva su hora) ----

  /** Lo pendiente que se puede mover, por día ("AAAA-MM-DD") y canal. */
  private readonly movable = computed(() => {
    const map = new Map<string, Map<ContactChannel, string[]>>();
    for (const f of this.mover.withMoved(this.followUps.pending()).filter(this.mine)) {
      if (!this.mover.canMove(f)) continue;
      const key = dayParam(f.dueAt);
      let byChannel = map.get(key);
      if (!byChannel) map.set(key, (byChannel = new Map()));
      byChannel.set(f.channel, [...(byChannel.get(f.channel) ?? []), f.id]);
    }
    return map;
  });

  protected readonly over = signal<string | null>(null);

  protected movableIds(d: MonthDay, channel: ContactChannel): string[] {
    if (!this.mover.pointerDrag) return [];
    return this.movable().get(d.key)?.get(channel) ?? [];
  }

  protected dragLabel(d: MonthDay, channel: ContactChannel): string {
    return t('month.dragLabel', {
      n: this.movableIds(d, channel).length,
      channel: channelLabel(channel),
    });
  }

  /** Un día pasado no recibe nada; hoy sí (lo que ya pasó de hora va al siguiente cuarto de hora). */
  protected canDrop(d: MonthDay): boolean {
    return dayDiff(this.clock.now(), d.date) >= 0;
  }

  protected onDragStart(event: DragEvent, d: MonthDay, channel: ContactChannel): void {
    this.mover.startDrag(event, this.movableIds(d, channel));
  }

  protected onDragEnd(): void {
    this.mover.endDrag();
    this.over.set(null);
  }

  protected onDragOver(event: DragEvent, d: MonthDay): void {
    if (!this.mover.dragging().length || !this.canDrop(d)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    if (this.over() !== d.key) this.over.set(d.key);
  }

  protected onDragLeave(event: DragEvent): void {
    if (this.mover.leaves(event)) this.over.set(null);
  }

  protected onDrop(event: DragEvent, d: MonthDay): void {
    event.preventDefault();
    this.over.set(null);
    if (this.canDrop(d)) this.mover.dropOnDay(d.date);
    else this.mover.endDrag();
  }
}
