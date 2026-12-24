import {
  Component,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideAlignVerticalSpaceAround, LucideCheck } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { dueLabel, timeLabel } from '../../core/dates';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { FollowUpsService } from '../../core/followups.service';
import { intlLocale, t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { FollowUp, channelLabel } from '../../core/models';
import {
  Move,
  SLOT_MINUTES,
  WeekDay,
  WeekItem,
  crowded,
  quarterOf,
  shiftDue,
  slotAt,
  slotOpen,
  spreadHour,
  weekAgenda,
  weekOf,
} from '../../core/week-agenda';
import { ToastService } from '../../core/toast.service';
import { Clash, clashOf } from '../../core/time-clash';
import { UiService } from '../../core/ui.service';
import { ChannelIcon } from '../../shared/channel-icon';

/** Acciones que caben en una hora de la rejilla; el resto se ve abriendo el día. */
const PER_SLOT = 3;

/** Con el teclado, se guarda cuando deja de pulsar las flechas este tiempo (una sola entrada en el registro). */
const KEY_COMMIT_MS = 900;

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
  templateUrl: './agenda-week.html',
})
export class AgendaWeek {
  private readonly clock = inject(Clock);
  private readonly auth = inject(AuthService);
  private readonly followUps = inject(FollowUpsService);
  private readonly members = inject(MembersService);
  private readonly ui = inject(UiService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);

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

  /** Horas nuevas que se ven ya, antes de que la escritura vuelva de Firestore (o mientras se mueve con teclado). */
  private readonly moved = signal<ReadonlyMap<string, Date>>(new Map());

  protected readonly agenda = computed(() =>
    weekAgenda(
      this.week(),
      this.withMoved(this.followUps.pending().filter(this.mine)),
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
  protected readonly dragging = signal<string | null>(null);
  protected readonly over = signal<DropTarget | null>(null);
  /** Lo que oye el lector de pantalla al mover con el teclado. */
  protected readonly announce = signal('');
  private keyMove: { fu: FollowUp; at: Date; timer: ReturnType<typeof setTimeout> } | null = null;

  private withMoved(list: FollowUp[]): FollowUp[] {
    const moved = this.moved();
    if (!moved.size) return list;
    return list.map((f) => {
      const at = moved.get(f.id);
      return at ? { ...f, dueAt: at } : f;
    });
  }

  private setMoved(id: string, at: Date | null): void {
    this.moved.update((m) => {
      const next = new Map(m);
      if (at) next.set(id, at);
      else next.delete(id);
      return next;
    });
  }

  /** Se mueve lo pendiente que es suyo (el admin, cualquiera); lo hecho se queda donde ocurrió. */
  protected canMove(it: WeekItem): boolean {
    return !it.done && (this.auth.isAdmin() || it.fu.assigneeId === this.auth.uid());
  }

  /** La acción tal como está guardada (sin la hora que se le está dando ahora). */
  private original(it: WeekItem): FollowUp {
    return this.followUps.pending().find((f) => f.id === it.fu.id) ?? it.fu;
  }

  protected onDragStart(event: DragEvent, it: WeekItem): void {
    if (!this.canMove(it)) {
      event.preventDefault();
      return;
    }
    event.dataTransfer?.setData('text/plain', it.fu.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dragging.set(it.fu.id);
  }

  protected onDragEnd(): void {
    this.dragging.set(null);
    this.over.set(null);
  }

  protected onDragOver(event: DragEvent, d: WeekDay, hour: number): void {
    if (!this.dragging()) return;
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
      this.over.set({ key: d.key, hour, quarter, at, open, clash: this.clashFor(this.dragging()!, at) });
    }
  }

  protected onDragLeave(event: DragEvent): void {
    const cell = event.currentTarget as HTMLElement;
    if (!cell.contains(event.relatedTarget as Node | null)) this.over.set(null);
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    const target = this.over();
    const id = this.dragging();
    this.onDragEnd();
    const fu = id ? this.followUps.pending().find((f) => f.id === id) : undefined;
    if (!fu || !target?.open || target.at.getTime() === fu.dueAt.getTime()) return;
    void this.save([{ fu, dueAt: target.at }], 'moved');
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
    return o.clash ? `${base} · ${this.clashShort(o.clash)}` : base;
  }

  /** Con quién coincidiría la acción `id` a la hora `at` (las de su mismo responsable, a menos de 15 min). */
  private clashFor(id: string, at: Date): Clash | null {
    const fu = this.followUps.pending().find((f) => f.id === id);
    return fu ? clashOf(at, this.withMoved(this.followUps.pending()), fu.assigneeId, fu.id) : null;
  }

  private clashShort(c: Clash): string {
    const name = c.with[0]!.leadName;
    return c.with.length === 1 ? t('clash.pill1', { name }) : t('clash.pillN', { name, n: c.with.length - 1 });
  }

  private clashLine(c: Clash): string {
    const name = c.with[0]!.leadName;
    return c.with.length === 1 ? t('clash.with1', { name }) : t('clash.withN', { name, n: c.with.length - 1 });
  }

  /** Alt + ↑/↓ mueve 15 min y Alt + ←/→ un día; se guarda al soltar las flechas. */
  protected onCardKey(event: KeyboardEvent, it: WeekItem): void {
    const keys: Record<string, [number, number]> = {
      ArrowUp: [-SLOT_MINUTES, 0],
      ArrowDown: [SLOT_MINUTES, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const step = keys[event.key];
    if (!event.altKey || !step || !this.canMove(it)) return;
    event.preventDefault();
    const fu = this.keyMove?.fu.id === it.fu.id ? this.keyMove.fu : this.original(it);
    if (this.keyMove && this.keyMove.fu.id !== it.fu.id) this.commitKeyMove();
    const from = this.keyMove?.at ?? it.fu.dueAt;
    const at = shiftDue(from, step[0], step[1]);
    if (!slotOpen(at, this.clock.now())) {
      this.announce.set(t('week.move.past'));
      return;
    }
    if (this.keyMove) clearTimeout(this.keyMove.timer);
    this.keyMove = { fu, at, timer: setTimeout(() => this.commitKeyMove(), KEY_COMMIT_MS) };
    this.setMoved(fu.id, at);
    const clash = this.clashFor(fu.id, at);
    this.announce.set(
      t('week.move.at', { day: this.dayName(at), time: timeLabel(at) }) + (clash ? ` ${this.clashLine(clash)}` : ''),
    );
    afterNextRender(() => document.getElementById(`wk-${fu.id}`)?.focus(), {
      injector: this.injector,
    });
  }

  private commitKeyMove(): void {
    const k = this.keyMove;
    if (!k) return;
    clearTimeout(k.timer);
    this.keyMove = null;
    if (k.at.getTime() === k.fu.dueAt.getTime()) {
      this.setMoved(k.fu.id, null);
      return;
    }
    void this.save([{ fu: k.fu, dueAt: k.at }], 'moved');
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
      .map((it) => ({ ...it, fu: this.original(it) }));
    void this.save(spreadHour(items, d.date, hour), 'spread', hour);
  }

  /**
   * Guarda el cambio (las horas nuevas se ven al momento) y lo deja en el registro de la agenda, como
   * Posponer, para que cuente en Mi actividad. El aviso ofrece Deshacer.
   */
  private async save(moves: Move[], kind: 'moved' | 'spread', hour = 0): Promise<void> {
    if (!moves.length) return;
    for (const m of moves) this.setMoved(m.fu.id, m.dueAt);
    try {
      const entries = await this.followUps.rescheduleMany(moves, true);
      const now = this.clock.now();
      const first = moves[0]!;
      // Movida a una hora ocupada: se guarda igual (decide quien la mueve) y el aviso lo dice, con el hueco libre.
      const clash =
        kind === 'moved'
          ? clashOf(first.dueAt, this.followUps.pending(), first.fu.assigneeId, first.fu.id)
          : null;
      let text =
        kind === 'moved'
          ? t('week.moved', {
              name: first.fu.leadName,
              day: dueLabel(first.dueAt, now).toLocaleLowerCase(intlLocale()),
              time: timeLabel(first.dueAt),
            })
          : t('week.spread', { time: this.hourLabel(hour) });
      if (clash) text += ` ${this.clashLine(clash)}`;
      const original = moves.map((m) => m.fu);
      const next = clash?.next;
      this.toast.show(text, {
        extra: next
          ? {
              label: t('clash.use', { time: timeLabel(next) }),
              run: () => void this.save([{ fu: this.original({ fu: first.fu, done: false, late: false }), dueAt: next }], 'moved'),
            }
          : undefined,
        action: {
          label: t('common.undo'),
          run: () =>
            this.toast.follow(
              this.followUps.undoRescheduleMany(original, entries),
              t('common.undone'),
            ),
        },
      });
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      for (const m of moves) if (this.keyMove?.fu.id !== m.fu.id) this.setMoved(m.fu.id, null);
    }
  }
}
