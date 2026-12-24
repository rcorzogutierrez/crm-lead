import { Injectable, Injector, afterNextRender, inject, signal } from '@angular/core';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { dueLabel, timeLabel } from '../../core/dates';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { FollowUpsService } from '../../core/followups.service';
import { intlLocale, t } from '../../core/i18n/i18n';
import { FollowUp } from '../../core/models';
import { Clash, clashOf } from '../../core/time-clash';
import { ToastService } from '../../core/toast.service';
import { Move, SLOT_MINUTES, shiftDue, slotOpen } from '../../core/week-agenda';

/** Con el teclado, se guarda cuando deja de pulsar las flechas este tiempo (una sola entrada en el registro). */
const KEY_COMMIT_MS = 900;

/** Qué se movió, para el aviso: una acción, una hora repartida o varias pasadas a otro día. */
export type MoveKind =
  { kind: 'moved' } | { kind: 'spread'; hour: number } | { kind: 'day'; day: Date };

/**
 * Mover acciones en la agenda (Día, Semana y Mes): arrastrar, Alt + flechas y repartir. Cada vista pone
 * sus celdas de destino; esto guarda en un lote (`rescheduleMany`, con su entrada en el registro de la
 * agenda como Posponer), enseña las horas nuevas al momento y avisa con Deshacer. Se provee en cada vista.
 */
@Injectable()
export class AgendaMover {
  private readonly auth = inject(AuthService);
  private readonly clock = inject(Clock);
  private readonly followUps = inject(FollowUpsService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);

  /** Horas nuevas que se ven ya, antes de que la escritura vuelva de Firestore (o mientras se mueve con teclado). */
  private readonly moved = signal<ReadonlyMap<string, Date>>(new Map());
  /** Lo que se está arrastrando (una acción, o varias en el mes). */
  readonly dragging = signal<readonly string[]>([]);
  /**
   * Arrastrar solo con ratón o trackpad: en una pantalla táctil, mantener pulsado arrastraría en vez de
   * desplazar la página (ahí se reprograma con Posponer).
   */
  readonly pointerDrag = typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
  /** Lo que oye el lector de pantalla al mover con el teclado. */
  readonly announce = signal('');
  private keyMove: { fu: FollowUp; at: Date; timer: ReturnType<typeof setTimeout> } | null = null;

  /** La lista con las horas que se están dando ahora. */
  withMoved(list: readonly FollowUp[]): FollowUp[] {
    const moved = this.moved();
    if (!moved.size) return [...list];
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
  canMove(fu: FollowUp, done = false): boolean {
    return (
      !done && fu.status === 'pending' && (this.auth.isAdmin() || fu.assigneeId === this.auth.uid())
    );
  }

  /** La acción tal como está guardada (sin la hora que se le está dando ahora). */
  original(id: string): FollowUp | undefined {
    return this.followUps.pending().find((f) => f.id === id);
  }

  isDragging(id: string): boolean {
    return this.dragging().includes(id);
  }

  startDrag(event: DragEvent, ids: readonly string[]): void {
    if (!ids.length) {
      event.preventDefault();
      return;
    }
    event.stopPropagation();
    event.dataTransfer?.setData('text/plain', ids.join(','));
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dragging.set(ids);
  }

  endDrag(): void {
    this.dragging.set([]);
  }

  /** ¿Sale el puntero de la celda (y no solo pasa a algo de dentro)? */
  leaves(event: DragEvent): boolean {
    const cell = event.currentTarget as HTMLElement;
    return !cell.contains(event.relatedTarget as Node | null);
  }

  /** Con quién coincidiría la acción `id` a la hora `at` (las de su mismo responsable, a menos de 15 min). */
  clashFor(id: string, at: Date): Clash | null {
    const fu = this.original(id);
    return fu ? clashOf(at, this.withMoved(this.followUps.pending()), fu.assigneeId, fu.id) : null;
  }

  clashShort(c: Clash): string {
    const name = c.with[0]!.leadName;
    return c.with.length === 1
      ? t('clash.pill1', { name })
      : t('clash.pillN', { name, n: c.with.length - 1 });
  }

  private clashLine(c: Clash): string {
    const name = c.with[0]!.leadName;
    return c.with.length === 1
      ? t('clash.with1', { name })
      : t('clash.withN', { name, n: c.with.length - 1 });
  }

  /** Suelta lo arrastrado a la hora `at` (Día y Semana). */
  dropAt(at: Date): void {
    const [id] = this.dragging();
    this.endDrag();
    const fu = id ? this.original(id) : undefined;
    if (!fu || !slotOpen(at, this.clock.now()) || at.getTime() === fu.dueAt.getTime()) return;
    void this.save([{ fu, dueAt: at }], { kind: 'moved' });
  }

  /**
   * Suelta lo arrastrado en el día `day` (Mes): cada acción conserva su hora; si en ese día su hora ya pasó
   * (se pasan a hoy), va al siguiente cuarto de hora.
   */
  dropOnDay(day: Date): void {
    const ids = this.dragging();
    this.endDrag();
    const now = this.clock.now();
    const step = SLOT_MINUTES * 60_000;
    const moves: Move[] = [];
    for (const id of ids) {
      const fu = this.original(id);
      if (!fu) continue;
      const at = new Date(day);
      at.setHours(fu.dueAt.getHours(), fu.dueAt.getMinutes(), 0, 0);
      const dueAt =
        at.getTime() >= now.getTime() ? at : new Date(Math.ceil(now.getTime() / step) * step);
      if (dueAt.getTime() !== fu.dueAt.getTime()) moves.push({ fu, dueAt });
    }
    void this.save(moves, { kind: 'day', day });
  }

  /**
   * Alt + ↑/↓ mueve 15 min y Alt + ←/→ un día; se guarda al dejar de pulsar. Devuelve si la tecla era suya.
   * `focusId` es el elemento que recupera el foco cuando la acción cambia de sitio.
   */
  onKey(
    event: KeyboardEvent,
    current: FollowUp,
    focusId: string,
    dayName: (d: Date) => string,
  ): boolean {
    const keys: Record<string, [number, number]> = {
      ArrowUp: [-SLOT_MINUTES, 0],
      ArrowDown: [SLOT_MINUTES, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const step = keys[event.key];
    if (!event.altKey || !step || !this.canMove(current)) return false;
    event.preventDefault();
    if (this.keyMove && this.keyMove.fu.id !== current.id) this.commitKeyMove();
    const fu = this.keyMove?.fu ?? this.original(current.id) ?? current;
    const at = shiftDue(this.keyMove?.at ?? current.dueAt, step[0], step[1]);
    if (!slotOpen(at, this.clock.now())) {
      this.announce.set(t('week.move.past'));
      return true;
    }
    if (this.keyMove) clearTimeout(this.keyMove.timer);
    this.keyMove = { fu, at, timer: setTimeout(() => this.commitKeyMove(), KEY_COMMIT_MS) };
    this.setMoved(fu.id, at);
    const clash = this.clashFor(fu.id, at);
    this.announce.set(
      t('week.move.at', { day: dayName(at), time: timeLabel(at) }) +
        (clash ? ` ${this.clashLine(clash)}` : ''),
    );
    afterNextRender(() => document.getElementById(focusId)?.focus(), { injector: this.injector });
    return true;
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
    void this.save([{ fu: k.fu, dueAt: k.at }], { kind: 'moved' });
  }

  /**
   * Guarda el cambio (las horas nuevas se ven al momento) y lo deja en el registro de la agenda, como
   * Posponer, para que cuente en Mi actividad. El aviso ofrece Deshacer.
   */
  async save(moves: Move[], what: MoveKind): Promise<void> {
    if (!moves.length) return;
    for (const m of moves) this.setMoved(m.fu.id, m.dueAt);
    try {
      const entries = await this.followUps.rescheduleMany(moves, true);
      const now = this.clock.now();
      const first = moves[0]!;
      // Movida a una hora ocupada: se guarda igual (decide quien la mueve) y el aviso lo dice, con el hueco libre.
      const clash =
        what.kind === 'moved'
          ? clashOf(first.dueAt, this.followUps.pending(), first.fu.assigneeId, first.fu.id)
          : null;
      const day = (d: Date) => dueLabel(d, now).toLocaleLowerCase(intlLocale());
      let text =
        what.kind === 'moved'
          ? t('week.moved', {
              name: first.fu.leadName,
              day: day(first.dueAt),
              time: timeLabel(first.dueAt),
            })
          : what.kind === 'spread'
            ? t('week.spread', { time: `${String(what.hour).padStart(2, '0')}:00` })
            : moves.length === 1
              ? t('week.moved', {
                  name: first.fu.leadName,
                  day: day(first.dueAt),
                  time: timeLabel(first.dueAt),
                })
              : t('month.movedN', { n: moves.length, day: day(what.day) });
      if (clash) text += ` ${this.clashLine(clash)}`;
      const original = moves.map((m) => m.fu);
      const next = clash?.next;
      this.toast.show(text, {
        extra: next
          ? {
              label: t('clash.use', { time: timeLabel(next) }),
              run: () => {
                const fu = this.original(first.fu.id);
                if (fu) void this.save([{ fu, dueAt: next }], { kind: 'moved' });
              },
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
