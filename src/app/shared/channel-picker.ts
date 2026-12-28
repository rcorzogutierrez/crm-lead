import { Component, computed, input, model } from '@angular/core';
import { t } from '../core/i18n/i18n';
import { CHANNELS, ContactChannel } from '../core/models';
import { ChannelIcon } from './channel-icon';

/** Canal de una acción (llamada, WhatsApp, email, reunión, tarea): la próxima o la que se acaba de hacer. */
@Component({
  selector: 'app-channel-picker',
  host: { class: 'block' },
  imports: [ChannelIcon],
  template: `
    <div class="flex flex-wrap gap-1.5" role="radiogroup" [attr.aria-labelledby]="labelledBy() || null" [attr.aria-label]="labelledBy() ? null : label() || t('next.channel')">
      @for (c of shown(); track c.id) {
        <button
          type="button"
          role="radio"
          [attr.aria-checked]="value() === c.id"
          (click)="value.set(c.id)"
          class="inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-label font-semibold transition-colors duration-150"
          [class]="
            value() === c.id
              ? 'border-pen bg-pen-soft text-pen-strong'
              : 'border-rule-strong bg-sheet text-ink-2 hover:border-ink-3 hover:text-ink'
          "
        >
          <app-channel-icon [type]="c.id" [size]="14" />
          {{ c.label }}
        </button>
      }
    </div>
  `,
})
export class ChannelPicker {
  readonly value = model<ContactChannel>('call');
  /** Nombre del grupo para lectores de pantalla (por defecto «Canal»). */
  readonly label = input('');
  /** Id de un título visible que nombra el grupo, en vez de `label`. */
  readonly labelledBy = input('');
  /** Canales a elegir (por defecto, todos). */
  readonly only = input<readonly ContactChannel[] | null>(null);
  protected readonly shown = computed(() => {
    const only = this.only();
    return only ? CHANNELS.filter((c) => only.includes(c.id)) : CHANNELS;
  });
  protected readonly t = t;
}
