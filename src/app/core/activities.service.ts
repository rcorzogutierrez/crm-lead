import { Service, inject } from '@angular/core';
import { DocumentData, doc, limit, orderBy, query, serverTimestamp, writeBatch } from 'firebase/firestore';
import { AuthService } from './auth.service';
import { DeletionsService } from './deletions.service';
import { FIRESTORE } from './firebase';
import { TenantService } from './tenant.service';
import { LiveQuery, liveQuery, toDate } from './firestore-utils';
import { Activity, ActivityType, Stage } from './models';
import { advancesOnContact, firstContactActivity } from './first-contact';

function mapActivity(id: string, d: DocumentData): Activity {
  return {
    id,
    type: d['type'] ?? 'note',
    body: d['body'] ?? '',
    createdBy: d['createdBy'] ?? '',
    createdAt: toDate(d['createdAt']),
    from: d['from'],
    to: d['to'],
    ...(d['result'] ? { result: d['result'] } : {}),
    ...(typeof d['personName'] === 'string' && d['personName'] ? { personName: d['personName'] } : {}),
  };
}

const CONTACT_TYPES: ActivityType[] = ['call', 'whatsapp', 'email', 'meeting'];
/** Lo que se registra a mano en la ficha y cuenta en Mi actividad. */
const LOGGED_TYPES: ActivityType[] = [...CONTACT_TYPES, 'note'];

/** Historial de interacciones de un lead. */
@Service()
export class ActivitiesService {
  private readonly db = inject(FIRESTORE);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly deletions = inject(DeletionsService);

  /** Escucha el historial de un lead; quien la abre la cierra con `stop()` (p. ej. en la limpieza de un effect). */
  watch(leadId: string, max = 200): LiveQuery<Activity> {
    return liveQuery(
      query(this.tenant.col('leads', leadId, 'activities'), orderBy('createdAt', 'desc'), limit(max)),
      mapActivity,
    );
  }

  /** Solo admin: borra una entrada del historial y la anota en el registro de borrados. */
  remove(leadId: string, activity: Activity, dealLabel: string): Promise<void> {
    const batch = writeBatch(this.db);
    batch.delete(this.tenant.doc('leads', leadId, 'activities', activity.id));
    this.deletions.record(batch, {
      kind: 'activity',
      refId: `${leadId}/${activity.id}`,
      label: dealLabel,
      detail: activity.body,
      snapshot: { leadId, ...activity },
    });
    return batch.commit();
  }

  /** Registra una interacción. Si es un contacto, actualiza la fecha de último contacto (en el mismo batch). */
  /**
   * Registra en el historial una llamada, mensaje, reunión o nota sin tarea previa, y deja su entrada
   * en el registro de la agenda (`agendaLog`, acción `logged`) para que cuente en Mi actividad.
   * `name`: el negocio ("Dany · Food Giant Market"), por si luego cambia.
   */
  async log(leadId: string, type: ActivityType, body: string, name: string, stage?: Stage): Promise<boolean> {
    const batch = writeBatch(this.db);
    batch.set(doc(this.tenant.col('leads', leadId, 'activities')), {
      type,
      body: body.trim(),
      createdBy: this.auth.uid(),
      createdAt: serverTimestamp(),
    });
    if (LOGGED_TYPES.includes(type)) {
      batch.set(doc(this.tenant.col('agendaLog')), {
        action: 'logged',
        followupId: '',
        leadId,
        name: name.slice(0, 300),
        channel: type,
        body: body.trim().slice(0, 300),
        from: serverTimestamp(),
        to: null,
        by: this.auth.uid(),
        at: serverTimestamp(),
      });
    }
    const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (CONTACT_TYPES.includes(type)) patch['lastContactAt'] = serverTimestamp();
    // Primer contacto: «Nuevo» pasa a «Contactado» en el mismo lote, con su entrada en el historial.
    const advance = advancesOnContact(stage, type);
    if (advance) {
      patch['stage'] = 'contacted';
      batch.set(doc(this.tenant.col('leads', leadId, 'activities')), firstContactActivity(this.auth.uid()));
    }
    batch.update(this.tenant.doc('leads', leadId), patch);
    await batch.commit();
    return advance;
  }
}
