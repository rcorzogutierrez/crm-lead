import { Directive, ElementRef, inject } from '@angular/core';
import { formatPhoneTyping } from '../core/phone';

/**
 * Da formato al teléfono mientras se escribe ("(305) 558-9114"). Escucha en fase de captura
 * para cambiar el valor antes de que el formulario lo lea, y deja el cursor tras el mismo
 * dígito. Al borrar no reformatea, así el retroceso nunca se atasca en un paréntesis.
 */
@Directive({
  selector: 'input[appPhoneInput]',
})
export class PhoneInput {
  constructor() {
    const el = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
    el.addEventListener(
      'input',
      (event) => {
        if (!(event as InputEvent).inputType?.startsWith('insert')) return;
        const value = el.value;
        const formatted = formatPhoneTyping(value);
        if (formatted === value) return;
        const caret = el.selectionStart ?? value.length;
        const digitsBefore = value.slice(0, caret).replace(/\D/g, '').length;
        el.value = formatted;
        const pos = caretAfterDigits(formatted, digitsBefore);
        el.setSelectionRange(pos, pos);
      },
      { capture: true },
    );
  }
}

/** Posición justo después del dígito número `count` (o al principio del número si es 0). */
function caretAfterDigits(text: string, count: number): number {
  if (count === 0) return text.search(/\d|$/);
  let seen = 0;
  for (let i = 0; i < text.length; i++) {
    if (/\d/.test(text[i]) && ++seen === count) return i + 1;
  }
  return text.length;
}
