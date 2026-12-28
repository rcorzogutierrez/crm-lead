import { Component, computed, input, model } from '@angular/core';
import { personOptions } from '../core/contact-people';
import { t } from '../core/i18n/i18n';
import { Contact } from '../core/models';

/**
 * Con quién es una acción, cuando el contacto tiene más de una persona (como el contacto de la
 * actividad en los CRM): la principal primero. Sin otras personas no se pinta nada.
 * `value` es el id de la persona; vacío = la principal.
 */
@Component({
  selector: 'app-person-picker',
  host: { class: 'block' },
  template: `
    @if (options().length > 1) {
      <p class="field-label" [id]="idPrefix() + '-who'">{{ label() || t('people.with') }}</p>
      <div class="flex flex-wrap gap-1.5" role="radiogroup" [attr.aria-labelledby]="idPrefix() + '-who'">
        @for (p of options(); track p.id) {
          <button
            type="button"
            role="radio"
            [attr.aria-checked]="value() === p.id"
            (click)="value.set(p.id)"
            class="inline-flex h-8 max-w-full items-center rounded-md border px-2.5 text-label font-semibold transition-colors duration-150"
            [class]="value() === p.id ? 'border-pen bg-pen-soft text-pen-strong' : 'border-rule-strong bg-sheet text-ink-2 hover:border-ink-3 hover:text-ink'"
          >
            <span class="truncate">{{ p.name }}</span>
          </button>
        }
      </div>
    }
  `,
})
export class PersonPicker {
  readonly contact = input.required<Contact | null | undefined>();
  readonly value = model('');
  readonly idPrefix = input('who');
  /** Título del grupo (por defecto «Con»). */
  readonly label = input('');

  protected readonly t = t;
  protected readonly options = computed(() => {
    const c = this.contact();
    return c ? personOptions(c) : [];
  });
}
