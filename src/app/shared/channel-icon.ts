import { Component, computed, input } from '@angular/core';
import { LucideDynamicIcon } from '@lucide/angular';
import { IconName } from './icons';
import { ActivityType } from '../core/models';

const ICONS = {
  call: 'phone',
  whatsapp: 'message-circle',
  email: 'mail',
  meeting: 'users',
  task: 'square-check',
  note: 'sticky-note',
  stage: 'arrow-right-left',
  created: 'sparkles',
  followup: 'calendar-check',
  pricing: 'tag',
  invoice: 'file-text',
  payment: 'banknote',
} as const satisfies Record<string, IconName>;

@Component({
  selector: 'app-channel-icon',
  imports: [LucideDynamicIcon],
  template: `<svg [lucideIcon]="icon()" [size]="size()" [strokeWidth]="1.75" aria-hidden="true"></svg>`,
  host: { class: 'inline-flex shrink-0' },
})
export class ChannelIcon {
  readonly type = input.required<ActivityType>();
  readonly size = input(16);
  protected readonly icon = computed(() => ICONS[this.type()] ?? 'sticky-note');
}
