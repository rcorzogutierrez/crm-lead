import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { FormField, email, form, maxLength, required, submit } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { LucideDynamicIcon } from '@lucide/angular';
import { MAX_ROLE } from '../core/contact-people';
import { ContactsService } from '../core/contacts.service';
import { firestoreErrorMessage } from '../core/firestore-utils';
import { t } from '../core/i18n/i18n';
import { Contact, ContactDraft } from '../core/models';
import { formatPhone } from '../core/phone';
import { ToastService } from '../core/toast.service';
import { UnsavedChanges } from '../core/unsaved-changes';
import { ContactPeople } from './contact-people';
import { ContactPhones } from './contact-phones';
import { CompanyPhone, companyNotPhone } from './company-phone';
import { mailHref, mapHref } from './contact-links';

/** Campo que abre el formulario con el foco puesto (p. ej. «+ Añadir email»). */
type Focus = 'name' | 'email' | 'address';

/**
 * El cliente de un negocio, en la ficha del negocio: quién es, sus teléfonos, email y dirección, y
 * todo se edita aquí mismo (como la tarjeta de la persona en la ficha del trato de los CRM). Guardar
 * pasa por `ContactsService.update`, que copia nombre, empresa, email y teléfono a sus negocios.
 */
@Component({
  selector: 'app-deal-client',
  imports: [FormField, RouterLink, ContactPhones, CompanyPhone, ContactPeople, LucideDynamicIcon],
  template: `
    <div class="flex items-baseline justify-between gap-2">
      <h2 id="client-title" class="section-title">{{ t('client.title') }}</h2>
      @if (!editing()) {
        <button type="button" id="client-edit" class="btn-ghost btn-sm -my-1 text-pen" [attr.aria-label]="t('client.editOf', { name: contact().name })" (click)="start('name')">
          {{ t('common.edit') }}
        </button>
      }
    </div>
    <div class="sheet mt-2 p-4 text-sm">
      @if (editing()) {
        <form class="space-y-3" novalidate (submit)="save($event)">
          <div>
            <label class="field-label" for="cl-name">{{ t('field.name') }}</label>
            <input id="cl-name" class="input" [formField]="f.name" />
            @if (f.name().touched() && f.name().invalid()) {
              <p class="field-error">{{ t($any(f.name().errors()[0].message)) }}</p>
            }
          </div>
          <div>
            <label class="field-label" for="cl-role">{{ t('field.role') }} <span class="font-normal text-ink-3">{{ t('phones.optional') }}</span></label>
            <input id="cl-role" class="input" autocomplete="off" [formField]="f.role" />
          </div>
          <div>
            <label class="field-label" for="cl-company">{{ t('field.company') }}</label>
            <input id="cl-company" class="input" [attr.aria-invalid]="f.company().invalid() || null" [attr.aria-describedby]="f.company().invalid() ? 'cl-company-err' : null" [formField]="f.company" />
            <app-company-phone companyId="cl-company" [company]="f.company" [phone]="f.phone" [others]="otherPhones()" />
          </div>
          <div>
            <label class="field-label" for="cl-email">{{ t('field.email') }}</label>
            <input id="cl-email" class="input" type="email" autocomplete="off" [formField]="f.email" />
            @if (f.email().touched() && f.email().invalid()) {
              <p class="field-error">{{ t($any(f.email().errors()[0].message)) }}</p>
            }
          </div>
          <div>
            <label class="field-label" for="cl-address">{{ t('field.address') }}</label>
            <input id="cl-address" class="input" autocomplete="off" [formField]="f.address" />
          </div>
          <p class="text-xs text-ink-3">{{ t('client.savesEverywhere') }}</p>
          <div class="flex justify-end gap-2 border-t border-rule pt-3">
            <button type="button" class="btn-ghost btn-sm" (click)="cancel()">{{ t('common.cancel') }}</button>
            <button type="submit" class="btn-primary btn-sm" [disabled]="f().submitting()">{{ t('common.save') }}</button>
          </div>
        </form>
      } @else {
        <p class="text-base leading-tight break-words">
          <span class="font-semibold">{{ contact().name }}</span>
          @if (contact().role) {
            <span class="text-sm text-ink-2"> · {{ contact().role }}</span>
          }
        </p>
        @if (contact().company && contact().company !== contact().name) {
          <p class="mt-0.5 break-words text-ink-2">{{ contact().company }}</p>
        }
        <app-contact-phones class="mt-3" [contact]="contact()" idPrefix="lp" />
        <p class="mt-2 flex items-start gap-1.5">
          <svg lucideIcon="mail" [size]="16" class="mt-0.5 shrink-0 text-ink-3" aria-hidden="true"></svg>
          @if (contact().email) {
            <a class="min-w-0 break-all hover:text-pen hover:underline" [href]="mail()">{{ contact().email }}</a>
          } @else {
            <button type="button" class="-my-1.5 inline-flex min-h-8 items-center gap-1 font-semibold text-pen hover:underline" (click)="start('email')">
              <svg lucideIcon="plus" [size]="14" aria-hidden="true"></svg>{{ t('client.addEmail') }}
            </button>
          }
        </p>
        <p class="mt-1.5 flex items-start gap-1.5">
          <svg lucideIcon="map-pin" [size]="16" class="mt-0.5 shrink-0 text-ink-3" aria-hidden="true"></svg>
          @if (contact().address) {
            <span class="min-w-0 break-words">
              {{ contact().address }}
              <a class="ml-1 font-semibold whitespace-nowrap text-pen hover:underline" [href]="map()" target="_blank" rel="noopener" [attr.aria-label]="t('address.mapOf', { name: contact().company || contact().name })">{{ t('complete.map') }}</a>
            </span>
          } @else {
            <button type="button" class="-my-1.5 inline-flex min-h-8 items-center gap-1 font-semibold text-pen hover:underline" (click)="start('address')">
              <svg lucideIcon="plus" [size]="14" aria-hidden="true"></svg>{{ t('client.addAddress') }}
            </button>
          }
        </p>
        <app-contact-people class="mt-3 border-t border-rule pt-2.5" [contact]="contact()" idPrefix="lpp" />
        <p class="mt-3 border-t border-rule pt-2.5">
          <a [routerLink]="['/contacts', contact().id]" class="inline-flex min-h-8 items-center gap-1 text-label font-semibold text-pen hover:underline">
            {{ t('client.open') }} <svg lucideIcon="arrow-right" [size]="14" aria-hidden="true"></svg>
          </a>
        </p>
      }
    </div>
  `,
  host: { class: 'block', role: 'region', 'aria-labelledby': 'client-title' },
})
export class DealClient {
  private readonly contacts = inject(ContactsService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly contact = input.required<Contact>();
  /** Los números del contacto aparte del principal (los demás y los de sus personas). */
  protected readonly otherPhones = computed(() => [...this.contact().otherPhones, ...this.contact().peoplePhones]);

  protected readonly t = t;
  protected readonly editing = signal(false);
  protected readonly mail = computed(() => mailHref(this.contact().email));
  protected readonly map = computed(() => mapHref(this.contact().address, this.contact().company || this.contact().name));

  protected readonly model = signal<ContactDraft & { role: string }>({ name: '', role: '', company: '', email: '', phone: '', address: '', assigneeId: '', notes: '' });
  protected readonly f = form(this.model, (p) => {
    required(p.name, { message: 'form.nameEmpty' });
    maxLength(p.role, MAX_ROLE);
    companyNotPhone(p.company);
    email(p.email, { message: 'form.emailInvalid' });
  });

  constructor() {
    inject(UnsavedChanges).watch(() => this.editing() && this.f().dirty());
  }

  protected start(focus: Focus): void {
    const c = this.contact();
    this.model.set({ name: c.name, role: c.role, company: c.company, email: c.email, phone: formatPhone(c.phone), address: c.address, assigneeId: c.assigneeId, notes: c.notes });
    this.f().reset();
    this.editing.set(true);
    this.focus(`#cl-${focus}`);
  }

  protected cancel(): void {
    this.editing.set(false);
    this.focus('#client-edit');
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const c = this.contact();
    await submit(this.f, async () => {
      try {
        // Teléfono, responsable y notas del contacto no se tocan aquí: van tal como estaban.
        await this.contacts.update(c, { ...this.model(), phone: c.phone || this.model().phone, assigneeId: c.assigneeId, notes: c.notes });
        this.editing.set(false);
        this.toast.show(t('detail.saved'));
        this.focus('#client-edit');
      } catch (err) {
        this.toast.error(firestoreErrorMessage(err));
      }
      return undefined;
    });
  }

  private focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}
