import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideArrowLeft, LucideMapPin, LucideMessageCircle, LucidePhone } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { ContactsService } from '../../core/contacts.service';
import { agoLabel } from '../../core/dates';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { Contact } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { UiService } from '../../core/ui.service';
import { EmptyState } from '../../shared/empty-state';
import { telHref, whatsappHref } from '../../shared/contact-links';
import { ListTabs, QueueNav, listQueues } from './list-queues';
import { ContactPhones } from '../../shared/contact-phones';

/**
 * Llamar a los contactos del listado que ya tienen teléfono, sin negocio todavía. Si aún no se
 * sabe con quién hablar, se apunta aquí la persona con quien se habló.
 * Tras la llamada: le interesa (se abre el negocio con la captura de siempre), no contesta
 * (otro intento más tarde) o no me sirve (sale de la cola). Cada resultado queda en `prospecting` para Reportes.
 */
@Component({
  selector: 'app-contacts-call',
  imports: [ContactPhones, RouterLink, EmptyState, ListTabs, QueueNav, LucideArrowLeft, LucideMapPin, LucideMessageCircle, LucidePhone],
  templateUrl: './contacts-call.html',
})
export class ContactsCall {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly auth = inject(AuthService);
  protected readonly contacts = inject(ContactsService);
  protected readonly members = inject(MembersService);
  protected readonly ui = inject(UiService);
  protected readonly t = t;
  /** Segunda línea en la cola: la persona y las llamadas sin respuesta. */
  protected readonly queueSub = (q: Contact) =>
    (q.company ? q.name : t('call.noPerson')) + (q.callAttempts ? ` · ${t('call.noAnswer')} ×${q.callAttempts}` : '');

  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly queue = listQueues().toCall;

  /** El de `?id=` si sigue en la cola; si no, el primero. */
  protected readonly current = computed<Contact | null>(() => {
    const q = this.queue();
    const id = this.params().get('id');
    return q.find((c) => c.id === id) ?? q[0] ?? null;
  });
  protected readonly position = computed(() => {
    const c = this.current();
    return c ? this.queue().indexOf(c) + 1 : 0;
  });
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** Con quién se habló, si el contacto entró sin persona. */
  protected readonly person = signal('');

  protected readonly tel = computed(() => telHref(this.current()?.phone ?? ''));
  protected readonly wa = computed(() => whatsappHref(this.current()?.phone ?? ''));

  constructor() {
    const currentId = computed(() => this.current()?.id ?? null);
    effect(() => {
      currentId();
      untracked(() => {
        this.error.set('');
        this.person.set('');
      });
    });
  }

  protected countLabel(): string {
    const n = this.queue().length;
    const mine = !this.auth.isAdmin();
    const base = n === 1 ? t(mine ? 'call.countMine1' : 'call.count1') : t(mine ? 'call.countMineN' : 'call.countN', { n });
    // Con alguno ya intentado, separa los que aún no se llamaron de los que toca reintentar.
    const retry = this.queue().filter((c) => c.callAttempts > 0).length;
    return retry ? `${base}: ${t('call.split', { fresh: n - retry, retry })}` : base;
  }

  protected attempts(c: Contact): string {
    if (!c.callAttempts) return '';
    const ago = agoLabel(c.lastCallAt, new Date());
    return c.callAttempts === 1 ? t('call.attempts1', { ago }) : t('call.attemptsN', { n: c.callAttempts, ago });
  }

  protected go(c: Contact | null): void {
    void this.router.navigate([], { queryParams: { id: c?.id ?? null }, replaceUrl: true });
  }

  /** Le interesa: la captura de siempre, con el contacto ya puesto. Al guardar sale de la cola. */
  protected async interested(c: Contact): Promise<void> {
    if (this.busy()) return;
    if (this.person().trim() && !c.company) {
      this.busy.set(true);
      this.error.set('');
      try {
        await this.contacts.setPerson(c, this.person());
      } catch (err) {
        this.error.set(firestoreErrorMessage(err));
        return;
      } finally {
        this.busy.set(false);
      }
    }
    this.ui.openCapture(c.id);
  }

  protected async noAnswer(c: Contact): Promise<void> {
    const person = !c.company ? this.person().trim() : '';
    await this.run(async () => {
      if (person) await this.contacts.setPerson(c, person);
      await this.contacts.noAnswer(c);
    }, t('call.noAnswerMsg', { name: c.company || c.name }));
  }

  protected async discard(c: Contact): Promise<void> {
    const name = c.company || c.name;
    const msg = this.auth.isAdmin() ? t('call.discardedMsg', { name }) : t('call.removedMsg', { name });
    await this.run(() => this.contacts.discard(c), msg);
  }

  private async run(action: () => Promise<void>, ok: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
      this.toast.show(ok);
      // El siguiente lo elige la cola: el de ahora sale de ella o se va al final.
      this.go(null);
    } catch (err) {
      this.error.set(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
