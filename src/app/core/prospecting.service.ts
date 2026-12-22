import { Service, inject } from '@angular/core';
import { DocumentData, Timestamp, WriteBatch, doc, getDocs, orderBy, query, serverTimestamp, where } from 'firebase/firestore';
import { AuthService } from './auth.service';
import { toDate } from './firestore-utils';
import { Contact, ProspectAction, ProspectEntry } from './models';
import { TenantService } from './tenant.service';

function mapEntry(id: string, d: DocumentData): ProspectEntry {
  return {
    id,
    contactId: d['contactId'] ?? '',
    name: d['name'] ?? '',
    action: d['action'],
    by: d['by'] ?? '',
    at: toDate(d['at']),
  };
}

/**
 * Registro de lo que se hace en las colas de un listado (Por completar y Por llamar). Cada
 * entrada se escribe en el mismo lote que el cambio del contacto; nadie la edita ni la borra.
 * Un vendedor solo lee las suyas; el admin, las de todos.
 */
@Service()
export class ProspectingService {
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);

  /** Añade al lote la entrada de `action` sobre el contacto, a nombre de quien está dentro. */
  log(batch: WriteBatch, contact: Contact, action: ProspectAction): void {
    batch.set(doc(this.tenant.col('prospecting')), {
      contactId: contact.id,
      name: (contact.company || contact.name).slice(0, 300),
      action,
      by: this.auth.uid(),
      at: serverTimestamp(),
    });
  }

  /** Entradas en [start, end): las de `by`, o las de todo el equipo con null (solo admin). Índice (by, at). */
  async between(by: string | null, start: Date, end: Date): Promise<ProspectEntry[]> {
    const range = [where('at', '>=', Timestamp.fromDate(start)), where('at', '<', Timestamp.fromDate(end))];
    const snap = await getDocs(
      query(this.tenant.col('prospecting'), ...(by ? [where('by', '==', by)] : []), ...range, orderBy('at', 'asc')),
    );
    return snap.docs.map((d) => mapEntry(d.id, d.data()));
  }
}
