import { Component, computed, input } from '@angular/core';
import { FieldTree, SchemaPath, validate } from '@angular/forms/signals';
import { companyPhoneFix } from '../core/contact-phones';
import { t } from '../core/i18n/i18n';
import { formatPhone, looksLikePhone } from '../core/phone';

/**
 * La empresa no puede ser un teléfono. Sin nombre de la persona se repite el del negocio en
 * Nombre y Empresa, y eso sirve de referencia; un número no (como las reglas de validación de
 * una propiedad en los CRM). No se guarda hasta corregirlo: lo hace `CompanyPhone` de un toque.
 */
export function companyNotPhone(path: SchemaPath<string>): void {
  validate(path, ({ value }) => (looksLikePhone(value()) ? { kind: 'companyPhone', message: 'form.companyIsPhone' } : null));
}

/**
 * El aviso bajo el campo Empresa cuando lleva un teléfono, con el arreglo de un toque: «Pasarlo a
 * Teléfono» si el contacto aún no tiene, o «Quitarlo» si ya es uno de sus números. Se ve sin
 * esperar a salir del campo, porque el caso habitual es abrir un contacto que ya venía así.
 */
@Component({
  selector: 'app-company-phone',
  host: { class: 'block empty:hidden' },
  template: `
    @if (wrong()) {
      <div class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <p class="field-error mt-0 grow basis-56" [id]="companyId() + '-err'">{{ t('form.companyIsPhone') }}</p>
        @switch (fix()) {
          @case ('move') {
            <button type="button" class="btn-secondary btn-sm max-sm:h-11" (click)="move()">{{ t('form.companyToPhone') }}</button>
          }
          @case ('clear') {
            <button type="button" class="btn-secondary btn-sm max-sm:h-11" (click)="clear()">{{ t('form.companyClear') }}</button>
          }
        }
      </div>
    }
  `,
})
export class CompanyPhone {
  /** El campo Empresa del formulario (con `companyNotPhone` en su esquema). */
  readonly company = input.required<FieldTree<string>>();
  /** El teléfono principal del formulario. */
  readonly phone = input.required<FieldTree<string>>();
  /** Los demás números del contacto, si ya existe (para saber si el de la empresa sobra). */
  readonly others = input<readonly string[]>([]);
  /** Id del input de Empresa (el aviso se enlaza a él y recibe el foco tras quitarlo). */
  readonly companyId = input.required<string>();
  /** Id del input de Teléfono, que recibe el foco al pasar el número (vacío: no hay campo). */
  readonly phoneId = input('');

  protected readonly t = t;
  protected readonly wrong = computed(() => this.company()().errors().some((e) => e.kind === 'companyPhone'));
  protected readonly fix = computed(() => companyPhoneFix(this.company()().value(), [this.phone()().value(), ...this.others()]));

  protected move(): void {
    const phone = this.phone()();
    phone.value.set(formatPhone(this.company()().value()));
    phone.markAsDirty();
    this.clear(this.phoneId());
  }

  protected clear(focusId = this.companyId()): void {
    const company = this.company()();
    company.value.set('');
    company.markAsDirty();
    setTimeout(() => document.getElementById(focusId || this.companyId())?.focus());
  }
}
