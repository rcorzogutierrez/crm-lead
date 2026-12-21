import { Component, computed, input } from '@angular/core';
import { LucideCalendar, LucideDollarSign, LucideDynamicIcon, LucideHash, LucideList, LucideToggleRight, LucideType } from '@lucide/angular';
import { FieldType } from '../core/custom-fields';

const ICONS = {
  text: LucideType,
  number: LucideHash,
  money: LucideDollarSign,
  date: LucideCalendar,
  bool: LucideToggleRight,
  select: LucideList,
} as const;

/** Icono del tipo de un campo personalizado (siempre acompañado de su nombre). */
@Component({
  selector: 'app-field-type-icon',
  imports: [LucideDynamicIcon],
  template: `<svg [lucideIcon]="icon()" [size]="size()" aria-hidden="true"></svg>`,
  host: { class: 'inline-flex shrink-0' },
})
export class FieldTypeIcon {
  readonly type = input.required<FieldType>();
  readonly size = input(16);
  protected readonly icon = computed(() => ICONS[this.type()] ?? LucideType);
}
