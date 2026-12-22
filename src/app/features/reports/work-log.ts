import { Component, computed, input, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideBan, LucideClipboardCheck, LucideDynamicIcon, LucidePhoneMissed, LucideSparkles, LucideThumbsUp } from '@lucide/angular';
import { dayDiff, startOfDay, timeLabel } from '../../core/dates';
import { I18nKey, intlLocale, t } from '../../core/i18n/i18n';
import { channelLabel } from '../../core/models';
import { WorkItem, WorkKind, WorkSummary, workSummary } from '../../core/work-log';
import { ChannelIcon } from '../../shared/channel-icon';

type Filter = 'all' | WorkKind;

/** Etiqueta del filtro (plural) y de cada renglón (singular). */
const KINDS: readonly { id: WorkKind; filter: I18nKey; row: I18nKey }[] = [
  { id: 'followup', filter: 'work.f.followup', row: 'work.k.followup' },
  { id: 'deal', filter: 'work.f.deal', row: 'work.k.deal' },
  { id: 'interested', filter: 'work.f.interested', row: 'work.k.interested' },
  { id: 'no-answer', filter: 'work.f.noAnswer', row: 'work.k.noAnswer' },
  { id: 'discarded', filter: 'work.f.discarded', row: 'work.k.discarded' },
  { id: 'completed', filter: 'work.f.completed', row: 'work.k.completed' },
];

const ICONS = {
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
      return s.followups;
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
    return f === 'all' ? this.items() : this.items().filter((x) => x.kind === f);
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
      .byChannel.map((c) => `${channelLabel(c.channel)} ${c.count}`)
      .join(' · '),
  );

  protected rowLabel(x: WorkItem): string {
    if (x.kind === 'followup') return channelLabel(x.channel ?? 'task');
    return t(KINDS.find((k) => k.id === x.kind)!.row);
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
