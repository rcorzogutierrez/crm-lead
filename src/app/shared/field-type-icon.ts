import { Component, computed, input } from '@angular/core';
import { LucideDynamicIcon } from '@lucide/angular';
import { IconName } from './icons';
import { FieldType } from '../core/custom-fields';

const ICONS = {
  text: 'type',
  number: 'hash',
  money: 'dollar-sign',
  date: 'calendar',
  bool: 'toggle-right',
  select: 'list',
} as const satisfies Record<string, IconName>;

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
  protected readonly icon = computed(() => ICONS[this.type()] ?? 'type');
}
