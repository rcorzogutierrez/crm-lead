import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { LucideMessageCircle, LucidePencil, LucidePhone, LucidePlus } from '@lucide/angular';
import { MAX_PHONES, PhoneError, PhoneSet, addPhone, editPhone, makePrimary, phoneEntries, removePhone } from '../core/contact-phones';
import { ContactsService } from '../core/contacts.service';
import { firestoreErrorMessage } from '../core/firestore-utils';
import { t } from '../core/i18n/i18n';
import type { I18nKey } from '../core/i18n/es';
import { Contact } from '../core/models';
import { formatPhone, telHref, whatsappHref } from '../core/phone';
import { ToastService } from '../core/toast.service';
import { PhoneInput } from './phone-input';

/** Etiquetas que se ofrecen al añadir un número; se puede escribir cualquier otra. */
const SUGGESTIONS: I18nKey[] = ['phones.tag.mobile', 'phones.tag.office', 'phones.tag.owner', 'phones.tag.manager', 'phones.tag.home'];

/**
 * Los teléfonos de un contacto: el principal (el de Llamar y WhatsApp) y los demás, cada uno con
 * su etiqueta. Se añaden y se editan aquí mismo, sin salir de la pantalla (ficha del contacto,
 * ficha del negocio, Por llamar), para apuntar el número que dan durante una llamada.
 */
@Component({
  selector: 'app-contact-phones',
  imports: [NgTemplateOutlet, PhoneInput, LucidePhone, LucideMessageCircle, LucidePencil, LucidePlus],
  templateUrl: './contact-phones.html',
  host: { class: 'block' },
})
export class ContactPhones {
  private readonly contacts = inject(ContactsService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly contact = input.required<Contact>();
  /** Prefijo de los id (dos listas en la misma página no chocan). */
  readonly idPrefix = input('ph');

  protected readonly t = t;
  protected readonly suggestions = SUGGESTIONS;
  protected readonly format = formatPhone;
  protected readonly tel = telHref;
  protected readonly wa = whatsappHref;

  protected readonly entries = computed(() => phoneEntries(this.contact()));
  protected readonly full = computed(() => this.entries().length >= MAX_PHONES);

  /** Qué está abierto: `add` o el índice del número que se edita. */
  protected readonly open = signal<'add' | number | null>(null);
  protected readonly number = signal('');
  protected readonly label = signal('');
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  private readonly numberInput = viewChild<ElementRef<HTMLInputElement>>('numberInput');

  /** Un contacto de "Por llamar" necesita al menos un número: el último no se quita. */
  protected canRemove(): boolean {
    return !(this.contact().toCall && this.entries().length === 1);
  }

  protected startAdd(): void {
    this.number.set('');
    this.label.set('');
    this.error.set('');
    this.open.set('add');
    this.focusNumber();
  }

  protected startEdit(index: number): void {
    const e = this.entries()[index];
    if (!e) return;
    this.number.set(formatPhone(e.number));
    this.label.set(e.label);
    this.error.set('');
    this.open.set(index);
    this.focusNumber();
  }

  protected cancel(): void {
    const was = this.open();
    this.open.set(null);
    this.error.set('');
    this.focusAfter(was === 'add' ? 'add' : was);
  }

  protected pickLabel(key: I18nKey): void {
    const text = t(key);
    this.label.set(this.label() === text ? '' : text);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const was = this.open();
    if (was === null) return;
    const c = this.contact();
    const next = was === 'add' ? addPhone(c, this.number(), this.label()) : editPhone(c, was, this.number(), this.label());
    if (typeof next === 'string') {
      this.error.set(this.errorText(next));
      this.focusNumber();
      return;
    }
    await this.save(next, t(was === 'add' ? 'phones.added' : 'phones.saved'), was === 'add' ? 'add' : was);
  }

  protected async primary(index: number): Promise<void> {
    const e = this.entries()[index];
    if (!e) return;
    await this.save(makePrimary(this.contact(), index), t('phones.primarySet', { number: formatPhone(e.number) }), 0);
  }

  protected async remove(index: number): Promise<void> {
    const e = this.entries()[index];
    if (!e || !this.canRemove()) return;
    await this.save(removePhone(this.contact(), index), t('phones.removed', { number: formatPhone(e.number) }), 'add');
  }

  private async save(next: PhoneSet, ok: string, focus: 'add' | number): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.contacts.savePhones(this.contact(), next);
      this.open.set(null);
      this.toast.show(ok);
      this.focusAfter(focus);
    } catch (err) {
      this.error.set(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private errorText(e: PhoneError): string {
    if (e === 'duplicate') return t('phones.errDuplicate');
    if (e === 'full') return t('phones.errFull', { n: MAX_PHONES });
    return t('phones.errEmpty');
  }

  private focusNumber(): void {
    afterNextRender(() => this.numberInput()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Al cerrar, el foco vuelve a "Editar" de ese número o a "Añadir teléfono". */
  private focusAfter(target: 'add' | number | null): void {
    if (target === null) return;
    const id = target === 'add' ? `${this.idPrefix()}-add` : `${this.idPrefix()}-edit-${target}`;
    afterNextRender(
      () => (this.host.nativeElement.querySelector<HTMLElement>(`#${id}`) ?? this.host.nativeElement.querySelector<HTMLElement>(`#${this.idPrefix()}-add`))?.focus(),
      { injector: this.injector },
    );
  }
}
