import { Service, computed, effect, inject, signal, untracked } from '@angular/core';
import { collectionGroup, doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { AuthService } from './auth.service';
import { Clock } from './clock.service';
import { FIRESTORE } from './firebase';
import { LiveQuery, liveQuery, tenantOf, toDate } from './firestore-utils';
import { mapLead } from './leads.service';
import { inboxItems, unreadCount } from './platform-inbox';
import { PlatformLead } from './platform-stats';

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

  /** Última vez que abrió sus avisos (`null` = nunca, o aún no ha llegado). */
  readonly seenAt = signal<Date | null>(null);
  private readonly seenLoaded = signal(false);

  readonly loading = computed(() => (this.leadsQuery()?.loading() ?? true) || !this.seenLoaded());
  readonly error = () => this.leadsQuery()?.error() ?? null;

  /** Solo lo de alguna empresa (las consultas de grupo también traen la raíz antigua). */
  private readonly leads = computed(() => (this.leadsQuery()?.data() ?? []).filter((l) => l.tenantId));
  readonly items = computed(() => inboxItems(this.leads(), this.auth.uid(), this.seenAt(), this.clock.now()));
  /** Cuántos llegaron desde su última visita; 0 mientras carga, para no parpadear. */
  readonly unread = computed(() => (this.loading() ? 0 : unreadCount(this.items())));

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
        this.leadsQuery.set(null);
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
}
