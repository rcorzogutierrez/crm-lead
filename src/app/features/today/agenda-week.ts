import { Component, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideAlignVerticalSpaceAround, LucideCheck } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { FollowUpsService } from '../../core/followups.service';
import { intlLocale, t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { FollowUp, channelLabel } from '../../core/models';
import {
  WeekDay,
  WeekItem,
  crowded,
  quarterOf,
  slotAt,
  slotOpen,
  spreadHour,
  weekAgenda,
  weekOf,
} from '../../core/week-agenda';
import { AgendaMover } from './agenda-mover';
import { Clash } from '../../core/time-clash';
import { UiService } from '../../core/ui.service';
import { ChannelIcon } from '../../shared/channel-icon';

/** Acciones que caben en una hora de la rejilla; el resto se ve abriendo el día. */
const PER_SLOT = 3;

/** El tramo de 15 min bajo el puntero mientras se arrastra. */
interface DropTarget {
  key: string;
  hour: number;
  quarter: number;
  at: Date;
  open: boolean;
  /** Con quién coincide en ese tramo (sin ella misma). */
  clash: Clash | null;
}

/**
 * La semana de la agenda, de lunes a domingo. En pantallas anchas, una página de agenda con la columna
 * de horas, el margen rojo y un día por columna (como el calendario semanal de los CRM); en las
 * estrechas, la lista de los siete días. Cada acción abre su negocio y cada día, su página.
 */
@Component({
  selector: 'app-agenda-week',
  imports: [NgTemplateOutlet, RouterLink, ChannelIcon, LucideCheck, LucideAlignVerticalSpaceAround],
  providers: [AgendaMover],
  templateUrl: './agenda-week.html',
})
export class AgendaWeek {
  private readonly clock = inject(Clock);
  private readonly auth = inject(AuthService);
  private readonly followUps = inject(FollowUpsService);
  private readonly members = inject(MembersService);
  private readonly ui = inject(UiService);
  protected readonly mover = inject(AgendaMover);

  /** Cualquier día de la semana que se muestra. */
  readonly week = input.required<Date>();
  /** Un admin con "Todo el equipo": todo; si no, solo lo suyo. */
  readonly team = input(false);
  /** Con "Todo el equipo", un solo vendedor elegido en la tabla del equipo. */
  readonly seller = input<string | null>(null);

  protected readonly t = t;
  protected readonly perSlot = PER_SLOT;
  protected readonly showDone = this.ui.agendaShowsDone;

  private readonly range = computed(() => weekOf(this.week()), {
    equal: (a, b) => a.start.getTime() === b.start.getTime(),
  });
  private readonly doneLive = this.followUps.doneIn(() => this.range());

  private readonly mine = (f: FollowUp) =>
    !this.auth.isAdmin() ||
    (this.team()
      ? !this.seller() || f.assigneeId === this.seller()
      : f.assigneeId === this.auth.uid());

  protected readonly agenda = computed(() =>
    weekAgenda(
      this.week(),
      this.mover.withMoved(this.followUps.pending().filter(this.mine)),
      this.doneLive.data().filter(this.mine),
      this.clock.now(),
      this.showDone(),
    ),
  );

  /** ¿Se dice de quién es cada acción? Solo con todo el equipo a la vista. */
  protected readonly showOwner = computed(() => this.team() && !this.seller());

  protected readonly loading = computed(() => this.followUps.loading() || this.doneLive.loading());
  readonly error = computed(() => this.doneLive.error());

  /** La cinta de "ahora" cruza la columna de hoy en la hora actual, a su minuto. */
  protected readonly nowHour = computed(() => this.clock.now().getHours());
  protected readonly nowPercent = computed(() => (this.clock.now().getMinutes() / 60) * 100);
  protected readonly nowLabel = computed(() =>
    new Intl.DateTimeFormat(intlLocale(), {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(this.clock.now()),
  );

  protected readonly summary = computed(() => {
    const a = this.agenda();
    if (!a.total && !a.done) return '';
    const parts: string[] = [];
    if (this.showDone())
      parts.push(t(a.total === 1 ? 'week.sum.total1' : 'week.sum.totalN', { n: a.total }));
    else if (a.total)
      parts.push(t(a.total === 1 ? 'week.sum.pending1' : 'week.sum.pendingN', { n: a.total }));
    if (a.done) parts.push(t(a.done === 1 ? 'month.sum.done1' : 'month.sum.doneN', { n: a.done }));
    if (a.late) parts.push(t(a.late === 1 ? 'month.sum.late1' : 'month.sum.lateN', { n: a.late }));
    if (a.peak && a.peak.total > 1)
      parts.push(t('month.sum.peak', { day: this.dayName(a.peak.date), n: a.peak.total }));
    return parts.join(' · ');
  });

  protected hourLabel(h: number): string {
    return `${String(h).padStart(2, '0')}:00`;
  }

  protected timeOf(f: FollowUp): string {
    return this.hhmm(f.dueAt);
  }

  private hhmm(d: Date): string {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  /** Horas desplegadas con "+N más" (día + hora): muestran todas sus acciones en la casilla. */
  private readonly opened = signal<ReadonlySet<string>>(new Set());

  protected isOpen(d: WeekDay, hour: number): boolean {
    return this.opened().has(`${d.key}-${hour}`);
  }

  protected toggle(d: WeekDay, hour: number): void {
    const k = `${d.key}-${hour}`;
    this.opened.update((s) => {
      const n = new Set(s);
      if (!n.delete(k)) n.add(k);
      return n;
    });
  }

  /** Lo que se ve en una casilla: las primeras o, desplegada, todas. */
  protected shown(d: WeekDay, hour: number): WeekItem[] {
    const all = this.slot(d, hour);
    return this.isOpen(d, hour) ? all : all.slice(0, this.perSlot);
  }

  protected slot(d: WeekDay, hour: number): WeekItem[] {
    return d.byHour.get(hour) ?? [];
  }

  protected weekday(d: Date): string {
    return new Intl.DateTimeFormat(intlLocale(), { weekday: 'short' }).format(d).replace('.', '');
  }

  protected dayName(d: Date): string {
    return new Intl.DateTimeFormat(intlLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(d);
  }

  /** Iniciales del responsable (con todo el equipo a la vista). */
  protected initials(uid: string): string {
    return this.members
      .name(uid)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('');
  }

  protected owner(uid: string): string {
    return this.members.name(uid);
  }

  /** Nombre accesible de una acción: hora, canal, negocio, estado y responsable. */
  protected itemLabel(it: WeekItem): string {
    const parts = [this.timeOf(it.fu), channelLabel(it.fu.channel), it.fu.leadName];
    if (it.fu.company) parts.push(it.fu.company);
    if (it.late) parts.push(t('week.late'));
    if (it.done) parts.push(it.fu.result ? t('fu.noAnswer') : t('fu.doneBtn'));
    if (this.showOwner()) parts.push(this.owner(it.fu.assigneeId));
    return parts.join(', ');
  }

  /**
   * Lo que el lector de pantalla oye además del texto visible de una acción: canal y estado (y, en la
   * rejilla, que no muestra empresa ni nombre del responsable, también esos).
   */
  protected itemExtra(it: WeekItem, grid: boolean): string {
    const parts = [channelLabel(it.fu.channel)];
    if (grid && it.fu.company) parts.push(it.fu.company);
    if (it.late && grid) parts.push(t('week.late'));
    if (it.done) parts.push(it.fu.result ? t('fu.noAnswer') : t('fu.doneBtn'));
    if (grid && this.showOwner()) parts.push(this.owner(it.fu.assigneeId));
    return parts.join(', ');
  }

  /** Nombre accesible del encabezado de un día: fecha y avisos. */
  protected dayLabel(d: WeekDay): string {
    const parts = [this.dayName(d.date)];
    parts.push(
      d.total
        ? t(d.total === 1 ? 'week.count1' : 'week.countN', { n: d.total })
        : t('month.cellEmpty'),
    );
    if (!this.showDone() && d.done)
      parts.push(t(d.done === 1 ? 'month.sum.done1' : 'month.sum.doneN', { n: d.done }));
    if (d.late) parts.push(t(d.late === 1 ? 'month.sum.late1' : 'month.sum.lateN', { n: d.late }));
    return parts.join('. ');
  }

  // ---- Mover: arrastrar a otro día u hora (tramos de 15 min), Alt + flechas, repartir una hora ----

  protected readonly quarters = [0, 1, 2, 3];
  protected readonly over = signal<DropTarget | null>(null);

  protected canMove(it: WeekItem): boolean {
    return this.mover.canMove(it.fu, it.done);
  }

  protected onDragStart(event: DragEvent, it: WeekItem): void {
    this.mover.startDrag(event, this.canMove(it) ? [it.fu.id] : []);
  }

  protected onDragEnd(): void {
    this.mover.endDrag();
    this.over.set(null);
  }

  protected onDragOver(event: DragEvent, d: WeekDay, hour: number): void {
    const [id] = this.mover.dragging();
    if (!id) return;
    const cell = event.currentTarget as HTMLElement;
    const rect = cell.getBoundingClientRect();
    const quarter = quarterOf(event.clientY - rect.top, rect.height);
    const at = slotAt(d.date, hour, quarter);
    const open = slotOpen(at, this.clock.now());
    if (open) {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    }
    const cur = this.over();
    if (cur?.key !== d.key || cur.hour !== hour || cur.quarter !== quarter) {
      this.over.set({ key: d.key, hour, quarter, at, open, clash: this.mover.clashFor(id, at) });
    }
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

  protected isOver(d: WeekDay, hour: number): boolean {
    const o = this.over();
    return !!o && o.key === d.key && o.hour === hour;
  }

  /** Etiqueta del tramo bajo el puntero: "jue 24 · 10:30", y "· con Dany" si ya hay otra a esa hora. */
  protected overLabel(): string {
    const o = this.over();
    if (!o) return '';
    const base = `${this.weekday(o.at)} ${o.at.getDate()} · ${this.hhmm(o.at)}`;
    return o.clash ? `${base} · ${this.mover.clashShort(o.clash)}` : base;
  }

  /** Alt + ↑/↓ mueve 15 min y Alt + ←/→ un día; se guarda al soltar las flechas. */
  protected onCardKey(event: KeyboardEvent, it: WeekItem): void {
    if (!this.canMove(it)) return;
    this.mover.onKey(event, it.fu, `wk-${it.fu.id}`, (d) => this.dayName(d));
  }

  /** ¿Se ofrece repartir esta hora? Si hay dos o más suyas a la misma hora y la hora no ha pasado. */
  protected canSpread(d: WeekDay, hour: number): boolean {
    const items = this.slot(d, hour).filter((it) => this.canMove(it));
    return crowded(items) && slotOpen(slotAt(d.date, hour, 3), this.clock.now());
  }

  protected spreadLabel(d: WeekDay, hour: number): string {
    return t('week.spreadLabel', { time: this.hourLabel(hour), day: this.dayName(d.date) });
  }

  protected spread(d: WeekDay, hour: number): void {
    const items = this.slot(d, hour)
      .filter((it) => this.canMove(it))
      .map((it) => ({ ...it, fu: this.mover.original(it.fu.id) ?? it.fu }));
    void this.mover.save(spreadHour(items, d.date, hour), { kind: 'spread', hour });
  }
}
