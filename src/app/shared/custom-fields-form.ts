import { Component, input, model } from '@angular/core';
import { FieldDef, invalidInput } from '../core/custom-fields';
import { t } from '../core/i18n/i18n';

/**
 * Campos personalizados dentro de un formulario (ficha del contacto, cerrar como ganado,
 * ficha del negocio). Trabaja con lo escrito (texto); quien guarda lo pasa a valores con
 * `fromInput` y comprueba obligatorios con `missingRequired`.
 */
@Component({
  selector: 'app-custom-fields-form',
  host: { class: 'block' },
  template: `
    <div class="grid grid-cols-1 gap-4" [class.sm:grid-cols-2]="columns() === 2">
      @for (f of defs(); track f.id) {
        <div class="min-w-0">
          <label class="field-label" [for]="idFor(f)">
            {{ f.label }}
            @if (f.required) {
              <span class="text-ribbon" aria-hidden="true">*</span>
              <span class="sr-only">({{ t('fields.requiredShort') }})</span>
            }
          </label>
          @switch (f.type) {
            @case ('select') {
              <select class="input" [id]="idFor(f)" [attr.aria-invalid]="bad(f) || null" [attr.aria-describedby]="bad(f) ? idFor(f) + '-err' : null" (change)="set(f, $any($event.target).value)">
                <option value="" [selected]="!raw(f)">—</option>
                @if (raw(f) && !f.options.includes(raw(f))) {
                  <option [value]="raw(f)" selected>{{ raw(f) }}</option>
                }
                @for (o of f.options; track o) {
                  <option [value]="o" [selected]="raw(f) === o">{{ o }}</option>
                }
              </select>
            }
            @case ('bool') {
              <select class="input" [id]="idFor(f)" [attr.aria-invalid]="bad(f) || null" [attr.aria-describedby]="bad(f) ? idFor(f) + '-err' : null" (change)="set(f, $any($event.target).value)">
                <option value="" [selected]="!raw(f)">—</option>
                <option value="yes" [selected]="raw(f) === 'yes'">{{ t('common.yes') }}</option>
                <option value="no" [selected]="raw(f) === 'no'">{{ t('common.no') }}</option>
              </select>
            }
            @case ('date') {
              <input class="input tabular" type="date" [id]="idFor(f)" [value]="raw(f)" [attr.aria-invalid]="bad(f) || null" [attr.aria-describedby]="bad(f) ? idFor(f) + '-err' : null" (input)="set(f, $any($event.target).value)" />
            }
            @case ('text') {
              <input class="input" autocomplete="off" maxlength="500" [id]="idFor(f)" [value]="raw(f)" [attr.aria-invalid]="bad(f) || null" [attr.aria-describedby]="bad(f) ? idFor(f) + '-err' : null" (input)="set(f, $any($event.target).value)" />
            }
            @default {
              <div class="relative">
                @if (f.type === 'money') {
                  <span class="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-ink-3" aria-hidden="true">$</span>
                }
                <input
                  class="input tabular"
                  [class.pl-7]="f.type === 'money'"
                  inputmode="decimal"
                  autocomplete="off"
                  [id]="idFor(f)"
                  [value]="raw(f)"
                  [attr.aria-invalid]="bad(f) || null"
                  [attr.aria-describedby]="bad(f) ? idFor(f) + '-err' : null"
                  (input)="set(f, $any($event.target).value)"
                />
              </div>
            }
          }
          @if (bad(f)) {
            <p class="field-error" [id]="idFor(f) + '-err'">{{ invalid(f) ? t(f.type === 'date' ? 'fields.badDate' : 'fields.badNumber') : t('fields.requiredError') }}</p>
          }
          @if (f.type === 'date' && f.alertDays !== null && hints()) {
            <p class="mt-1 text-xs text-ink-3">{{ t('fields.alertHint', { n: f.alertDays }) }}</p>
          }
        </div>
      }
    </div>
  `,
})
export class CustomFieldsForm {
  readonly defs = input.required<readonly FieldDef[]>();
  /** Lo escrito en cada campo, por clave de campo. */
  readonly values = model.required<Record<string, string>>();
  /** Prefijo de los id (varios formularios en la misma página). */
  readonly idPrefix = input('cf');
  readonly columns = input<1 | 2>(1);
  /** Marca los obligatorios vacíos (tras intentar guardar). */
  readonly showErrors = input(false);
  /** Explica bajo una fecha con aviso cuándo avisa. */
  readonly hints = input(true);

  protected readonly t = t;

  protected idFor(f: FieldDef): string {
    return `${this.idPrefix()}-${f.id}`;
  }
  protected raw(f: FieldDef): string {
    return this.values()[f.id] ?? '';
  }
  protected set(f: FieldDef, v: string): void {
    this.values.update((all) => ({ ...all, [f.id]: v }));
  }
  protected invalid(f: FieldDef): boolean {
    return invalidInput(f, this.raw(f));
  }
  protected bad(f: FieldDef): boolean {
    return this.invalid(f) || (this.showErrors() && f.required && !this.raw(f).trim());
  }
}
