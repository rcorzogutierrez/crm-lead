import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideCheck, LucideCopy, LucideMapPin, LucideTrash2 } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { contactMissing, missingKey, readyToCall } from '../../core/contact-import';
import { ContactsService } from '../../core/contacts.service';
import { LeadsService } from '../../core/leads.service';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { t } from '../../core/i18n/i18n';
import { ListTabs, QueueNav, listQueues } from './list-queues';
import { MembersService } from '../../core/members.service';
import { Contact } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { EmptyState } from '../../shared/empty-state';
import { PhoneInput } from '../../shared/phone-input';
import { formatPhone } from '../../core/phone';
import { isEmail } from '../../core/text';

/**
 * Completar los contactos cargados de un listado, uno tras otro: se copia el nombre o la
 * dirección para buscarlos en otro sistema y se apunta el teléfono (y la persona de contacto, si se sabe).
 * Con los dos pasa a "Por llamar" y se sigue con el siguiente.
 */
@Component({
  selector: 'app-contacts-complete',
  imports: [PhoneInput, RouterLink, EmptyState, ListTabs, QueueNav, LucideArrowLeft, LucideCheck, LucideCopy, LucideMapPin, LucideTrash2],
  templateUrl: './contacts-complete.html',
})
export class ContactsComplete {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly toast = inject(ToastService);
  protected readonly auth = inject(AuthService);
  protected readonly contacts = inject(ContactsService);
  protected readonly members = inject(MembersService);
  private readonly leads = inject(LeadsService);

  protected readonly t = t;
  protected readonly missingKey = missingKey;
  protected readonly contactMissing = contactMissing;
  /** Segunda línea en la cola: lo que le falta. */
  protected readonly queueSub = (q: Contact) => t(missingKey(contactMissing(q)) ?? 'complete.ready');

  private readonly personInput = viewChild<ElementRef<HTMLInputElement>>('personInput');
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });

  /** La cola: los por completar visibles para mí (un vendedor, los suyos; el admin, todos). */
  protected readonly queue = listQueues().toComplete;

  /** El que se está completando: el de `?id=` si sigue en la cola, si no el primero. */
  protected readonly current = computed<Contact | null>(() => {
    const q = this.queue();
    const id = this.params().get('id');
    return q.find((c) => c.id === id) ?? q[0] ?? null;
  });
  protected readonly position = computed(() => {
    const c = this.current();
    return c ? this.queue().indexOf(c) + 1 : 0;
  });
  /** `?id=` de un contacto que ya no está por completar (p. ej. desde su ficha, ya hecho). */
  protected readonly notInQueue = computed(() => {
    const id = this.params().get('id');
    return !!id && !this.contacts.loading() && !this.queue().some((c) => c.id === id);
  });

  protected readonly person = signal('');
  protected readonly phone = signal('');
  protected readonly email = signal('');
  protected readonly emailTouched = signal(false);
  /** Un email escrito que no lo parece no se guarda: se avisa al salir del campo o al guardar. */
  private readonly emailBad = computed(() => !!this.email().trim() && !isEmail(this.email()));
  protected readonly showEmailError = computed(() => this.emailTouched() && this.emailBad());
  protected readonly saving = signal(false);
  protected readonly error = signal('');

  /** Confirmación en línea de eliminar el contacto (solo admin: un listado trae contactos que no sirven). */
  protected readonly confirmDelete = signal(false);
  protected readonly deleting = signal(false);
  /** Negocios que se irían con él (uno por completar no suele tener ninguno). */
  protected readonly dealCount = computed(() => {
    const id = this.current()?.id;
    return id ? this.leads.leads().filter((l) => l.contactId === id).length : 0;
  });

  protected readonly business = computed(() => {
    const c = this.current();
    return c ? c.company || c.name : '';
  });
  protected readonly ready = computed(() => readyToCall({ phone: this.phone() }));
  protected readonly mapHref = computed(() => {
    const c = this.current();
    if (!c?.address) return '';
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${this.business()} ${c.address}`)}`;
  });

  constructor() {
    // Al cambiar de contacto, el formulario toma lo que ya se sabía de él.
    // Va por id: otro cambio en la lista de contactos no borra lo que se está escribiendo.
    const currentId = computed(() => this.current()?.id ?? null);
    effect(() => {
      currentId();
      untracked(() => {
        const c = this.current();
        this.person.set(c && c.company ? c.name : '');
        this.phone.set(formatPhone(c?.phone ?? ''));
        this.email.set(c?.email ?? '');
        this.emailTouched.set(false);
        this.error.set('');
        this.confirmDelete.set(false);
      });
    });
  }

  protected countLabel(): string {
    const n = this.queue().length;
    const mine = !this.auth.isAdmin();
    if (n === 1) return t(mine ? 'complete.countMine1' : 'complete.count1');
    return t(mine ? 'complete.countMineN' : 'complete.countN', { n });
  }

  protected go(c: Contact | null): void {
    void this.router.navigate([], { queryParams: { id: c?.id ?? null }, replaceUrl: true });
    this.focusPerson();
  }

  /** El siguiente de la cola (vuelve al principio al llegar al final). */
  private nextAfter(c: Contact): Contact | null {
    const q = this.queue().filter((x) => x.id !== c.id);
    if (!q.length) return null;
    const i = this.queue().indexOf(c);
    return this.queue()[i + 1] ?? q[0];
  }

  protected skip(): void {
    const c = this.current();
    if (c) this.go(this.nextAfter(c));
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const c = this.current();
    if (!c || this.saving()) return;
    if (this.emailBad()) {
      this.emailTouched.set(true);
      document.getElementById('cp-email')?.focus();
      return;
    }
    const next = this.nextAfter(c);
    // El nombre se toma antes de guardar: al guardar, el contacto sale de la cola en el acto
    // y `business()` ya apuntaría al primero de la cola, no a este.
    const name = this.person().trim() || this.business();
    this.saving.set(true);
    this.error.set('');
    try {
      const ready = await this.contacts.complete(c, { person: this.person(), phone: this.phone(), email: this.email() });
      this.toast.show(ready ? t('complete.readyMsg', { name }) : t('complete.savedMsg', { name }));
      this.go(next);
    } catch (err) {
      this.error.set(firestoreErrorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected openDelete(): void {
    this.confirmDelete.set(true);
    this.focusLater('cp-delete-title');
  }
  protected closeDelete(): void {
    this.confirmDelete.set(false);
    this.focusLater('cp-delete');
  }

  /** Lo elimina (queda en el registro de borrados) y sigue con el siguiente de la cola. */
  protected async remove(): Promise<void> {
    const c = this.current();
    if (!c || this.deleting() || !this.auth.isAdmin()) return;
    const name = this.business();
    const next = this.nextAfter(c);
    this.deleting.set(true);
    try {
      await this.contacts.remove(c);
      this.toast.show(t('contact.deleted', { name }));
      this.go(next);
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.deleting.set(false);
    }
  }

  protected async copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.toast.show(t('complete.copied'));
    } catch {
      // Sin permiso para el portapapeles: no pasa nada, el texto está a la vista.
    }
  }

  private focusLater(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }

  private focusPerson(): void {
    afterNextRender(() => this.personInput()?.nativeElement.focus(), { injector: this.injector });
  }
}
