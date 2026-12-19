import { Service, computed, effect, inject, signal, untracked } from '@angular/core';
import { collection, collectionGroup, deleteField, doc, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { AuthService } from './auth.service';
import { Clock } from './clock.service';
import { FIRESTORE } from './firebase';
import { LiveQuery, liveQuery, tenantOf, toDate } from './firestore-utils';
import { mapLead } from './leads.service';
import { inboxItems, unreadCount } from './platform-inbox';
import { PlatformLead } from './platform-stats';

/** "Solicitar acceso" del login, pendiente de respuesta (`accessRequests`, la escribe la función). */
export interface AccessRequest {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  message: string;
  lang: 'es' | 'en';
  /** Veces que lo pidió con ese email. */
  count: number;
  lastAt: Date | null;
}

function mapRequest(id: string, d: Record<string, unknown>): AccessRequest {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    id,
    name: str(d['name']),
    company: str(d['company']),
    email: str(d['email']),
    phone: str(d['phone']),
    message: str(d['message']),
    lang: d['lang'] === 'en' ? 'en' : 'es',
    count: typeof d['count'] === 'number' ? d['count'] : 1,
    lastAt: toDate(d['lastAt']),
  };
}

/**
 * Avisos del super-admin: los negocios nuevos de todas las empresas (`core/platform-inbox.ts`),
 * con el número de los que aún no vio en el riel, la barra móvil y la barra de /platform.
 * Hasta cuándo los vio se guarda en su `platformAdmins/{uid}` (`inboxSeenAt`), así vale en
 * todos sus dispositivos. Para quien no es super-admin no hay nada.
 *
 * Escucha los negocios por su cuenta (la misma consulta de grupo que el panel, que Firestore
 * comparte) para no cargar todo `PlatformService` en el riel.
 */
@Service()
export class InboxService {
  private readonly db = inject(FIRESTORE);
  private readonly auth = inject(AuthService);
  private readonly clock = inject(Clock);
  private readonly leadsQuery = signal<LiveQuery<PlatformLead> | null>(null);
  private readonly requestsQuery = signal<LiveQuery<AccessRequest> | null>(null);

  /** Solicitudes de acceso sin atender, la más reciente primero. */
  readonly requests = computed(() =>
    [...(this.requestsQuery()?.data() ?? [])].sort((a, b) => (b.lastAt?.getTime() ?? 0) - (a.lastAt?.getTime() ?? 0)),
  );
  readonly requestsError = () => this.requestsQuery()?.error() ?? null;

  /** Última vez que abrió sus avisos (`null` = nunca, o aún no ha llegado). */
  readonly seenAt = signal<Date | null>(null);
  private readonly seenLoaded = signal(false);

  readonly loading = computed(() => (this.leadsQuery()?.loading() ?? true) || !this.seenLoaded());
  readonly error = () => this.leadsQuery()?.error() ?? null;

  /** Solo lo de alguna empresa (las consultas de grupo también traen la raíz antigua). */
  private readonly leads = computed(() => (this.leadsQuery()?.data() ?? []).filter((l) => l.tenantId));
  readonly items = computed(() => inboxItems(this.leads(), this.auth.uid(), this.seenAt(), this.clock.now()));
  /**
   * Lo que espera por él: negocios que llegaron desde su última visita más las solicitudes de
   * acceso sin atender (esas cuentan hasta que las atiende). 0 mientras carga, para no parpadear.
   */
  readonly unread = computed(() => (this.loading() ? 0 : unreadCount(this.items()) + this.requests().length));

  constructor() {
    effect((onCleanup) => {
      const uid = this.auth.uid();
      this.seenAt.set(null);
      this.seenLoaded.set(false);
      if (!uid || !this.auth.platformAdmin()) return;
      const leads = untracked(() =>
        liveQuery(collectionGroup(this.db, 'leads'), (id, d, ref) => ({ ...mapLead(id, d), tenantId: tenantOf(ref) })),
      );
      this.leadsQuery.set(leads);
      const requests = untracked(() =>
        liveQuery(query(collection(this.db, 'accessRequests'), where('status', '==', 'new')), (id, d) => mapRequest(id, d)),
      );
      this.requestsQuery.set(requests);
      const stop = onSnapshot(
        doc(this.db, 'platformAdmins', uid),
        (snap) => {
          this.seenAt.set(toDate(snap.data({ serverTimestamps: 'estimate' })?.['inboxSeenAt']));
          this.seenLoaded.set(true);
        },
        () => this.seenLoaded.set(true),
      );
      onCleanup(() => {
        stop();
        leads.stop();
        requests.stop();
        this.leadsQuery.set(null);
        this.requestsQuery.set(null);
      });
    });
  }

  /** Los da por vistos ahora (al abrir la página de avisos). */
  async markSeen(): Promise<void> {
    const uid = this.auth.uid();
    if (!uid || !this.auth.platformAdmin()) return;
    this.seenAt.set(new Date());
    await updateDoc(doc(this.db, 'platformAdmins', uid), { inboxSeenAt: serverTimestamp() }).catch((err) => console.error(err));
  }

  /** Marca atendida una solicitud de acceso (sale de la lista y del número). */
  async markHandled(id: string): Promise<void> {
    const uid = this.auth.uid();
    if (!uid) return;
    await updateDoc(doc(this.db, 'accessRequests', id), { status: 'done', handledAt: serverTimestamp(), handledBy: uid });
  }

  /** Deshace "Atendida": vuelve a estar pendiente. */
  async reopen(id: string): Promise<void> {
    await updateDoc(doc(this.db, 'accessRequests', id), { status: 'new', handledAt: deleteField(), handledBy: deleteField() });
  }
}
