import { Component, computed, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideBan,
  LucideCalendarClock,
  LucideCalendarX,
  LucideClipboardCheck,
  LucideDynamicIcon,
  LucidePhoneMissed,
  LucideSparkles,
  LucideStickyNote,
  LucideThumbsUp,
} from '@lucide/angular';
import { dayDiff, dueLabel, startOfDay, timeLabel } from '../../core/dates';
import { I18nKey, intlLocale, t } from '../../core/i18n/i18n';
import { channelLabel } from '../../core/models';
import { WorkItem, WorkKind, WorkSummary, workSummary } from '../../core/work-log';
import { ChannelIcon } from '../../shared/channel-icon';

type Filter = 'all' | Exclude<WorkKind, 'missed'>;

/** Etiqueta del filtro (plural) y de cada renglón (singular). */
type FilterKind = Exclude<WorkKind, 'missed'>;

/**
 * Filtros en el orden del trabajo del día. «No contesta» junta las llamadas de la agenda sin contestar
 * (`missed`) con las de Por llamar, así que no tiene filtro propio.
 */
const KINDS: readonly { id: FilterKind; filter: I18nKey; row: I18nKey }[] = [
  { id: 'followup', filter: 'work.f.contacted', row: 'work.k.followup' },
  { id: 'no-answer', filter: 'work.f.noAnswer', row: 'work.k.noAnswer' },
  { id: 'snoozed', filter: 'work.f.snoozed', row: 'work.k.snoozed' },
  { id: 'note', filter: 'work.f.note', row: 'work.k.note' },
  { id: 'deal', filter: 'work.f.deal', row: 'work.k.deal' },
  { id: 'interested', filter: 'work.f.interested', row: 'work.k.interested' },
  { id: 'discarded', filter: 'work.f.discarded', row: 'work.k.discarded' },
  { id: 'completed', filter: 'work.f.completed', row: 'work.k.completed' },
  { id: 'dropped', filter: 'work.f.dropped', row: 'work.k.dropped' },
];

const ICONS = {
  missed: LucidePhoneMissed,
  snoozed: LucideCalendarClock,
  dropped: LucideCalendarX,
  note: LucideStickyNote,
  deal: LucideSparkles,
  interested: LucideThumbsUp,
  'no-answer': LucidePhoneMissed,
  discarded: LucideBan,
  completed: LucideClipboardCheck,
} as const;

/** Renglones que se muestran antes de "Ver más". */
const PAGE = 40;

function countOf(s: WorkSummary, k: Filter): number {
  switch (k) {
    case 'all':
      return s.total;
    case 'followup':
      return s.contacted;
    case 'snoozed':
      return s.snoozed;
    case 'dropped':
      return s.dropped;
    case 'note':
      return s.notes;
    case 'deal':
      return s.deals;
    case 'interested':
      return s.interested;
    case 'no-answer':
      return s.noAnswer;
    case 'discarded':
      return s.discarded;
    case 'completed':
      return s.completed;
  }
}

/**
 * Mi actividad: todo lo que hizo un vendedor en el periodo, como el historial de un negocio
 * (hora en el margen, línea roja, lo hecho a la derecha). Los números de arriba filtran la lista.
 */
@Component({
  selector: 'app-work-log',
  imports: [RouterLink, ChannelIcon, LucideDynamicIcon],
  templateUrl: './work-log.html',
  // min-w-0: en la rejilla de Mis números, los filtros se desplazan dentro de la hoja en vez de ensancharla.
  host: { class: 'block min-w-0' },
})
export class WorkLog {
  readonly items = input.required<WorkItem[]>();
  readonly loading = input(false);
  readonly error = input('');

  protected readonly t = t;
  protected readonly channelLabel = channelLabel;
  protected readonly icons = ICONS;
  protected readonly time = timeLabel;

  protected readonly summary = computed(() => workSummary(this.items()));
  /** Solo los filtros con algo, salvo el elegido (para no dejarlo colgado). */
  protected readonly filters = computed(() => {
    const s = this.summary();
    const all = [{ id: 'all' as Filter, label: t('work.f.all'), n: s.total }];
    return all.concat(
      KINDS.map((k) => ({ id: k.id as Filter, label: t(k.filter), n: countOf(s, k.id) })).filter((k) => k.n > 0 || k.id === this.filter()),
    );
  });
  /** Vuelve a "Todo" cuando cambia el periodo (llegan otros datos). */
  protected readonly filter = linkedSignal<WorkItem[], Filter>({ source: this.items, computation: () => 'all' });
  protected readonly shown = linkedSignal<WorkItem[], number>({ source: this.items, computation: () => PAGE });

  private readonly filtered = computed(() => {
    const f = this.filter();
    if (f === 'all') return this.items();
    if (f === 'no-answer') return this.items().filter((x) => x.kind === 'no-answer' || x.kind === 'missed');
    return this.items().filter((x) => x.kind === f);
  });
  protected readonly more = computed(() => Math.max(0, this.filtered().length - this.shown()));

  /** Lo filtrado, en días (el más reciente primero); un periodo de un solo día no lleva cabecera de día. */
  protected readonly days = computed(() => {
    const list = this.filtered().slice(0, this.shown());
    const f = new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long' });
    const out: { key: number; label: string; items: WorkItem[] }[] = [];
    for (const x of list) {
      const key = startOfDay(x.at).getTime();
      const last = out[out.length - 1];
      if (last?.key === key) last.items.push(x);
      else out.push({ key, label: f.format(x.at), items: [x] });
    }
    return out;
  });
  protected readonly multiDay = computed(() => {
    const list = this.items();
    return list.length > 1 && dayDiff(list[list.length - 1].at, list[0].at) > 0;
  });

  protected readonly channels = computed(() =>
    this.summary()
      .byChannel.map((c) => `${channelLabel(c.channel)} ${c.count}` + (c.missed ? ` (${t('work.missedN', { n: c.missed })})` : ''))
      .join(' · '),
  );

  protected rowLabel(x: WorkItem): string {
    if (x.kind === 'followup') return channelLabel(x.channel ?? 'task');
    if (x.kind === 'missed') return t('work.k.noAnswer');
    return t(KINDS.find((k) => k.id === x.kind)!.row);
  }

  /** Lo que se dice al lado del nombre: lo apuntado, o qué tarea era y a cuándo pasó. */
  protected detail(x: WorkItem): string {
    if (x.kind === 'missed') return x.result === 'voicemail' ? t('work.missedVoicemail') : t('work.missedCall');
    if (x.kind === 'snoozed' && x.to) return t('work.snoozedTo', { channel: channelLabel(x.channel ?? 'task'), day: dueLabel(x.to, x.at), time: timeLabel(x.to) });
    if (x.kind === 'dropped') return channelLabel(x.channel ?? 'task');
    return x.note ?? '';
  }

  protected link(x: WorkItem): string[] | null {
    if (x.leadId) return ['/leads', x.leadId];
    if (x.contactId) return ['/contacts', x.contactId];
    return null;
  }

  protected showMore(): void {
    this.shown.update((n) => n + PAGE);
  }
}
