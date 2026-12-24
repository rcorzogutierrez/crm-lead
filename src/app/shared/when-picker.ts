import { Component, computed, inject, input, linkedSignal, model, untracked } from '@angular/core';
import { I18nKey, t } from '../core/i18n/i18n';
import { Clock } from '../core/clock.service';
import { dueLabel, inMinutes, presetDate, timeLabel, toLocalInput } from '../core/dates';
import { ClashNotice } from './clash-notice';

type Preset = 'in1h' | 'in2h' | 'tomorrow' | 'in3' | 'nextWeek' | 'custom';

/**
 * Selector de fecha de la próxima acción: atajos de un toque (en horas o en días) + fecha exacta.
 * El valor es la fecha elegida; debajo se lee el día y la hora que queda guardada.
 */
@Component({
  selector: 'app-when-picker',
  imports: [ClashNotice],
  host: { class: 'block' },
  template: `
    <div class="flex flex-wrap gap-1.5" role="radiogroup" [attr.aria-label]="t('when.label')">
      @for (p of presets; track p.id) {
        <button
          type="button"
          role="radio"
          [attr.aria-checked]="active() === p.id"
          (click)="pick(p.id)"
          class="h-8 rounded-md border px-2.5 text-label font-semibold transition-colors duration-150"
          [class]="
            active() === p.id
              ? 'border-pen bg-pen text-white'
              : 'border-rule-strong bg-sheet text-ink-2 hover:border-ink-3 hover:text-ink'
          "
        >
          {{ t(p.label) }}
        </button>
      }
    </div>
    @if (active() !== 'custom') {
      <p class="mt-1.5 text-label text-ink-2" aria-live="polite">{{ t('when.at', { day: dayText(), time: timeText() }) }}</p>
    } @else {
      <input
        type="datetime-local"
        class="input mt-2"
        [attr.aria-label]="t('when.exact')"
        [value]="localValue()"
        (input)="setCustom($any($event.target).value)"
      />
    }
    @if (assigneeId() !== null) {
      <app-clash-notice class="mt-2" [at]="value()" [assigneeId]="assigneeId()!" [excludeId]="excludeId()" (use)="useSlot($event)" />
    }
  `,
})
export class WhenPicker {
  private readonly clock = inject(Clock);
  readonly value = model<Date>(presetDate('tomorrow', new Date()));
  /** De quién será la acción: con él, avisa si ya tiene otra a esa hora (y propone el siguiente hueco). */
  readonly assigneeId = input<string | null>(null);
  /** La acción que se reprograma o se completa, que no cuenta como ocupada. */
  readonly excludeId = input<string | null>(null);

  protected readonly t = t;
  protected readonly presets: { id: Preset; label: I18nKey }[] = [
    { id: 'in1h', label: 'when.in1h' },
    { id: 'in2h', label: 'when.in2h' },
    { id: 'tomorrow', label: 'due.tomorrow' },
    { id: 'in3', label: 'when.in3' },
    { id: 'nextWeek', label: 'when.nextWeek' },
    { id: 'custom', label: 'when.custom' },
  ];

  /** Última fecha escrita a mano: mientras no cambie, sigue marcado "Otra fecha". */
  private customAt: number | null = null;

  /**
   * Atajo marcado, derivado de la fecha: si el padre la cambia (p. ej. al reabrir la captura),
   * se marca el atajo que le corresponde. Se conserva el elegido mientras siga encajando.
   */
  protected readonly active = linkedSignal<Date, Preset>({
    source: this.value,
    computation: (value, prev) => {
      if (prev && this.fits(prev.value, value)) return prev.value;
      return this.presets.find((p) => p.id !== 'custom' && this.fits(p.id, value))?.id ?? 'custom';
    },
  });
  protected readonly localValue = computed(() => toLocalInput(this.value()));
  protected readonly dayText = computed(() => dueLabel(this.value(), this.clock.now()));
  protected readonly timeText = computed(() => timeLabel(this.value()));

  protected pick(p: Preset): void {
    if (p === 'custom') this.customAt = this.value().getTime();
    this.active.set(p);
    if (p !== 'custom') this.value.set(this.dateFor(p, this.clock.now()));
  }

  /** «Usar 10:30»: el hueco libre queda como fecha exacta, a la vista para retocarla. */
  protected useSlot(d: Date): void {
    this.customAt = d.getTime();
    this.active.set('custom');
    this.value.set(d);
  }

  protected setCustom(v: string): void {
    const d = new Date(v);
    if (Number.isNaN(d.getTime())) return;
    this.customAt = d.getTime();
    this.value.set(d);
  }

  private dateFor(p: Exclude<Preset, 'custom'>, now: Date): Date {
    if (p === 'in1h') return inMinutes(60, now);
    if (p === 'in2h') return inMinutes(120, now);
    return presetDate(p, now);
  }

  private fits(p: Preset, value: Date): boolean {
    if (p === 'custom') return value.getTime() === this.customAt;
    return this.dateFor(p, untracked(this.clock.now)).getTime() === value.getTime();
  }
}
