import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideDynamicIcon } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import {
  IMPORT_FIELDS,
  customFromRow,
  customId,
  ImportField,
  MAX_IMPORT_ROWS,
  PhoneMode,
  PlannedRow,
  buildRows,
  cleanTable,
  guessFields,
  looksLikeHeader,
  missingKey,
  parseDelimited,
  planImport,
  rowMissing,
} from '../../core/contact-import';
import { ContactsService } from '../../core/contacts.service';
import { FieldsService } from '../../core/fields.service';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { I18nKey, t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { UnsavedChanges } from '../../core/unsaved-changes';
import { PhonePipe } from '../../shared/phone-pipe';

/** Lo que se ha leído del listado. */
interface Source {
  /** Nombre del archivo, o null si se pegó. */
  file: string | null;
  table: string[][];
}

/**
 * Cargar un listado de contactos: archivo Excel/CSV o filas pegadas → qué es cada columna →
 * revisar (nuevos, repetidos, sin nombre) y cargar. Los que no traen teléfono quedan
 * "por completar" y se trabajan en /contacts/complete.
 */
@Component({
  selector: 'app-contacts-import',
  imports: [PhonePipe, RouterLink, LucideDynamicIcon],
  templateUrl: './contacts-import.html',
})
export class ContactsImport {
  protected readonly auth = inject(AuthService);
  protected readonly members = inject(MembersService);
  private readonly contacts = inject(ContactsService);
  private readonly fieldDefs = inject(FieldsService);

  protected readonly t = t;
  protected readonly fieldOptions = IMPORT_FIELDS;
  /** Campos propios del contacto: una columna también puede ir a uno de ellos. */
  protected readonly customOptions = computed(() => this.fieldDefs.contact());
  protected readonly missingKey = missingKey;
  protected readonly rowMissing = rowMissing;

  protected readonly source = signal<Source | null>(null);
  protected readonly reading = signal(false);
  protected readonly readError = signal('');
  protected readonly pasted = signal('');
  protected readonly fields = signal<ImportField[]>([]);
  protected readonly hasHeader = signal(true);
  protected readonly owner = signal('');
  protected readonly showDuplicates = signal(false);
  protected readonly saving = signal(false);
  protected readonly progress = signal(0);
  protected readonly saveError = signal('');
  /** Resultado de la carga: cuántos entraron, cuántos quedan por completar y cuántos ya existían y se completaron. */
  protected readonly done = signal<{ n: number; toComplete: number; toCall: number; updated: number; nowToCall: number } | null>(null);
  /** Lo que se decidió de cada posible repetido, por número de fila. */
  protected readonly suspectChoices = signal<ReadonlyMap<number, 'same' | 'other'>>(new Map());
  /** Qué hacer con cada teléfono distinto, por número de fila (sin elegir: añadirlo si cabe). */
  protected readonly phoneChoices = signal<ReadonlyMap<number, PhoneMode>>(new Map());
  protected readonly phoneModes: readonly PhoneMode[] = ['add', 'replace', 'keep'];

  /** Columnas: título (o "Columna N") y un ejemplo de la primera fila con dato. */
  protected readonly columns = computed(() => {
    const table = this.source()?.table ?? [];
    const header = this.hasHeader() ? (table[0] ?? []) : [];
    const body = this.hasHeader() ? table.slice(1) : table;
    const width = table[0]?.length ?? 0;
    return Array.from({ length: width }, (_, i) => ({
      index: i,
      title: header[i] || t('import.columnN', { n: i + 1 }),
      example: body.find((r) => r[i])?.[i] ?? '',
    }));
  });

  protected readonly hasName = computed(() => this.fields().includes('business') || this.fields().includes('person'));

  /** Mientras se carga, el plan se congela: si no, cada fila cargada pasaría a "ya existe". */
  private readonly frozen = signal<PlannedRow[] | null>(null);
  protected readonly plan = computed<PlannedRow[]>(() => {
    const frozen = this.frozen();
    if (frozen) return frozen;
    const src = this.source();
    if (!src || !this.hasName()) return [];
    return planImport(buildRows(src.table, this.fields(), this.hasHeader()), this.contacts.contacts(), this.suspectChoices());
  });
  protected readonly toLoad = computed(() => this.plan().filter((p) => p.fate === 'ready' || p.fate === 'toComplete'));
  protected readonly counts = computed(() => {
    const c = { ready: 0, toComplete: 0, duplicate: 0, suspect: 0, empty: 0 };
    for (const p of this.plan()) c[p.fate]++;
    return c;
  });
  protected readonly duplicates = computed(() => this.plan().filter((p) => p.fate === 'duplicate'));
  /** Filas que se parecen a un contacto guardado: todas, también las ya decididas (para poder cambiar de idea). */
  protected readonly suspects = computed(() => {
    const src = this.source();
    if (!src || !this.hasName() || this.frozen()) return [];
    return planImport(buildRows(src.table, this.fields(), this.hasHeader()), this.contacts.contacts()).filter((p) => p.fate === 'suspect');
  });
  /** Posibles repetidos sin decidir: mientras haya alguno no se carga. */
  protected readonly undecided = computed(() => this.counts().suspect);
  /** Contactos que ya existían con otro teléfono: la persona elige qué hacer con el del listado. */
  protected readonly conflicts = computed(() => this.plan().filter((p) => p.phone?.kind === 'conflict'));
  /** Contactos que ya existían y que el listado completa (dirección o teléfono), con lo elegido. */
  protected readonly fills = computed(() =>
    this.plan().filter((p) => p.match && (p.fillAddress || (p.phone && this.phoneMode(p) !== 'keep'))),
  );
  protected readonly preview = computed(() => this.plan().slice(0, 8));
  /** Datos de campos propios que no se entienden (una fecha escrita de otra forma…) y se quedarán fuera. */
  protected readonly unreadable = computed(() =>
    this.toLoad().reduce((n, p) => n + customFromRow(p.row, this.customOptions()).skipped, 0),
  );
  protected readonly rowCount = computed(() => {
    const n = this.source()?.table.length ?? 0;
    return this.hasHeader() ? Math.max(0, n - 1) : n;
  });

  constructor() {
    this.owner.set(this.auth.uid());
    // Un listado leído y sin cargar no se pierde sin avisar.
    inject(UnsavedChanges).watch(() => !!this.source() && !this.done());
  }

  protected fieldLabel(f: ImportField): string {
    const id = customId(f);
    if (id) return this.fieldDefs.byId().get(id)?.label ?? id;
    return t(`import.field.${f}` as I18nKey);
  }

  protected async pickFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.readError.set('');
    const name = file.name.toLowerCase();
    if (!/\.(xlsx|csv|txt|tsv)$/.test(name)) {
      this.readError.set(t('import.badType'));
      return;
    }
    this.reading.set(true);
    try {
      let table: string[][];
      if (name.endsWith('.xlsx')) {
        // La lectura de Excel se carga solo cuando hace falta.
        const { readSheet } = await import('read-excel-file/browser');
        table = cleanTable(await readSheet(file));
      } else {
        table = parseDelimited(await file.text());
      }
      this.use({ file: file.name, table });
    } catch (err) {
      console.error(err);
      this.readError.set(t('import.readError'));
    } finally {
      this.reading.set(false);
    }
  }

  protected usePaste(): void {
    this.readError.set('');
    this.use({ file: null, table: parseDelimited(this.pasted()) });
  }

  private use(src: Source): void {
    if (!src.table.length) {
      this.readError.set(t('import.noRows'));
      return;
    }
    if (src.table.length > MAX_IMPORT_ROWS + 1) {
      this.readError.set(t('import.tooMany', { n: src.table.length, max: MAX_IMPORT_ROWS }));
      return;
    }
    const header = looksLikeHeader(src.table[0]);
    this.hasHeader.set(header);
    // Sin títulos, la primera columna suele ser el nombre.
    this.fields.set(header ? guessFields(src.table[0], this.customOptions()) : src.table[0].map((_, i) => (i === 0 ? 'business' : 'skip')));
    this.source.set(src);
    this.showDuplicates.set(false);
    this.suspectChoices.set(new Map());
    this.phoneChoices.set(new Map());
    this.saveError.set('');
  }

  protected reset(): void {
    this.source.set(null);
    this.frozen.set(null);
    this.pasted.set('');
    this.fields.set([]);
    this.done.set(null);
    this.readError.set('');
    this.suspectChoices.set(new Map());
    this.phoneChoices.set(new Map());
  }

  protected reasonKey(p: PlannedRow): I18nKey {
    return `import.suspectReason.${p.suspect ?? 'sameName'}`;
  }

  protected modeKey(m: PhoneMode): I18nKey {
    return `import.phone.${m}`;
  }

  protected suspectChoice(line: number): 'same' | 'other' | undefined {
    return this.suspectChoices().get(line);
  }

  protected chooseSuspect(line: number, choice: 'same' | 'other'): void {
    this.suspectChoices.update((m) => new Map(m).set(line, choice));
  }

  /** Lo mismo para todos los posibles repetidos. */
  protected chooseAllSuspects(choice: 'same' | 'other'): void {
    this.suspectChoices.set(new Map(this.suspects().map((p) => [p.row.line, choice])));
  }

  /** Qué se hace con el teléfono de la fila: lo elegido o, si no, añadirlo (o dejarlo si ya no cabe). */
  protected phoneMode(p: PlannedRow): PhoneMode | 'fill' {
    if (p.phone?.kind === 'fill') return 'fill';
    const mode = this.phoneChoices().get(p.row.line) ?? 'add';
    return mode === 'add' && !p.phone?.canAdd ? 'keep' : mode;
  }

  protected choosePhone(line: number, mode: PhoneMode): void {
    this.phoneChoices.update((m) => new Map(m).set(line, mode));
  }

  /** Lo mismo para todos los teléfonos distintos (`add` donde no cabe queda en dejarlo). */
  protected chooseAllPhones(mode: PhoneMode): void {
    this.phoneChoices.set(new Map(this.conflicts().map((p) => [p.row.line, mode])));
  }

  /** El modo común de todos los teléfonos distintos, o null si no coinciden. */
  protected readonly allPhonesMode = computed<PhoneMode | null>(() => {
    const modes = new Set(this.conflicts().map((p) => this.phoneMode(p)));
    return modes.size === 1 ? ([...modes][0] as PhoneMode) : null;
  });

  protected setField(index: number, value: string): void {
    this.fields.update((f) => f.map((x, i) => (i === index ? (value as ImportField) : x)));
  }

  /** `onlyFill`: solo completar los que ya existen, sin cargar los nuevos. */
  protected async load(onlyFill = false): Promise<void> {
    if (this.undecided()) return;
    const rows = onlyFill ? [] : this.toLoad().map((p) => p.row);
    const byId = new Map(this.contacts.contacts().map((c) => [c.id, c]));
    const fills = this.fills().flatMap((p) => {
      const contact = byId.get(p.match!.id);
      if (!contact) return [];
      const mode = this.phoneMode(p);
      return [{ contact, address: p.fillAddress, phone: p.phone && mode !== 'keep' ? { number: p.phone.incoming, mode } : undefined }];
    });
    if (!rows.length && !fills.length) return;
    // Se cuenta antes: al cargar, las filas pasan a ser contactos que "ya existen".
    const { toComplete, ready: toCall } = onlyFill ? { toComplete: 0, ready: 0 } : this.counts();
    this.frozen.set(this.plan());
    this.saving.set(true);
    this.saveError.set('');
    this.progress.set(0);
    try {
      const n = rows.length ? await this.contacts.importRows(rows, this.owner(), (d) => this.progress.set(d), this.customOptions()) : 0;
      const { updated, toCall: nowToCall } = fills.length ? await this.contacts.updateFromList(fills) : { updated: 0, toCall: 0 };
      this.done.set({ n, toComplete, toCall, updated, nowToCall });
    } catch (err) {
      // Lo que llegó a cargarse sale ya como "ya existe": se puede volver a intentar sin duplicar.
      this.frozen.set(null);
      this.saveError.set(firestoreErrorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
