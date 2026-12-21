import { Service, computed, effect, inject, signal } from '@angular/core';
import { onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { AuthService } from './auth.service';
import { FieldDef, FieldTarget, fieldToDoc, fieldsFor, mapFieldDefs } from './custom-fields';
import { firestoreErrorMessage } from './firestore-utils';
import { TenantService } from './tenant.service';

/**
 * Campos personalizados de la empresa activa (`meta/fields`). Todo el equipo los lee para
 * pedirlos y mostrarlos; solo un admin los cambia (lo garantizan las reglas). Es un solo
 * documento con la lista en orden: el orden de la lista es el de la ficha y los formularios.
 */
@Service()
export class FieldsService {
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);

  private readonly _defs = signal<FieldDef[]>([]);
  private readonly _loading = signal(true);
  private readonly _error = signal<string | null>(null);

  /** Todos, archivados incluidos (Ajustes los muestra; lo anotado en ellos se conserva). */
  readonly all = this._defs.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();
  readonly byId = computed(() => new Map(this._defs().map((f) => [f.id, f])));
  /** Vigentes del contacto. */
  readonly contact = computed(() => fieldsFor(this._defs(), 'contact'));
  /** Vigentes de la venta, en cualquier servicio. */
  readonly sale = computed(() => fieldsFor(this._defs(), 'sale'));

  constructor() {
    effect((onCleanup) => {
      if (this.auth.status() !== 'member') return;
      this._loading.set(true);
      const stop = onSnapshot(
        this.tenant.doc('meta', 'fields'),
        (snap) => {
          this._defs.set(mapFieldDefs(snap.data()?.['fields']));
          this._error.set(null);
          this._loading.set(false);
        },
        (err) => {
          console.error(err);
          this._error.set(firestoreErrorMessage(err));
          this._loading.set(false);
        },
      );
      onCleanup(() => {
        stop();
        this._defs.set([]);
      });
    });
  }

  /** Campos vigentes de un destino; para la venta, los que tocan a estos servicios. */
  for(target: FieldTarget, serviceIds?: readonly string[]): FieldDef[] {
    return fieldsFor(this._defs(), target, serviceIds);
  }

  /** Solo admin: guarda la lista entera (crear, editar, ordenar y archivar son la misma escritura). */
  save(list: readonly FieldDef[]): Promise<void> {
    return setDoc(this.tenant.doc('meta', 'fields'), {
      fields: list.map(fieldToDoc),
      updatedAt: serverTimestamp(),
      updatedBy: this.auth.uid(),
    });
  }
}
