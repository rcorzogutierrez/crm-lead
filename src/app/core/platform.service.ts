import { Service, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { AuthService } from './auth.service';
import { FIRESTORE } from './firebase';
import { LiveQuery, liveQuery, tenantOf, toDate } from './firestore-utils';
import { mapLead } from './leads.service';
import { NewSite, SiteKey, cleanDomain, mapSite, randomSecret, sha256Hex, siteDetail, siteSnapshot } from './sites.service';
import { plainSnapshot } from './deletions.service';
import { MemberRole } from './models';
import { PlatformInvite, PlatformLead, PlatformMember, PlatformSession, PlatformSite } from './platform-stats';

/** Dónde entran como negocios las solicitudes de la landing y del login. */
export interface SalesTarget {
  tenantId: string;
  keyId: string;
}

/** Solo lo que pertenece a una empresa (descarta la raíz antigua). */
function inTenant<T extends { tenantId: string }>(rows: T[]): T[] {
  return rows.filter((r) => r.tenantId);
}

interface PlatformQueries {
  tenants: LiveQuery<Tenant>;
  members: LiveQuery<PlatformMember>;
  invites: LiveQuery<PlatformInvite>;
  sessions: LiveQuery<PlatformSession>;
  leads: LiveQuery<PlatformLead>;
  sites: LiveQuery<PlatformSite>;
}

/** Empresa (tenant) vista desde la plataforma. */
export interface Tenant {
  id: string;
  name: string;
  active: boolean;
  createdAt: Date | null;
}

/** Quién administra una empresa: sus admins y las invitaciones de admin aún sin usar. */
export interface TenantAdmins {
  admins: { name: string; email: string; active: boolean }[];
  invites: string[];
  members: number;
}

/**
 * Panel del super-admin de la plataforma: crea empresas, invita a su primer admin, las suspende
 * o reactiva, y ve en vivo el equipo, las entradas y los negocios de todas (consultas de grupo).
 * Solo escribe el rol y el acceso de un miembro; contactos, agenda y facturas no los lee.
 * Pocas empresas con equipos pequeños caben en memoria; si crecen, contar en el servidor.
 */
@Service()
export class PlatformService {
  private readonly db = inject(FIRESTORE);
  private readonly auth = inject(AuthService);
  private readonly current = signal<PlatformQueries | null>(null);

  readonly tenants = () => this.current()?.tenants.data() ?? [];
  readonly loading = () => this.current()?.tenants.loading() ?? true;
  readonly error = () => this.current()?.tenants.error() ?? null;

  readonly members = computed(() => inTenant(this.current()?.members.data() ?? []));
  readonly invites = computed(() => inTenant(this.current()?.invites.data() ?? []));
  readonly sessions = computed(() => inTenant(this.current()?.sessions.data() ?? []));
  readonly leads = computed(() => inTenant(this.current()?.leads.data() ?? []));
  /** Sitios web conectados de todas las empresas (para la puesta en marcha). */
  readonly sites = computed(() => inTenant(this.current()?.sites.data() ?? []));
  readonly sitesLoading = () => this.current()?.sites.loading() ?? true;
  /** El equipo (miembros e invitaciones) aún no ha llegado. */
  readonly teamLoading = () => {
    const q = this.current();
    return !q || q.members.loading() || q.invites.loading() || q.sessions.loading();
  };
  readonly teamError = () => {
    const q = this.current();
    return q?.members.error() ?? q?.invites.error() ?? q?.sessions.error() ?? null;
  };
  readonly leadsLoading = () => this.current()?.leads.loading() ?? true;
  readonly leadsError = () => this.current()?.leads.error() ?? null;

  private readonly _sales = signal<SalesTarget | null>(null);
  /**
   * Empresa y sitio donde entran como negocios las solicitudes de la landing y del login
   * (`platformMeta/sales`, lo lee la función `accessRequest`). null: aún no se eligió.
   */
  readonly sales = this._sales.asReadonly();

  readonly tenantName = computed(() => new Map(this.tenants().map((c) => [c.id, c.name])));
  /** Nombre de un miembro en su empresa (para el responsable de un negocio). */
  readonly memberName = computed(() => new Map(this.members().map((m) => [`${m.tenantId}/${m.uid}`, m.displayName || m.email])));

  /** Quién administra cada empresa: sus admins y las invitaciones de admin aún sin usar. */
  readonly admins = computed<Record<string, TenantAdmins>>(() => {
    if (this.teamLoading()) return {};
    const out: Record<string, TenantAdmins> = {};
    const entry = (id: string) => (out[id] ??= { admins: [], invites: [], members: 0 });
    for (const c of this.tenants()) entry(c.id);
    for (const m of this.members()) {
      const e = entry(m.tenantId);
      if (m.active) e.members++;
      if (m.role === 'admin') e.admins.push({ name: m.displayName, email: m.email, active: m.active });
    }
    for (const i of this.invites()) if (i.role === 'admin') entry(i.tenantId).invites.push(i.email);
    return out;
  });

  constructor() {
    effect((onCleanup) => {
      if (!this.auth.platformAdmin()) {
        this.current.set(null);
        return;
      }
      const q = untracked<PlatformQueries>(() => ({
        tenants: liveQuery(query(collection(this.db, 'tenants'), orderBy('name')), (id, d) => ({
          id,
          name: d['name'] ?? '',
          active: d['active'] === true,
          createdAt: toDate(d['createdAt']),
        })),
        members: liveQuery(collectionGroup(this.db, 'members'), (id, d, ref) => ({
          tenantId: tenantOf(ref),
          uid: id,
          email: d['email'] ?? '',
          displayName: d['displayName'] ?? '',
          photoURL: d['photoURL'] ?? null,
          role: d['role'] === 'admin' ? 'admin' : 'member',
          active: d['active'] === true,
          platform: d['platform'] === true,
        })),
        invites: liveQuery(collectionGroup(this.db, 'invites'), (id, d, ref) => ({
          tenantId: tenantOf(ref),
          email: d['email'] ?? id,
          role: d['role'] === 'admin' ? 'admin' : 'member',
        })),
        sessions: liveQuery(collectionGroup(this.db, 'sessions'), (id, d, ref) => ({
          tenantId: tenantOf(ref),
          uid: id,
          signInAt: toDate(d['signInAt']),
        })),
        leads: liveQuery(collectionGroup(this.db, 'leads'), (id, d, ref) => ({ ...mapLead(id, d), tenantId: tenantOf(ref) })),
        sites: liveQuery(collectionGroup(this.db, 'intakeKeys'), (id, d, ref) => ({
          tenantId: tenantOf(ref),
          id,
          active: d['active'] === true,
          receivedCount: typeof d['receivedCount'] === 'number' ? d['receivedCount'] : 0,
        })),
      }));
      this.current.set(q);
      const stopSales = onSnapshot(
        doc(this.db, 'platformMeta', 'sales'),
        (snap) => {
          const tenantId = snap.get('tenantId');
          const keyId = snap.get('keyId');
          this._sales.set(typeof tenantId === 'string' && typeof keyId === 'string' && tenantId && keyId ? { tenantId, keyId } : null);
        },
        (err) => console.error(err),
      );
      onCleanup(() => {
        Object.values(q).forEach((x) => x.stop());
        stopSales();
        this._sales.set(null);
      });
    });
  }

  /** Crea la empresa e invita a su primer admin en el mismo lote. */
  async create(name: string, adminEmail: string): Promise<string> {
    const ref = doc(collection(this.db, 'tenants'));
    const email = adminEmail.trim().toLowerCase();
    const batch = writeBatch(this.db);
    batch.set(ref, { name: name.trim(), active: true, createdBy: this.auth.uid(), createdAt: serverTimestamp() });
    batch.set(doc(this.db, 'tenants', ref.id, 'invites', email), {
      email,
      role: 'admin',
      invitedBy: this.auth.uid(),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
    return ref.id;
  }

  /** Invita a otro admin a una empresa (por ejemplo, si el primero no llegó a entrar). */
  async inviteAdmin(tenantId: string, adminEmail: string): Promise<void> {
    const email = adminEmail.trim().toLowerCase();
    await setDoc(doc(this.db, 'tenants', tenantId, 'invites', email), {
      email,
      role: 'admin',
      invitedBy: this.auth.uid(),
      createdAt: serverTimestamp(),
    });
  }

  /** Suspende (nadie de la empresa entra) o reactiva una empresa. Sus datos no se tocan. */
  setActive(tenantId: string, active: boolean): Promise<void> {
    return updateDoc(doc(this.db, 'tenants', tenantId), { active, updatedAt: serverTimestamp() });
  }

  /** Borra un sitio ya desactivado de esa empresa, con su entrada en el Registro de la empresa. */
  async deleteSite(tenantId: string, s: SiteKey): Promise<void> {
    const user = this.auth.user();
    const batch = writeBatch(this.db);
    batch.delete(doc(this.db, 'tenants', tenantId, 'intakeKeys', s.id));
    batch.set(doc(collection(this.db, 'tenants', tenantId, 'deletions')), {
      kind: 'site',
      refId: s.id,
      label: s.name.slice(0, 300),
      detail: siteDetail(s).slice(0, 1000),
      snapshot: plainSnapshot(siteSnapshot(s)),
      by: this.auth.uid(),
      byName: (user?.displayName || user?.email || '').slice(0, 200),
      at: serverTimestamp(),
    });
    await batch.commit();
  }

  /** Sitios web de una empresa (claves de `/api/intake`), en vivo. Se cierra con `stop()`. */
  watchSites(tenantId: string): LiveQuery<SiteKey> {
    return liveQuery(query(collection(this.db, 'tenants', tenantId, 'intakeKeys'), orderBy('createdAt', 'asc')), mapSite);
  }

  /**
   * Crea la clave de un sitio de esa empresa y devuelve el token completo (igual que el admin en
   * Ajustes → Sitios web). Es la única vez que existe el secreto: solo se guarda su hash.
   */
  async createSite(tenantId: string, input: NewSite): Promise<string> {
    const ref = doc(collection(this.db, 'tenants', tenantId, 'intakeKeys'));
    const secret = randomSecret();
    await setDoc(ref, {
      name: input.name.trim(),
      domain: cleanDomain(input.domain),
      assigneeId: input.assigneeId,
      active: true,
      secretHash: await sha256Hex(secret),
      createdBy: this.auth.uid(),
      createdAt: serverTimestamp(),
    });
    return `${tenantId}.${ref.id}.${secret}`;
  }

  updateSite(tenantId: string, id: string, patch: { assigneeId?: string; active?: boolean }): Promise<void> {
    return updateDoc(doc(this.db, 'tenants', tenantId, 'intakeKeys', id), { ...patch, updatedAt: serverTimestamp() });
  }

  /** Elige el sitio de esa empresa por el que entran las solicitudes de CRM Lead (landing y login). */
  setSales(tenantId: string, keyId: string): Promise<void> {
    return setDoc(doc(this.db, 'platformMeta', 'sales'), { tenantId, keyId, updatedAt: serverTimestamp(), updatedBy: this.auth.uid() });
  }

  /** Deja de meter las solicitudes en una empresa: vuelven a quedarse en Avisos. */
  clearSales(): Promise<void> {
    return deleteDoc(doc(this.db, 'platformMeta', 'sales'));
  }

  /** Cambia el rol o el acceso de un miembro de una empresa (nunca el propio: lo impiden las reglas). */
  updateMember(tenantId: string, uid: string, patch: { role?: MemberRole; active?: boolean }): Promise<void> {
    return updateDoc(doc(this.db, 'tenants', tenantId, 'members', uid), patch);
  }
}
