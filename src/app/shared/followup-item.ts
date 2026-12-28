import { Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, signal } from '@angular/core';
import { I18nKey, t } from '../core/i18n/i18n';
import { RouterLink } from '@angular/router';
import { LucideDynamicIcon } from '@lucide/angular';
import { AuthService } from '../core/auth.service';
import { Clock } from '../core/clock.service';
import { dueLabel, dueState, fullLabel, inMinutes, presetDate, stampLabel, timeLabel, toLocalInput } from '../core/dates';
import { ActivitiesService } from '../core/activities.service';
import { RECENT_SCAN, recentNotes } from '../core/recent-notes';
import { LiveQuery, firestoreErrorMessage } from '../core/firestore-utils';
import { FollowUpsService } from '../core/followups.service';
import { LeadsService } from '../core/leads.service';
import { MembersService } from '../core/members.service';
import { Activity, CHANNELS, ContactChannel, FollowUp, LOST_REASONS, LostCode, activityLabel, channelLabel, isClosed } from '../core/models';
import { dealTitle } from '../core/deal-lines';
import { ToastService } from '../core/toast.service';
import { UiService } from '../core/ui.service';
import { Avatar } from './avatar';
import { ChannelIcon } from './channel-icon';
import { ChannelPicker } from './channel-picker';
import { mapHref, telHref, whatsappHref } from './contact-links';
import { ContactsService } from '../core/contacts.service';
import { WhenPicker } from './when-picker';
import { ClashNotice } from './clash-notice';
import { clashesAt } from '../core/time-clash';
import { UnsavedChanges } from '../core/unsaved-changes';
import { PhonePipe } from './phone-pipe';
import { PersonPicker } from './person-picker';
import { personFor } from '../core/contact-people';
import { SpamConfirm } from './spam-confirm';

/** Cómo sigue tras «Hecho»: otra acción, nada por ahora, o no le interesa (cierra el negocio). */
type HowNext = 'next' | 'none' | 'lost';
type Mode = 'idle' | 'complete' | 'snooze' | 'details' | 'spam' | 'noAnswer';
/** Atajos de "Posponer": en minutos u horas desde ahora, o a un día (a las 9). */
type SnoozePreset = 'in15m' | 'in1h' | 'in2h' | 'tomorrow' | 'in3' | 'nextWeek';

/**
 * Una entrada de la agenda: a quién, por qué canal y qué hacer.
 * "Hecho" abre en línea el registro del resultado y la siguiente acción.
 */
@Component({
  selector: 'app-followup-item',
  imports: [ClashNotice, PhonePipe, SpamConfirm, RouterLink, Avatar, ChannelIcon, ChannelPicker, WhenPicker, LucideDynamicIcon, PersonPicker],
  templateUrl: './followup-item.html',
  host: { class: 'block' },
})
export class FollowUpItem {
  protected readonly auth = inject(AuthService);
  private readonly clock = inject(Clock);
  private readonly activities = inject(ActivitiesService);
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
  /** ¿Tiene abierto un panel (Hecho, Posponer, detalles…)? Entonces la agenda no la deja arrastrar. */
  readonly panelOpen = computed(() => this.mode() !== 'idle');
  /** Tipos a los que se puede cambiar la acción desde «Cambiar». */
  protected readonly channels = CHANNELS;
  /** Nota de la acción mientras se edita en «Cambiar». */
  protected readonly noteDraft = signal('');
  protected readonly snoozePresets: { id: SnoozePreset; label: I18nKey }[] = [
    { id: 'in15m', label: 'when.in15m' },
    { id: 'in1h', label: 'when.in1h' },
    { id: 'in2h', label: 'when.in2h' },
    { id: 'tomorrow', label: 'due.tomorrow' },
    { id: 'in3', label: 'when.in3' },
    { id: 'nextWeek', label: 'when.nextWeek' },
  ];
  /** Cuándo volver a llamar tras «No contestó»: los mismos atajos que Posponer, sin los 15 minutos. */
  protected readonly retryPresets = this.snoozePresets.filter((p) => p.id !== 'in15m');
  /** «No contestó» con «Le dejé un mensaje de voz» marcado (el resultado pasa a buzón de voz). */
  protected readonly voicemail = signal(false);
  /** "Otra hora" abierto en «No contestó». */
  protected readonly retryExact = signal<string | null>(null);
  /** «No contestó» solo en las tareas de llamada. */
  protected readonly canNoAnswer = computed(() => this.fu().channel === 'call');
  /** Número de este intento si no contesta (1.º, 2.º…). */
  protected readonly nextAttempt = computed(() => (this.fu().attempt ?? 0) + 1);
  /** "Otra hora" abierto: fecha y hora exactas para posponer (valor de datetime-local). */
  protected readonly snoozeExact = signal<string | null>(null);
  protected readonly busy = signal(false);
  /**
   * Hora de un atajo de un toque (Posponer, «No contestó») que cae en una hora ocupada: en vez de guardar,
   * se avisa debajo con «Usar 10:30» o «Dejar a las 10:15».
   */
  protected readonly held = signal<Date | null>(null);
  protected readonly outcome = signal('');
  /**
   * Cómo se hizo de verdad (como el tipo de actividad al completar una tarea en los CRM): empieza en el previsto,
   * pero si se agendó un WhatsApp y se llamó, el historial y Mi actividad dicen «Llamada».
   */
  protected readonly doneChannel = signal<ContactChannel>('call');
  /** Con qué se pudo hacer: las formas de hablar con el cliente, y «Tarea» solo si lo agendado era una tarea. */
  protected readonly doneChannels = computed<ContactChannel[]>(() =>
    this.fu().channel === 'task' ? ['call', 'whatsapp', 'email', 'meeting', 'task'] : ['call', 'whatsapp', 'email', 'meeting'],
  );
  /** La próxima acción sigue al canal hecho hasta que se elige otro a mano. */
  private nextChannelTouched = false;
  protected readonly scheduleNext = signal(true);
  protected readonly nextChannel = signal<ContactChannel>('call');
  protected readonly nextAt = signal(presetDate('in3', new Date()));
  protected readonly nextNote = signal('');
  /** Cómo sigue el negocio tras esta acción (solo si está abierto; la postventa usa la casilla). */
  protected readonly howNext = signal<HowNext>('next');
  protected readonly howOptions: { id: HowNext; label: I18nKey }[] = [
    { id: 'next', label: 'fu.nextStep' },
    { id: 'none', label: 'fu.nextNone' },
    { id: 'lost', label: 'fu.notInterested' },
  ];
  /** Motivo de «No le interesa». Sin «Sin respuesta» (sí contestó) ni spam (tiene su propio cierre). */
  protected readonly lostReasons = LOST_REASONS.filter((r) => r.id !== 'noResponse' && r.id !== 'spam');
  protected readonly lostCode = signal<LostCode | null>(null);

  protected readonly lead = computed(() => this.leads.byId().get(this.fu().leadId));
  /**
   * Seguimiento de una venta ya ganada (la postventa): lo natural al terminarlo no es otro
   * follow-up sobre la venta cerrada sino, si quiere algo más, un negocio nuevo con el contacto.
   */
  protected readonly afterSale = computed(() => this.lead()?.stage === 'won' && !!this.lead()?.contactId);
  /** «No le interesa» cierra el negocio: solo si está abierto y no es una postventa. */
  protected readonly canLose = computed(() => !!this.lead() && !isClosed(this.lead()!.stage));
  protected readonly dealName = computed(() => (this.lead() ? dealTitle(this.lead()!) || this.lead()!.name : this.fu().leadName));
  /** Otras acciones pendientes del negocio que se cancelan al cerrarlo. */
  protected readonly othersPending = computed(() => this.followUps.forLead(this.fu().leadId).filter((f) => f.id !== this.fu().id).length);
  /** Lo que mandó el formulario del sitio web, si el negocio entró por ahí. */
  protected readonly web = computed(() => this.lead()?.origin ?? null);
  /** Un negocio abierto que entró por la web se puede cerrar como spam desde la agenda. */
  protected readonly canSpam = computed(() => !!this.web() && !!this.lead() && !isClosed(this.lead()!.stage));
  protected readonly mail = computed(() => (this.lead()?.email ? `mailto:${this.lead()!.email}` : ''));
  /** El contacto del negocio y la persona con quien es la acción (Llamar marca su número). */
  protected readonly contact = computed(() => (this.lead()?.contactId ? this.contacts.byId().get(this.lead()!.contactId!) : undefined));
  protected readonly person = computed(() => personFor(this.contact(), this.fu().personId));
  /** El número que marca Llamar (y que se ve en la fila): el de la persona de la acción, o el del negocio. */
  protected readonly dialPhone = computed(() => (this.fu().personId && this.person()?.id ? this.person()!.phone : this.lead()?.phone ?? ''));
  protected readonly callee = computed(() => (this.fu().personId && this.person()?.id ? this.person()!.name : this.fu().leadName));
  protected readonly tel = computed(() => telHref(this.dialPhone()));
  protected readonly wa = computed(() => whatsappHref(this.dialPhone()));
  /** Con quién se habló, al marcar «Hecho» (vacío = la persona principal). */
  protected readonly donePerson = signal('');
  /**
   * Número a la vista en las llamadas de la agenda (como el teléfono junto a la tarea de llamada en los CRM):
   * se marca sin abrir «Ver detalles». Es el de la persona de la acción («con Julio»), o el del negocio.
   */
  protected readonly callPhone = computed(() => (this.fu().channel === 'call' ? this.dialPhone() : ''));
  protected readonly callTel = computed(() => telHref(this.callPhone()));
  /** La dirección vive en el contacto (el negocio no guarda copia). */
  protected readonly address = computed(() => {
    const id = this.lead()?.contactId;
    return (id && this.contacts.byId().get(id)?.address) || '';
  });
  protected readonly map = computed(() => mapHref(this.address(), this.lead()?.company || this.lead()?.name));
  protected readonly state = computed(() => dueState(this.fu().dueAt, this.clock.now()));
  protected readonly when = computed(() =>
    this.showDate() || this.state() === 'overdue'
      ? `${dueLabel(this.fu().dueAt, this.clock.now())} · ${timeLabel(this.fu().dueAt)}`
      : timeLabel(this.fu().dueAt),
  );
  protected readonly channelName = computed(() => channelLabel(this.fu().channel));

  /** Solo cambia si cambia el negocio: cada lectura de la agenda trae un `fu` nuevo con el mismo lead. */
  private readonly leadId = computed(() => this.fu().leadId);
  private readonly recent = signal<LiveQuery<Activity> | null>(null);
  private readonly history = computed(() => this.recent()?.data() ?? []);
  protected readonly historyError = computed(() => this.recent()?.error() ?? null);
  /**
   * Las últimas notas del negocio (como las notas recientes que los CRM enseñan junto a la tarea): la más
   * nueva va en la fila y hasta tres en «Ver detalles», para leer lo hablado sin abrir la ficha.
   */
  protected readonly notes = computed(() => recentNotes(this.history()));
  protected readonly lastNote = computed(() => this.notes()[0] ?? null);

  constructor() {
    inject(UnsavedChanges).watch(() => this.mode() !== 'idle' && (!!this.outcome().trim() || !!this.nextNote().trim()));
    // En la agenda (en las fichas ya está el historial completo) se escuchan las últimas entradas del negocio.
    effect((onCleanup) => {
      if (!this.showLead()) return;
      const q = this.activities.watch(this.leadId(), RECENT_SCAN);
      this.recent.set(q);
      onCleanup(() => q.stop());
    });
  }

  protected noteLabel(a: Activity): string {
    return activityLabel(a.type);
  }
  protected noteStamp(a: Activity): string {
    return a.createdAt ? stampLabel(a.createdAt, this.clock.now()) : t('ago.now');
  }
  protected readonly full = fullLabel;

  protected open(mode: Mode): void {
    this.mode.set(this.mode() === mode ? 'idle' : mode);
    this.held.set(null);
    if (mode === 'snooze') {
      this.snoozeExact.set(null);
      this.noteDraft.set(this.fu().note ?? '');
    }
    if (mode === 'noAnswer') {
      this.voicemail.set(false);
      this.retryExact.set(null);
    }
    if (mode === 'complete') {
      this.outcome.set('');
      this.doneChannel.set(this.fu().channel);
      this.donePerson.set(this.person()?.id ?? '');
      this.nextChannel.set(this.fu().channel);
      this.nextChannelTouched = false;
      this.nextAt.set(presetDate('in3', this.clock.now()));
      this.nextNote.set('');
      this.scheduleNext.set(!this.afterSale());
      this.howNext.set('next');
      this.lostCode.set(null);
    }
  }

  protected setDoneChannel(channel: ContactChannel): void {
    this.doneChannel.set(channel);
    if (!this.nextChannelTouched) this.nextChannel.set(channel);
  }

  protected setNextChannel(channel: ContactChannel): void {
    this.nextChannelTouched = true;
    this.nextChannel.set(channel);
  }

  protected setHow(how: HowNext): void {
    this.howNext.set(how);
    this.scheduleNext.set(how === 'next');
    if (how === 'lost') this.focus(`#lost-why-${this.fu().id} + div button`);
  }

  protected async complete(event: Event, openDeal = false): Promise<void> {
    event.preventDefault();
    if (this.howNext() === 'lost') return this.lose();
    const contactId = this.lead()?.contactId ?? null;
    this.busy.set(true);
    try {
      const advanced = await this.followUps.complete(this.fu(), {
        outcome: this.outcome(),
        channel: this.doneChannel(),
        next: this.scheduleNext()
          ? { dueAt: this.nextAt(), channel: this.nextChannel(), note: this.nextNote() }
          : null,
        stage: this.lead()?.stage,
        ...(this.contact() ? { person: personFor(this.contact(), this.donePerson()) } : {}),
      });
      const done = this.scheduleNext() ? t('fu.doneNext', { name: this.fu().leadName }) : t('fu.done');
      this.toast.show(advanced ? `${done} ${t('fu.nowContacted')}` : done);
      this.mode.set('idle');
      if (openDeal && contactId) this.ui.openCapture(contactId);
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  /** «No le interesa»: anota la acción como hecha y cierra el negocio como perdido, con Deshacer. */
  private async lose(): Promise<void> {
    const lead = this.lead();
    const code = this.lostCode();
    if (!lead || !code || this.busy()) return;
    const fu = this.fu();
    this.busy.set(true);
    try {
      const outcome = this.outcome();
      const undo = await this.leads.loseAfterFollowUp(lead, fu, outcome, { code, detail: outcome }, this.doneChannel());
      this.toast.show(t('fu.lostDone', { name: fu.leadName }), {
        action: { label: t('common.undo'), run: () => this.toast.follow(this.leads.undoLose(undo), t('common.undone')) },
      });
      this.mode.set('idle');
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

  /** Abre "Otra hora" con la hora de ahora + 30 min, lista para cambiarla. */
  protected openSnoozeExact(): void {
    this.held.set(null);
    this.snoozeExact.set(toLocalInput(inMinutes(30, new Date())));
    this.focus(`#snooze-at-${this.fu().id}`);
  }

  /** ¿Ya tiene el responsable otra acción a esa hora? */
  private clashes(at: Date): boolean {
    const fu = this.fu();
    return clashesAt(at, this.followUps.pending(), fu.assigneeId, fu.id).length > 0;
  }

  /**
   * Un atajo de un toque guarda al momento, salvo que la hora esté ocupada: entonces se queda esperando
   * («Usar 10:30» / «Dejar a las 10:15»). Una hora exacta ya muestra el aviso junto al campo y no espera.
   */
  private hold(preset: SnoozePreset | Date, at: Date, force: boolean): boolean {
    if (force || preset instanceof Date || !this.clashes(at)) return false;
    this.held.set(at);
    this.focus(`#held-${this.fu().id} button`);
    return true;
  }

  /** «Usar 10:30» en la hora exacta: el campo pasa al hueco libre (no guarda todavía). */
  protected exactTo(target: 'snooze' | 'retry', d: Date): void {
    (target === 'snooze' ? this.snoozeExact : this.retryExact).set(toLocalInput(d));
  }

  protected snoozeExactAt(): Date | null {
    const v = this.snoozeExact();
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  }

  protected async snooze(preset: SnoozePreset | Date, force = false): Promise<void> {
    const now = new Date();
    const at = this.presetAt(preset, now);
    if (this.hold(preset, at, force)) return;
    this.held.set(null);
    this.busy.set(true);
    try {
      const fu = this.fu();
      const entry = await this.followUps.reschedule(fu, at, true);
      this.toast.show(t('fu.rescheduled', { day: dueLabel(at, now), time: timeLabel(at) }), {
        action: { label: t('common.undo'), run: () => this.toast.follow(this.followUps.undoReschedule(fu, entry), t('common.undone')) },
      });
      this.mode.set('idle');
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected closeNoAnswer(): void {
    this.mode.set('idle');
    this.focus(`#no-answer-btn-${this.fu().id}`);
  }

  /** Abre "Otra hora" de «No contestó» con la hora de ahora + 30 min. */
  protected openRetryExact(): void {
    this.held.set(null);
    this.retryExact.set(toLocalInput(inMinutes(30, new Date())));
    this.focus(`#retry-at-${this.fu().id}`);
  }

  protected retryExactAt(): Date | null {
    const v = this.retryExact();
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  }

  /**
   * «No contestó»: un toque en la hora guarda el intento en el historial (cuenta como llamada) y mueve la
   * llamada a esa hora, con Deshacer en el aviso. Como el resultado de llamada de los CRM, sin escribir nada.
   */
  protected async noAnswer(preset: SnoozePreset | Date, force = false): Promise<void> {
    if (this.busy()) return;
    const now = new Date();
    const at = this.presetAt(preset, now);
    if (this.hold(preset, at, force)) return;
    this.held.set(null);
    const fu = this.fu();
    const result = this.voicemail() ? 'voicemail' : 'no-answer';
    const when = { day: dueLabel(at, now), time: timeLabel(at) };
    const n = this.nextAttempt();
    const body = t(result === 'voicemail' ? 'fu.noAnswerVoicemailBody' : 'fu.noAnswerBody', { n, ...when });
    this.busy.set(true);
    try {
      const undo = await this.followUps.noAnswer(fu, { dueAt: at, result, body });
      this.toast.show(t('fu.noAnswerDone', { name: fu.leadName, ...when }), {
        action: { label: t('common.undo'), run: () => this.toast.follow(this.followUps.undoNoAnswer(fu, undo), t('common.undone')) },
      });
      this.mode.set('idle');
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  private presetAt(preset: SnoozePreset | Date, now: Date): Date {
    return preset instanceof Date ? preset
      : preset === 'in15m' ? inMinutes(15, now)
      : preset === 'in1h' ? inMinutes(60, now)
      : preset === 'in2h' ? inMinutes(120, now)
      : presetDate(preset, now);
  }

  /** «Cambiar a»: otro tipo de acción (la llamada pasa a visita), con Deshacer. Se queda abierto. */
  protected async changeChannel(channel: ContactChannel): Promise<void> {
    const fu = this.fu();
    if (channel === fu.channel || this.busy()) return;
    this.busy.set(true);
    try {
      await this.followUps.edit(fu, { channel });
      this.toast.show(t('fu.changed', { channel: channelLabel(channel) }), {
        action: { label: t('common.undo'), run: () => this.toast.follow(this.followUps.edit(fu, { channel: fu.channel }), t('common.undone')) },
      });
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected noteChanged(): boolean {
    return this.noteDraft().trim() !== (this.fu().note ?? '').trim();
  }

  protected async saveNote(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.noteChanged() || this.busy()) return;
    const fu = this.fu();
    this.busy.set(true);
    try {
      await this.followUps.edit(fu, { note: this.noteDraft() });
      this.toast.show(t('fu.noteSaved'), {
        action: { label: t('common.undo'), run: () => this.toast.follow(this.followUps.edit(fu, { note: fu.note ?? '' }), t('common.undone')) },
      });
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
