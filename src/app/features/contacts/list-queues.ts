import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { ContactsService } from '../../core/contacts.service';
import { t } from '../../core/i18n/i18n';
import { Contact } from '../../core/models';

/**
 * Las dos colas del listado que ve el usuario: un vendedor, los suyos; el admin, todos.
 * "Por completar" por nombre; "Por llamar" primero los que nunca se llamaron y luego los
 * de la llamada sin respuesta más antigua.
 */
export function listQueues() {
  const auth = inject(AuthService);
  const contacts = inject(ContactsService);
  const mine = computed(() => {
    const uid = auth.uid();
    const admin = auth.isAdmin();
    return contacts.contacts().filter((c) => !c.archived && (admin || c.assigneeId === uid));
  });
  const byName = (a: Contact, b: Contact) => (a.company || a.name).localeCompare(b.company || b.name);
  return {
    toComplete: computed(() => mine().filter((c) => c.toComplete).sort(byName)),
    toCall: computed(() =>
      mine()
        .filter((c) => c.toCall)
        .sort((a, b) => (a.lastCallAt?.getTime() ?? 0) - (b.lastCallAt?.getTime() ?? 0) || byName(a, b)),
    ),
  };
}

/** Pestañas Por completar / Por llamar, con cuántos quedan en cada una. */
@Component({
  selector: 'app-list-tabs',
  imports: [RouterLink, RouterLinkActive],
  template: `
    <nav class="segmented" [attr.aria-label]="t('list.views')">
      @for (tab of tabs(); track tab.path) {
        <a [routerLink]="tab.path" routerLinkActive="" #rla="routerLinkActive" [attr.aria-current]="rla.isActive ? 'page' : null" class="segment">
          {{ tab.label }} <span class="ml-1.5 font-medium tabular opacity-70">{{ tab.n }}</span>
        </a>
      }
    </nav>
  `,
})
export class ListTabs {
  protected readonly t = t;
  private readonly queues = listQueues();
  protected readonly tabs = computed(() => [
    { path: '/contacts/complete', label: t('contacts.toComplete'), n: this.queues.toComplete().length },
    { path: '/contacts/call', label: t('contacts.toCall'), n: this.queues.toCall().length },
  ]);
}
