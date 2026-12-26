import { Component, computed, input } from '@angular/core';
import { LucideDynamicIcon } from '@lucide/angular';
import { t } from '../core/i18n/i18n';
import { LostCode, Stage, isSpam, stageMeta } from '../core/models';

/**
 * Etiqueta de la etapa. Un perdido por spam no se confunde con una venta perdida:
 * sale como "Spam", en tinta sólida y con su icono (el nombre completo va en el `title`).
 */
@Component({
  selector: 'app-stage-badge',
  imports: [LucideDynamicIcon],
  template: `
    @if (spam()) {
      <svg lucideIcon="shield-ban" [size]="12" aria-hidden="true" class="shrink-0"></svg>
      {{ t('stage.spam') }}
    } @else {
      {{ meta().label }}
    }
  `,
  host: {
    class: 'inline-flex h-6 items-center gap-1 rounded-md px-2 text-xs font-semibold whitespace-nowrap',
    '[class]': "spam() ? 'bg-ink text-white' : meta().badge",
    '[attr.title]': "spam() ? t('stage.lost') + ' · ' + t('lost.spam') : null",
  },
})
export class StageBadge {
  readonly stage = input.required<Stage>();
  readonly lostCode = input<LostCode | null>(null);
  protected readonly t = t;
  protected readonly meta = computed(() => stageMeta(this.stage()));
  protected readonly spam = computed(() => isSpam({ stage: this.stage(), lostCode: this.lostCode() }));
}
