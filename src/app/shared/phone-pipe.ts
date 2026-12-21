import { Pipe, PipeTransform } from '@angular/core';
import { formatPhone } from '../core/phone';

/** `{{ c.phone | phone }}` → "(305) 558-9114". */
@Pipe({ name: 'phone' })
export class PhonePipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return value ? formatPhone(value) : '';
  }
}
