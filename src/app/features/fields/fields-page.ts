import { Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { LucideArchive, LucideArchiveRestore, LucideArrowDown, LucideArrowUp, LucideBell, LucideColumns3, LucidePlus } from '@lucide/angular';
import { CatalogService } from '../../core/catalog.service';
import {
  FIELD_TYPES,
  FieldDef,
  FieldTarget,
  FieldType,
  MAX_ALERT_DAYS,
  MAX_FIELDS,
  MAX_LABEL,
  MAX_OPTIONS,
  emptyField,
} from '../../core/custom-fields';
import { FieldsService } from '../../core/fields.service';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { I18nKey, t } from '../../core/i18n/i18n';
import { ToastService } from '../../core/toast.service';
import { UnsavedChanges } from '../../core/unsaved-changes';
import { FieldTypeIcon } from '../../shared/field-type-icon';
import { SETTINGS_TABS, SectionTabs } from '../../shared/section-tabs';

interface Editing {
  def: FieldDef;
  isNew: boolean;
  /** Opciones de una lista, una por renglón. */
  options: string;
  alertOn: boolean;
  alertDays: string;
  someServices: boolean;
}

const SECTIONS: readonly { target: FieldTarget; title: I18nKey; hint: I18nKey; empty: I18nKey }[] = [
  { target: 'contact', title: 'fields.contactTitle', hint: 'fields.contactHint', empty: 'fields.contactEmpty' },
  { target: 'sale', title: 'fields.saleTitle', hint: 'fields.saleHint', empty: 'fields.saleEmpty' },
];

/**
 * Ajustes → Campos (solo admin): los datos propios de la empresa. Cada campo va en el contacto
 * o en la venta, con su tipo; una fecha puede avisar en Hoy. Archivar deja de pedirlo sin
 * perder lo anotado; el tipo no cambia después de crearlo (lo anotado dejaría de leerse bien).
 */
@Component({
  selector: 'app-fields-page',
  imports: [NgTemplateOutlet, SectionTabs, FieldTypeIcon, LucidePlus, LucideArrowUp, LucideArrowDown, LucideArchive, LucideArchiveRestore, LucideBell, LucideColumns3],
  templateUrl: './fields-page.html',
})
export class FieldsPage {
  protected readonly fields = inject(FieldsService);
  protected readonly catalog = inject(CatalogService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);

  protected readonly t = t;
  protected readonly settingsTabs = SETTINGS_TABS;
  protected readonly sections = SECTIONS;
  protected readonly types = FIELD_TYPES;
  protected readonly maxLabel = MAX_LABEL;

  protected readonly editing = signal<Editing | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  protected readonly summary = computed(() => {
    const n = this.fields.all().filter((f) => !f.archived).length;
    return n ? t(n === 1 ? 'fields.count1' : 'fields.countN', { n }) : t('fields.intro');
  });

  constructor() {
    inject(UnsavedChanges).watch(() => !!this.editing()?.def.label.trim());
  }

  protected list(target: FieldTarget): FieldDef[] {
    const all = this.fields.all().filter((f) => f.target === target);
    return [...all.filter((f) => !f.archived), ...all.filter((f) => f.archived)];
  }

  protected typeLabel(type: FieldType): string {
    return t(FIELD_TYPES.find((x) => x.id === type)?.label ?? 'fields.type.text');
  }

  /** Lo que dice la fila bajo el nombre: tipo, opciones, dónde se pide, obligatorio. */
  protected meta(f: FieldDef): string {
    const parts = [this.typeLabel(f.type)];
    if (f.type === 'select' && f.options.length) parts[0] += `: ${f.options.slice(0, 4).join(', ')}${f.options.length > 4 ? ` +${f.options.length - 4}` : ''}`;
    if (f.target === 'sale') {
      const names = f.services.map((id) => this.catalog.byId().get(id)?.name).filter(Boolean);
      parts.push(names.length ? t('fields.onlyIn', { names: names.join(', ') }) : t('fields.allSales'));
    }
    if (f.required) parts.push(t('fields.requiredShort'));
    return parts.join(' · ');
  }

  protected isEditing(f: FieldDef): boolean {
    const e = this.editing();
    return !!e && !e.isNew && e.def.id === f.id;
  }
  protected isNewFor(target: FieldTarget): boolean {
    const e = this.editing();
    return !!e && e.isNew && e.def.target === target;
  }

  protected startNew(target: FieldTarget): void {
    this.open({ def: emptyField(target), isNew: true, options: '', alertOn: false, alertDays: '30', someServices: false });
  }

  protected startEdit(f: FieldDef): void {
    this.open({
      def: { ...f },
      isNew: false,
      options: f.options.join('\n'),
      alertOn: f.alertDays != null,
      alertDays: String(f.alertDays ?? 30),
      someServices: f.services.length > 0,
    });
  }

  private open(e: Editing): void {
    this.error.set(null);
    this.editing.set(e);
    afterNextRender(() => document.getElementById('field-label')?.focus(), { injector: this.injector });
  }

  protected cancel(): void {
    const e = this.editing();
    this.editing.set(null);
    this.error.set(null);
    if (e) this.focusLater(e.isNew ? `new-${e.def.target}` : `edit-${e.def.id}`);
  }

  protected patch(p: Partial<FieldDef>): void {
    this.editing.update((e) => (e ? { ...e, def: { ...e.def, ...p } } : e));
  }
  protected patchEditing(p: Partial<Editing>): void {
    this.editing.update((e) => (e ? { ...e, ...p } : e));
  }
  protected toggleService(id: string, on: boolean): void {
    this.editing.update((e) => {
      if (!e) return e;
      const services = on ? [...new Set([...e.def.services, id])] : e.def.services.filter((s) => s !== id);
      return { ...e, def: { ...e.def, services } };
    });
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const e = this.editing();
    if (!e) return;
    const options = e.options
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    const days = Number(e.alertDays);
    const def: FieldDef = {
      ...e.def,
      label: e.def.label.trim(),
      options: e.def.type === 'select' ? options : [],
      services: e.def.target === 'sale' && e.someServices ? e.def.services : [],
      alertDays: e.def.type === 'date' && e.alertOn ? days : null,
    };
    const problem = this.problem(def, e);
    if (problem) {
      this.error.set(problem);
      return;
    }
    const all = this.fields.all();
    const next = e.isNew ? [...all, def] : all.map((f) => (f.id === def.id ? def : f));
    await this.write(next, t(e.isNew ? 'fields.created' : 'fields.saved', { name: def.label }));
    if (!this.error()) {
      this.editing.set(null);
      this.focusLater(`edit-${def.id}`);
    }
  }

  private problem(def: FieldDef, e: Editing): string | null {
    if (!def.label) return t('fields.labelRequired');
    const same = this.fields.all().find((f) => f.id !== def.id && f.target === def.target && f.label.toLocaleLowerCase() === def.label.toLocaleLowerCase());
    if (same) return t('fields.labelTaken', { name: same.label });
    if (def.type === 'select' && !def.options.length) return t('fields.optionsRequired');
    if (def.options.length > MAX_OPTIONS) return t('fields.optionsMax', { n: MAX_OPTIONS });
    if (def.target === 'sale' && e.someServices && !def.services.length) return t('fields.servicesRequired');
    if (def.alertDays != null && (!Number.isInteger(def.alertDays) || def.alertDays < 0 || def.alertDays > MAX_ALERT_DAYS)) {
      return t('fields.alertRange', { max: MAX_ALERT_DAYS });
    }
    if (e.isNew && this.fields.all().length >= MAX_FIELDS) return t('fields.max', { n: MAX_FIELDS });
    return null;
  }

  /** Sube o baja un campo entre los de su mismo destino (el orden es el de la ficha). */
  protected async move(f: FieldDef, dir: -1 | 1): Promise<void> {
    const all = [...this.fields.all()];
    const peers = all.filter((x) => x.target === f.target && !x.archived);
    const at = peers.findIndex((x) => x.id === f.id);
    const other = peers[at + dir];
    if (!other) return;
    const i = all.findIndex((x) => x.id === f.id);
    const j = all.findIndex((x) => x.id === other.id);
    [all[i], all[j]] = [all[j], all[i]];
    await this.write(all, null);
    this.focusLater(`${dir < 0 ? 'up' : 'down'}-${f.id}`, `edit-${f.id}`);
  }

  protected async setArchived(f: FieldDef, archived: boolean): Promise<void> {
    const next = this.fields.all().map((x) => (x.id === f.id ? { ...x, archived } : x));
    await this.write(next, t(archived ? 'fields.archivedMsg' : 'fields.restoredMsg', { name: f.label }));
    this.focusLater(archived ? `restore-${f.id}` : `archive-${f.id}`);
  }

  protected canMove(f: FieldDef, dir: -1 | 1): boolean {
    const peers = this.fields.all().filter((x) => x.target === f.target && !x.archived);
    const at = peers.findIndex((x) => x.id === f.id);
    return at >= 0 && !!peers[at + dir];
  }

  private async write(list: FieldDef[], msg: string | null): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.fields.save(list);
      if (msg) this.toast.show(msg);
    } catch (err) {
      const m = firestoreErrorMessage(err);
      if (this.editing()) this.error.set(m);
      else this.toast.error(m);
    } finally {
      this.busy.set(false);
    }
  }

  /** Lleva el foco al primer id que exista (el botón usado puede haber desaparecido). */
  private focusLater(...ids: string[]): void {
    afterNextRender(
      () => {
        for (const id of ids) {
          const el = document.getElementById(id);
          if (el && !(el as HTMLButtonElement).disabled) {
            el.focus();
            return;
          }
        }
      },
      { injector: this.injector },
    );
  }
}
