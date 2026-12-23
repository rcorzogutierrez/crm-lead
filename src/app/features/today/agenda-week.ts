import { Component, computed, inject, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { LucideCheck } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { FollowUpsService } from '../../core/followups.service';
import { intlLocale, t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { FollowUp, channelLabel } from '../../core/models';
import { WeekDay, WeekItem, weekAgenda, weekOf } from '../../core/week-agenda';
import { UiService } from '../../core/ui.service';
import { ChannelIcon } from '../../shared/channel-icon';

/** Acciones que caben en una hora de la rejilla; el resto se ve abriendo el día. */
const PER_SLOT = 3;

/**
 * La semana de la agenda, de lunes a domingo. En pantallas anchas, una página de agenda con la columna
 * de horas, el margen rojo y un día por columna (como el calendario semanal de los CRM); en las
 * estrechas, la lista de los siete días. Cada acción abre su negocio y cada día, su página.
 */
@Component({
  selector: 'app-agenda-week',
  imports: [NgTemplateOutlet, RouterLink, ChannelIcon, LucideCheck],
  templateUrl: './agenda-week.html',
})
export class AgendaWeek {
  private readonly clock = inject(Clock);
  private readonly auth = inject(AuthService);
  private readonly followUps = inject(FollowUpsService);
  private readonly members = inject(MembersService);
  private readonly ui = inject(UiService);

  /** Cualquier día de la semana que se muestra. */
  readonly week = input.required<Date>();
  /** Un admin con "Todo el equipo": todo; si no, solo lo suyo. */
  readonly team = input(false);
  /** Con "Todo el equipo", un solo vendedor elegido en la tabla del equipo. */
  readonly seller = input<string | null>(null);

  protected readonly t = t;
  protected readonly perSlot = PER_SLOT;
  protected readonly showDone = this.ui.agendaShowsDone;

  private readonly range = computed(() => weekOf(this.week()), {
    equal: (a, b) => a.start.getTime() === b.start.getTime(),
  });
  private readonly doneLive = this.followUps.doneIn(() => this.range());

  private readonly mine = (f: FollowUp) =>
    !this.auth.isAdmin() ||
    (this.team()
      ? !this.seller() || f.assigneeId === this.seller()
      : f.assigneeId === this.auth.uid());

  protected readonly agenda = computed(() =>
    weekAgenda(
      this.week(),
      this.followUps.pending().filter(this.mine),
      this.doneLive.data().filter(this.mine),
      this.clock.now(),
      this.showDone(),
    ),
  );

  /** ¿Se dice de quién es cada acción? Solo con todo el equipo a la vista. */
  protected readonly showOwner = computed(() => this.team() && !this.seller());

  protected readonly loading = computed(() => this.followUps.loading() || this.doneLive.loading());
  readonly error = computed(() => this.doneLive.error());

  /** La cinta de "ahora" cruza la columna de hoy en la hora actual, a su minuto. */
  protected readonly nowHour = computed(() => this.clock.now().getHours());
  protected readonly nowPercent = computed(() => (this.clock.now().getMinutes() / 60) * 100);
  protected readonly nowLabel = computed(() =>
    new Intl.DateTimeFormat(intlLocale(), {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(this.clock.now()),
  );

  protected readonly summary = computed(() => {
    const a = this.agenda();
    if (!a.total && !a.done) return '';
    const parts: string[] = [];
    if (this.showDone())
      parts.push(t(a.total === 1 ? 'week.sum.total1' : 'week.sum.totalN', { n: a.total }));
    else if (a.total)
      parts.push(t(a.total === 1 ? 'week.sum.pending1' : 'week.sum.pendingN', { n: a.total }));
    if (a.done) parts.push(t(a.done === 1 ? 'month.sum.done1' : 'month.sum.doneN', { n: a.done }));
    if (a.late) parts.push(t(a.late === 1 ? 'month.sum.late1' : 'month.sum.lateN', { n: a.late }));
    if (a.peak && a.peak.total > 1)
      parts.push(t('month.sum.peak', { day: this.dayName(a.peak.date), n: a.peak.total }));
    return parts.join(' · ');
  });

  protected hourLabel(h: number): string {
    return `${String(h).padStart(2, '0')}:00`;
  }

  protected timeOf(f: FollowUp): string {
    return `${String(f.dueAt.getHours()).padStart(2, '0')}:${String(f.dueAt.getMinutes()).padStart(2, '0')}`;
  }

  protected slot(d: WeekDay, hour: number): WeekItem[] {
    return d.byHour.get(hour) ?? [];
  }

  protected weekday(d: Date): string {
    return new Intl.DateTimeFormat(intlLocale(), { weekday: 'short' }).format(d).replace('.', '');
  }

  protected dayName(d: Date): string {
    return new Intl.DateTimeFormat(intlLocale(), {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(d);
  }

  /** Iniciales del responsable (con todo el equipo a la vista). */
  protected initials(uid: string): string {
    return this.members
      .name(uid)
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join('');
  }

  protected owner(uid: string): string {
    return this.members.name(uid);
  }

  /** Nombre accesible de una acción: hora, canal, negocio, estado y responsable. */
  protected itemLabel(it: WeekItem): string {
    const parts = [this.timeOf(it.fu), channelLabel(it.fu.channel), it.fu.leadName];
    if (it.fu.company) parts.push(it.fu.company);
    if (it.late) parts.push(t('week.late'));
    if (it.done) parts.push(it.fu.result ? t('fu.noAnswer') : t('fu.doneBtn'));
    if (this.showOwner()) parts.push(this.owner(it.fu.assigneeId));
    return parts.join(', ');
  }

  /**
   * Lo que el lector de pantalla oye además del texto visible de una acción: canal y estado (y, en la
   * rejilla, que no muestra empresa ni nombre del responsable, también esos).
   */
  protected itemExtra(it: WeekItem, grid: boolean): string {
    const parts = [channelLabel(it.fu.channel)];
    if (grid && it.fu.company) parts.push(it.fu.company);
    if (it.late && grid) parts.push(t('week.late'));
    if (it.done) parts.push(it.fu.result ? t('fu.noAnswer') : t('fu.doneBtn'));
    if (grid && this.showOwner()) parts.push(this.owner(it.fu.assigneeId));
    return parts.join(', ');
  }

  /** Nombre accesible del encabezado de un día: fecha y avisos. */
  protected dayLabel(d: WeekDay): string {
    const parts = [this.dayName(d.date)];
    parts.push(
      d.total
        ? t(d.total === 1 ? 'week.count1' : 'week.countN', { n: d.total })
        : t('month.cellEmpty'),
    );
    if (!this.showDone() && d.done)
      parts.push(t(d.done === 1 ? 'month.sum.done1' : 'month.sum.doneN', { n: d.done }));
    if (d.late) parts.push(t(d.late === 1 ? 'month.sum.late1' : 'month.sum.lateN', { n: d.late }));
    return parts.join('. ');
  }
}
