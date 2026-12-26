import { Component, computed, inject, input, output } from '@angular/core';
import { LucideDynamicIcon } from '@lucide/angular';
import { AuthService } from '../core/auth.service';
import { timeLabel } from '../core/dates';
import { FollowUpsService } from '../core/followups.service';
import { t } from '../core/i18n/i18n';
import { MembersService } from '../core/members.service';
import { clashOf } from '../core/time-clash';

/**
 * Aviso de hora ocupada al elegir cuándo: «Ya tienes a Octavio a las 10:15», con «Usar 10:30» (el siguiente
 * hueco libre). No impide guardar: se puede dejar a la misma hora. Con `keepable`, además ofrece
 * «Dejar a las 10:15» (en los atajos de un toque, que guardan sin botón).
 */
@Component({
  selector: 'app-clash-notice',
  imports: [LucideDynamicIcon],
  host: { class: 'block empty:hidden' },
  template: `
    @if (text(); as text) {
      <div class="clash-notice" role="status">
        <p class="flex grow basis-64 items-start gap-2">
          <svg lucideIcon="calendar-clock" [size]="15" class="mt-0.5 shrink-0 text-ink-2" aria-hidden="true"></svg>
          <span>{{ text }}</span>
        </p>
        <div class="flex flex-wrap items-center gap-1.5">
          @if (clash()!.next; as next) {
            <button type="button" class="btn-secondary btn-sm max-sm:h-11" [disabled]="busy()" (click)="use.emit(next)">
              {{ t('clash.use', { time: time(next) }) }}
            </button>
          }
          @if (keepable()) {
            <button type="button" class="btn-ghost btn-sm max-sm:h-11" [disabled]="busy()" (click)="keep.emit()">
              {{ t('clash.keep', { time: time(at()!) }) }}
            </button>
          }
        </div>
      </div>
    }
  `,
})
export class ClashNotice {
  private readonly auth = inject(AuthService);
  private readonly followUps = inject(FollowUpsService);
  private readonly members = inject(MembersService);

  /** La hora elegida (null: nada que mirar). */
  readonly at = input<Date | null>(null);
  /** De quién es la acción: solo choca con las suyas ('' = de quien la programa). */
  readonly assigneeId = input.required<string>();
  /** La acción que se está moviendo, para no chocar consigo misma. */
  readonly excludeId = input<string | null>(null);
  readonly keepable = input(false);
  readonly busy = input(false);
  readonly use = output<Date>();
  readonly keep = output<void>();

  protected readonly t = t;

  /** Sin responsable, la acción será de quien la programa (como en `FollowUpsService.schedule`). */
  private readonly owner = computed(() => this.assigneeId() || this.auth.uid());

  protected readonly clash = computed(() => {
    const at = this.at();
    return at ? clashOf(at, this.followUps.pending(), this.owner(), this.excludeId()) : null;
  });

  protected readonly text = computed(() => {
    const c = this.clash();
    if (!c) return '';
    return clashText(c.with.map((f) => f.leadName), c.with[0]!.dueAt, this.owner(), this.auth.uid(), (u) => this.members.name(u));
  });

  protected time(d: Date): string {
    return timeLabel(d);
  }
}

/** «Ya tienes a Octavio a las 10:15» / «… a Octavio y 1 más …»; con la acción de otro, «Laura ya tiene…». */
export function clashText(
  names: readonly string[],
  at: Date,
  assigneeId: string,
  me: string,
  nameOf: (uid: string) => string,
): string {
  const params = { name: names[0] ?? '', n: names.length - 1, time: timeLabel(at), owner: nameOf(assigneeId) };
  const mine = assigneeId === me;
  if (names.length === 1) return t(mine ? 'clash.mine1' : 'clash.other1', params);
  return t(mine ? 'clash.mineN' : 'clash.otherN', params);
}
