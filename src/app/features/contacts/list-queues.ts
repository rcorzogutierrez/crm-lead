import { Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { LucideDynamicIcon } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { queueMatch } from '../../core/contact-import';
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
        <a [routerLink]="tab.path" routerLinkActive="" ariaCurrentWhenActive="page" class="segment">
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

/**
 * La cola a la izquierda, con un buscador para saltar a uno concreto (negocio, persona,
 * dirección, email o teléfono). En escritorio la lista se ve siempre; en el móvil, solo al buscar.
 * Buscar no cambia la cola: filtra lo que se ve, y la posición «3 de 91» sigue contando todos.
 */
@Component({
  selector: 'app-queue-nav',
  imports: [LucideDynamicIcon],
  host: { class: 'sheet block overflow-hidden' },
  template: `
    <nav [attr.aria-label]="label()">
      <div class="relative border-b border-rule p-2">
        <svg lucideIcon="search" [size]="16" class="pointer-events-none absolute top-1/2 left-5 -translate-y-1/2 text-ink-3"></svg>
        <input
          type="search"
          class="input pr-9 pl-9 [&::-webkit-search-cancel-button]:hidden"
          autocomplete="off"
          [placeholder]="t('queue.search')"
          [attr.aria-label]="t('queue.search')"
          aria-controls="queue-list"
          [value]="query()"
          (input)="query.set($any($event.target).value)"
          (keydown.enter)="$event.preventDefault(); pickFirst()"
          (keydown.escape)="query.set('')"
        />
        @if (query()) {
          <button
            type="button"
            class="btn-icon btn-ghost absolute top-1/2 right-3 size-8 -translate-y-1/2 text-ink-3"
            [attr.aria-label]="t('queue.clear')"
            (click)="query.set('')"
          >
            <svg lucideIcon="x" [size]="16"></svg>
          </button>
        }
      </div>
      <p class="sr-only" aria-live="polite">{{ query().trim() ? status() : '' }}</p>
      <ul id="queue-list" class="max-h-[70vh] divide-y divide-rule overflow-y-auto max-lg:max-h-72" [class.max-lg:hidden]="!query().trim()">
        @for (q of shown(); track q.id) {
          <li>
            <button
              type="button"
              class="block w-full px-4 py-2.5 text-left transition-colors hover:bg-pen-soft/50 aria-[current=true]:bg-pen-soft"
              [attr.aria-current]="q.id === currentId()"
              (click)="choose(q)"
            >
              <span class="block truncate text-sm font-semibold">{{ q.company || q.name }}</span>
              <span class="block truncate text-xs text-ink-3">{{ sub()(q) }}</span>
            </button>
          </li>
        } @empty {
          <li class="px-4 py-3 text-sm text-ink-2">{{ t('queue.noMatch', { q: query().trim() }) }}</li>
        }
      </ul>
    </nav>
  `,
})
export class QueueNav {
  protected readonly t = t;
  readonly items = input.required<Contact[]>();
  readonly currentId = input<string | null>(null);
  readonly label = input.required<string>();
  /** La segunda línea de cada fila (lo que falta, la persona, los intentos…). */
  readonly sub = input.required<(c: Contact) => string>();
  readonly pick = output<Contact>();

  protected readonly query = signal('');
  protected readonly shown = computed(() => this.items().filter((c) => queueMatch(c, this.query())));
  protected readonly status = computed(() => {
    const n = this.shown().length;
    return n === 0 ? t('queue.noMatch', { q: this.query().trim() }) : n === 1 ? t('queue.found1') : t('queue.foundN', { n });
  });

  /** Enter en el buscador abre el primero que coincide. */
  protected pickFirst(): void {
    const first = this.shown()[0];
    if (this.query().trim() && first) this.choose(first);
  }

  protected choose(c: Contact): void {
    this.pick.emit(c);
    // En el móvil la lista tapa el formulario: al elegir se cierra.
    if (!matchMedia('(min-width: 64rem)').matches) this.query.set('');
  }
}
