import { Signal, signal } from '@angular/core';
import { DocumentData, DocumentReference, Query, Timestamp, onSnapshot } from 'firebase/firestore';
import { t } from './i18n/i18n';

/** Convierte un Timestamp de Firestore (o null) a Date. */
export function toDate(value: unknown): Date | null {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return null;
}

/**
 * Empresa de un documento de una consulta de grupo (`tenants/{t}/<colección>/{id}`). Las
 * consultas de grupo también devuelven los datos de la raíz anteriores a la multiempresa
 * (`members/{uid}`, `leads/{id}`…): esos no son de ninguna empresa y dan ''.
 */
export function tenantOf(ref: DocumentReference): string {
  const owner = ref.parent.parent;
  return owner?.parent.id === 'tenants' && !owner.parent.parent ? owner.id : '';
}
export interface LiveQuery<T> {
  data: Signal<T[]>;
  loading: Signal<boolean>;
  error: Signal<string | null>;
  stop: () => void;
}

/**
 * Escucha una consulta en tiempo real y la expone como signals. Se cierra con `stop()`.
 * `map` recibe también la referencia del documento (en una consulta de grupo, su ruta dice de qué empresa es).
 */
export function liveQuery<T>(
  query: Query<DocumentData>,
  map: (id: string, data: DocumentData, ref: DocumentReference) => T,
): LiveQuery<T> {
  const data = signal<T[]>([]);
  const loading = signal(true);
  const error = signal<string | null>(null);
  const stop = onSnapshot(
    query,
    { includeMetadataChanges: false },
    (snap) => {
      data.set(snap.docs.map((d) => map(d.id, d.data({ serverTimestamps: 'estimate' }), d.ref)));
      loading.set(false);
      error.set(null);
    },
    (err) => {
      console.error(err);
      error.set(firestoreErrorMessage(err));
      loading.set(false);
    },
  );
  return { data: data.asReadonly(), loading: loading.asReadonly(), error: error.asReadonly(), stop };
}

export function firestoreErrorMessage(err: unknown): string {
  const code = (err as { code?: string })?.code ?? '';
  switch (code) {
    case 'permission-denied':
      return t('db.permission');
    case 'unavailable':
      return t('db.offline');
    // Falta un índice o se está construyendo (minutos después de publicar uno nuevo): para quien
    // usa la app es lo mismo, algo que se está preparando. El detalle técnico queda en la consola.
    case 'failed-precondition':
      console.warn(err);
      return t('db.index');
    default:
      return t('db.generic');
  }
}
