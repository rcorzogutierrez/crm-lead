import { Component, inject, input } from '@angular/core';
import { CustomValues, FieldDef, dueInfo, formatValue } from '../core/custom-fields';
import { Clock } from '../core/clock.service';
import { t } from '../core/i18n/i18n';

/**
 * Valores de los campos personalizados como lista de datos (ficha del contacto y del negocio).
 * Una fecha con aviso dice cuánto falta: vencida en cinta roja, dentro del aviso en resaltador.
 */
@Component({
  selector: 'app-custom-values',
  template: `
    @for (f of defs(); track f.id) {
      <div>
        <dt class="text-xs text-ink-3">{{ f.label }}</dt>
        <dd class="flex flex-wrap items-center gap-x-2 gap-y-1 break-words" [class.tabular]="f.type !== 'text' && f.type !== 'select'" [class.text-ink-3]="values()[f.id] === undefined">
          {{ format(f) }}
          @if (due(f); as d) {
            <span class="due-tag" [attr.data-state]="d.state">{{ d.label }}</span>
          }
        </dd>
      </div>
    }
  `,
  host: { class: 'contents' },
})
export class CustomValuesList {
  private readonly clock = inject(Clock);
  readonly defs = input.required<readonly FieldDef[]>();
  readonly values = input.required<CustomValues>();
  protected readonly t = t;

  protected format(f: FieldDef): string {
    return formatValue(f, this.values()[f.id]);
  }
  protected due(f: FieldDef) {
    return dueInfo(f, this.values()[f.id], this.clock.now());
  }
}
