import { Component, ElementRef, Injector, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { I18nKey, t } from '../core/i18n/i18n';
import { RouterLink } from '@angular/router';
import {
  LucideCalendarClock,
  LucideCheck,
  LucideInfo,
  LucideMessageCircle,
  LucidePhone,
  LucideShieldBan,
  LucideX,
} from '@lucide/angular';
import { AuthService } from '../core/auth.service';
import { Clock } from '../core/clock.service';
import { ContactsService } from '../core/contacts.service';
import { dueLabel, dueState, inMinutes, presetDate, timeLabel, toLocalInput } from '../core/dates';
import { firestoreErrorMessage } from '../core/firestore-utils';
import { FollowUpsService } from '../core/followups.service';
import { LeadsService } from '../core/leads.service';
import { MembersService } from '../core/members.service';
import { ContactChannel, FollowUp, channelLabel, isClosed } from '../core/models';
import { ToastService } from '../core/toast.service';
import { UiService } from '../core/ui.service';
import { Avatar } from './avatar';
import { ChannelIcon } from './channel-icon';
import { ChannelPicker } from './channel-picker';
import { telHref, whatsappHref } from './contact-links';
import { WhenPicker } from './when-picker';
import { UnsavedChanges } from '../core/unsaved-changes';
import { PhonePipe } from './phone-pipe';

type Mode = 'idle' | 'complete' | 'snooze' | 'details' | 'spam';
/** Atajos de "Posponer": en minutos u horas desde ahora, o a un día (a las 9). */
type SnoozePreset = 'in15m' | 'in1h' | 'in2h' | 'tomorrow' | 'in3' | 'nextWeek';

/**
 * Una entrada de la agenda: a quién, por qué canal y qué hacer.
 * "Hecho" abre en línea el registro del resultado y la siguiente acción.
 */
@Component({
  selector: 'app-followup-item',
  imports: [PhonePipe, RouterLink, Avatar, ChannelIcon, ChannelPicker, WhenPicker, LucideCheck, LucideInfo, LucideCalendarClock, LucidePhone, LucideMessageCircle, LucideShieldBan, LucideX],
  templateUrl: './followup-item.html',
  host: { class: 'block' },
})
export class FollowUpItem {
  protected readonly auth = inject(AuthService);
  private readonly clock = inject(Clock);
  private readonly contacts = inject(ContactsService);
  private readonly followUps = inject(FollowUpsService);
  private readonly leads = inject(LeadsService);
  protected readonly members = inject(MembersService);
  private readonly toast = inject(ToastService);
  private readonly ui = inject(UiService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly fu = input.required<FollowUp>();
  /** Muestra la fecha (fuera de la página de hoy) en vez de solo la hora. */
  readonly showDate = input(false);
  readonly showLead = input(true);
  readonly showAssignee = input(false);

  protected readonly t = t;
  protected readonly mode = signal<Mode>('idle');
  protected readonly snoozePresets: { id: SnoozePreset; label: I18nKey }[] = [
    { id: 'in15m', label: 'when.in15m' },
    { id: 'in1h', label: 'when.in1h' },
    { id: 'in2h', label: 'when.in2h' },
    { id: 'tomorrow', label: 'due.tomorrow' },
    { id: 'in3', label: 'when.in3' },
    { id: 'nextWeek', label: 'when.nextWeek' },
  ];
  /** "Otra hora" abierto: fecha y hora exactas para posponer (valor de datetime-local). */
  protected readonly snoozeExact = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly outcome = signal('');
  protected readonly scheduleNext = signal(true);
  protected readonly nextChannel = signal<ContactChannel>('call');
  protected readonly nextAt = signal(presetDate('in3', new Date()));
  protected readonly nextNote = signal('');
  protected readonly archiveContact = signal(true);

  protected readonly lead = computed(() => this.leads.byId().get(this.fu().leadId));
  /**
   * Seguimiento de una venta ya ganada (la postventa): lo natural al terminarlo no es otro
   * follow-up sobre la venta cerrada sino, si quiere algo más, un negocio nuevo con el contacto.
   */
  protected readonly afterSale = computed(() => this.lead()?.stage === 'won' && !!this.lead()?.contactId);
  /** Lo que mandó el formulario del sitio web, si el negocio entró por ahí. */
  protected readonly web = computed(() => this.lead()?.origin ?? null);
  /** Un negocio abierto que entró por la web se puede cerrar como spam desde la agenda. */
  protected readonly canSpam = computed(() => !!this.web() && !!this.lead() && !isClosed(this.lead()!.stage));
  /**
   * Solo el admin archiva, y solo un contacto que no tiene nada más con nosotros (ninguna venta
   * ni otro negocio abierto): así nunca se esconde a un cliente real por un formulario raro.
   */
  protected readonly spamContact = computed(() => {
    const lead = this.lead();
    if (!this.auth.isAdmin() || !lead?.contactId) return null;
    const contact = this.contacts.byId().get(lead.contactId);
    if (!contact || contact.archived) return null;
    const others = this.leads.leads().filter((l) => l.contactId === contact.id && l.id !== lead.id);
    return others.some((l) => l.stage !== 'lost') ? null : contact;
  });
  protected readonly mail = computed(() => (this.lead()?.email ? `mailto:${this.lead()!.email}` : ''));
  protected readonly tel = computed(() => telHref(this.lead()?.phone ?? ''));
  protected readonly wa = computed(() => whatsappHref(this.lead()?.phone ?? ''));
  protected readonly state = computed(() => dueState(this.fu().dueAt, this.clock.now()));
  protected readonly when = computed(() =>
    this.showDate() || this.state() === 'overdue'
      ? `${dueLabel(this.fu().dueAt, this.clock.now())} · ${timeLabel(this.fu().dueAt)}`
      : timeLabel(this.fu().dueAt),
  );
  protected readonly channelName = computed(() => channelLabel(this.fu().channel));

  constructor() {
    inject(UnsavedChanges).watch(() => this.mode() !== 'idle' && (!!this.outcome().trim() || !!this.nextNote().trim()));
  }

  protected open(mode: Mode): void {
    this.mode.set(this.mode() === mode ? 'idle' : mode);
    if (mode === 'snooze') this.snoozeExact.set(null);
    if (mode === 'complete') {
      this.outcome.set('');
      this.nextChannel.set(this.fu().channel);
      this.nextAt.set(presetDate('in3', this.clock.now()));
      this.nextNote.set('');
      this.scheduleNext.set(!this.afterSale());
    }
    if (mode === 'spam') {
      this.archiveContact.set(true);
      // El foco pasa a la confirmación (y vuelve al botón al cancelar), como en las demás confirmaciones en línea.
      if (this.mode() === 'spam') this.focus(`#spam-${this.fu().id} .btn-secondary`);
    }
  }

  protected async complete(event: Event, openDeal = false): Promise<void> {
    event.preventDefault();
    const contactId = this.lead()?.contactId ?? null;
    this.busy.set(true);
    try {
      await this.followUps.complete(this.fu(), {
        outcome: this.outcome(),
        next: this.scheduleNext()
          ? { dueAt: this.nextAt(), channel: this.nextChannel(), note: this.nextNote() }
          : null,
      });
      this.toast.show(
        this.scheduleNext() ? t('fu.doneNext', { name: this.fu().leadName }) : t('fu.done'),
      );
      this.mode.set('idle');
      if (openDeal && contactId) this.ui.openCapture(contactId);
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected cancelSpam(): void {
    this.mode.set('idle');
    this.focus(`#spam-btn-${this.fu().id}`);
  }

  private focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }

  /** Cierra el negocio como perdido con el motivo spam (cancela sus follow-ups) y, si se pidió, archiva el contacto. */
  protected async markSpam(): Promise<void> {
    const lead = this.lead();
    if (!lead) return;
    const contact = this.archiveContact() ? this.spamContact() : null;
    this.busy.set(true);
    try {
      await this.leads.moveToStage(lead, 'lost', { code: 'spam', detail: '' });
      if (contact) await this.contacts.archive(contact, t('lost.spam'));
      this.toast.show(t(contact ? 'fu.spamArchived' : 'fu.spamDone', { name: this.fu().leadName }));
      this.mode.set('idle');
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** Abre "Otra hora" con la hora de ahora + 30 min, lista para cambiarla. */
  protected openSnoozeExact(): void {
    this.snoozeExact.set(toLocalInput(inMinutes(30, new Date())));
    this.focus(`#snooze-at-${this.fu().id}`);
  }

  protected snoozeExactAt(): Date | null {
    const v = this.snoozeExact();
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  }

  protected async snooze(preset: SnoozePreset | Date): Promise<void> {
    const now = new Date();
    const at =
      preset instanceof Date ? preset
      : preset === 'in15m' ? inMinutes(15, now)
      : preset === 'in1h' ? inMinutes(60, now)
      : preset === 'in2h' ? inMinutes(120, now)
      : presetDate(preset, now);
    this.busy.set(true);
    try {
      const fu = this.fu();
      const original = fu.dueAt;
      await this.followUps.reschedule(fu, at);
      this.toast.show(t('fu.rescheduled', { day: dueLabel(at, now), time: timeLabel(at) }), {
        action: { label: t('common.undo'), run: () => this.toast.follow(this.followUps.reschedule(fu, original), t('common.undone')) },
      });
      this.mode.set('idle');
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancel(): Promise<void> {
    try {
      await this.followUps.cancel(this.fu());
      this.toast.show(t('fu.discarded'));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }
}
