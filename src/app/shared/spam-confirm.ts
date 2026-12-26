import { Component, ElementRef, afterNextRender, computed, inject, input, output, signal } from '@angular/core';
import { LucideDynamicIcon } from '@lucide/angular';
import { AuthService } from '../core/auth.service';
import { ContactsService } from '../core/contacts.service';
import { firestoreErrorMessage } from '../core/firestore-utils';
import { t } from '../core/i18n/i18n';
import { LeadsService } from '../core/leads.service';
import { Lead } from '../core/models';
import { ToastService } from '../core/toast.service';

/**
 * Confirmación en línea de "Es spam": cierra el negocio como perdido con el motivo spam
 * (cancela sus follow-ups en el mismo lote) y, si es admin, ofrece archivar el contacto.
 * La usan la agenda (Hoy) y la ficha del negocio, para que hagan exactamente lo mismo.
 */
@Component({
  selector: 'app-spam-confirm',
  imports: [LucideDynamicIcon],
  template: `
    <div
      class="space-y-3 rounded-lg bg-sheet-2 p-3"
      role="group"
      [attr.aria-labelledby]="boxId() + '-title'"
      (keydown.escape)="cancelled.emit()"
    >
      <div>
        <p [id]="boxId() + '-title'" class="font-semibold break-words">{{ t('fu.spamTitle', { name: name() }) }}</p>
        <p class="mt-0.5 max-w-prose text-sm text-ink-2">{{ t('fu.spamHint') }}</p>
      </div>
      @if (spamContact()) {
        <label class="flex min-h-8 items-center gap-2 text-sm font-medium">
          <input type="checkbox" class="size-4" [checked]="archiveContact()" (change)="archiveContact.set(!archiveContact())" />
          {{ t('fu.spamArchive') }}
        </label>
      }
      <div class="flex flex-wrap justify-end gap-2">
        <button type="button" class="btn-ghost btn-sm" [disabled]="busy()" (click)="cancelled.emit()">{{ t('common.cancel') }}</button>
        <button type="button" class="btn-secondary btn-sm" data-confirm [disabled]="busy()" (click)="markSpam()">
          <svg lucideIcon="shield-ban" [size]="14" aria-hidden="true"></svg>
          {{ busy() ? t('common.saving') : t('fu.spamConfirm') }}
        </button>
      </div>
    </div>
  `,
  host: { class: 'block', '[id]': 'boxId()' },
})
export class SpamConfirm {
  private readonly auth = inject(AuthService);
  private readonly contacts = inject(ContactsService);
  private readonly leads = inject(LeadsService);
  private readonly toast = inject(ToastService);

  readonly lead = input.required<Lead>();
  /** Nombre que se muestra (el del follow-up en la agenda, el del negocio en la ficha). */
  readonly name = input.required<string>();
  /** Id del recuadro, para el aria-controls del botón que lo abre. */
  readonly boxId = input.required<string>();
  readonly done = output<void>();
  readonly cancelled = output<void>();

  protected readonly t = t;
  protected readonly busy = signal(false);
  protected readonly archiveContact = signal(true);
  /**
   * Solo el admin archiva, y solo un contacto que no tiene nada más con nosotros (ninguna venta
   * ni otro negocio abierto): así nunca se esconde a un cliente real por un formulario raro.
   */
  protected readonly spamContact = computed(() => {
    const lead = this.lead();
    if (!this.auth.isAdmin() || !lead.contactId) return null;
    const contact = this.contacts.byId().get(lead.contactId);
    if (!contact || contact.archived) return null;
    const others = this.leads.leads().filter((l) => l.contactId === contact.id && l.id !== lead.id);
    return others.some((l) => l.stage !== 'lost') ? null : contact;
  });

  constructor() {
    // El foco pasa a la confirmación (y quien la abre lo devuelve a su botón al cancelar).
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    afterNextRender(() => host.nativeElement.querySelector<HTMLElement>('[data-confirm]')?.focus());
  }

  protected async markSpam(): Promise<void> {
    const lead = this.lead();
    const contact = this.archiveContact() ? this.spamContact() : null;
    this.busy.set(true);
    try {
      await this.leads.moveToStage(lead, 'lost', { code: 'spam', detail: '' });
      if (contact) await this.contacts.archive(contact, t('lost.spam'));
      this.toast.show(t(contact ? 'fu.spamArchived' : 'fu.spamDone', { name: this.name() }));
      this.done.emit();
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
