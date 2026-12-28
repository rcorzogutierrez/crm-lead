import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { LucideDynamicIcon } from '@lucide/angular';
import { MAX_PEOPLE, Person, PersonError, addPerson, editPerson, makePrimaryPerson, removePerson } from '../core/contact-people';
import { ContactsService } from '../core/contacts.service';
import { firestoreErrorMessage } from '../core/firestore-utils';
import { t } from '../core/i18n/i18n';
import type { I18nKey } from '../core/i18n/es';
import { Contact } from '../core/models';
import { formatPhone, telHref, whatsappHref } from '../core/phone';
import { ToastService } from '../core/toast.service';
import { PhoneInput } from './phone-input';

/** Cargos que se ofrecen; se puede escribir cualquier otro. */
export const ROLE_SUGGESTIONS: I18nKey[] = ['people.role.owner', 'people.role.manager', 'people.role.buyer', 'people.role.front'];

const newId = () => crypto.randomUUID().slice(0, 8);

/**
 * Las demás personas del negocio (además de la principal, que es el propio contacto), cada una
 * con su cargo, teléfono y email, como las personas de una organización en los CRM. Se añaden y
 * se editan aquí mismo (ficha del contacto, ficha del negocio), para apuntar a quien te pasan
 * durante una llamada. «Hacer principal» la pone como la persona del contacto.
 */
@Component({
  selector: 'app-contact-people',
  imports: [NgTemplateOutlet, PhoneInput, LucideDynamicIcon],
  templateUrl: './contact-people.html',
  host: { class: 'block' },
})
export class ContactPeople {
  private readonly contacts = inject(ContactsService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly contact = input.required<Contact>();
  /** Prefijo de los id (dos listas en la misma página no chocan). */
  readonly idPrefix = input('pp');
  /** Sin título propio cuando la página ya lo pone (la lista de datos de la ficha del contacto). */
  readonly showTitle = input(true);

  protected readonly t = t;
  protected readonly roles = ROLE_SUGGESTIONS;
  protected readonly format = formatPhone;
  protected readonly tel = telHref;
  protected readonly wa = whatsappHref;

  protected readonly people = computed(() => this.contact().people);
  protected readonly full = computed(() => this.people().length >= MAX_PEOPLE);
  /** Dónde trabajan: el negocio, o el nombre del contacto si se cargó sin persona. */
  protected readonly business = computed(() => this.contact().company || this.contact().name);

  /** Qué está abierto: `add` o el id de la persona que se edita. */
  protected readonly open = signal<'add' | string | null>(null);
  protected readonly name = signal('');
  protected readonly role = signal('');
  protected readonly phone = signal('');
  protected readonly email = signal('');
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');

  protected startAdd(): void {
    this.fill({ name: '', role: '', phone: '', email: '' });
    this.open.set('add');
  }

  protected startEdit(p: Person): void {
    this.fill({ name: p.name, role: p.role, phone: formatPhone(p.phone), email: p.email });
    this.open.set(p.id);
  }

  private fill(d: { name: string; role: string; phone: string; email: string }): void {
    this.name.set(d.name);
    this.role.set(d.role);
    this.phone.set(d.phone);
    this.email.set(d.email);
    this.error.set('');
    afterNextRender(() => this.nameInput()?.nativeElement.focus(), { injector: this.injector });
  }

  protected cancel(): void {
    const was = this.open();
    this.open.set(null);
    this.error.set('');
    this.focusAfter(was === 'add' ? 'add' : was);
  }

  protected pickRole(key: I18nKey): void {
    const text = t(key);
    this.role.set(this.role() === text ? '' : text);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const was = this.open();
    if (was === null) return;
    const draft = { name: this.name(), role: this.role(), phone: this.phone(), email: this.email() };
    const c = this.contact();
    const id = was === 'add' ? newId() : was;
    const next = was === 'add' ? addPerson(c, draft, id) : editPerson(c, was, draft);
    if (typeof next === 'string') {
      this.error.set(this.errorText(next));
      afterNextRender(() => this.nameInput()?.nativeElement.focus(), { injector: this.injector });
      return;
    }
    if (await this.save(() => this.contacts.savePeople(c, next), t(was === 'add' ? 'people.added' : 'people.saved', { name: draft.name.trim() }))) {
      this.focusAfter(was === 'add' ? 'add' : was);
    }
  }

  protected async primary(p: Person): Promise<void> {
    const next = makePrimaryPerson(this.contact(), p.id, newId());
    if (!next) return;
    if (await this.save(() => this.contacts.savePeople(this.contact(), next), t('people.primarySet', { name: p.name }))) this.focusAfter('add');
  }

  protected async remove(p: Person): Promise<void> {
    if (await this.save(() => this.contacts.savePeople(this.contact(), removePerson(this.contact(), p.id)), t('people.removed', { name: p.name }))) {
      this.focusAfter('add');
    }
  }

  private async save(write: () => Promise<void>, ok: string): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set('');
    try {
      await write();
      this.open.set(null);
      this.toast.show(ok);
      return true;
    } catch (err) {
      this.error.set(firestoreErrorMessage(err));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  private errorText(e: PersonError): string {
    if (e === 'duplicate') return t('people.errDuplicate');
    if (e === 'full') return t('people.errFull', { n: MAX_PEOPLE });
    return t('people.errName');
  }

  /** Al cerrar, el foco vuelve a "Editar" de esa persona o a "Añadir persona". */
  private focusAfter(target: 'add' | string | null): void {
    if (target === null) return;
    const id = target === 'add' ? `${this.idPrefix()}-add` : `${this.idPrefix()}-edit-${target}`;
    afterNextRender(
      () => (this.host.nativeElement.querySelector<HTMLElement>(`#${id}`) ?? this.host.nativeElement.querySelector<HTMLElement>(`#${this.idPrefix()}-add`))?.focus(),
      { injector: this.injector },
    );
  }
}
