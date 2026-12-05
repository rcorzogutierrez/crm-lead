import { addDays } from './dates';
import { Lead, MemberRole, isClosed, wonDate } from './models';

/**
 * Cálculos del panel de la plataforma (/platform). Funciones puras sobre lo que el super-admin
 * escucha de todas las empresas a la vez (consultas de grupo), así se prueban sin Firestore.
 */

/** Negocio visto desde la plataforma: el de siempre más la empresa a la que pertenece. */
export type PlatformLead = Lead & { tenantId: string };

export interface PlatformMember {
  tenantId: string;
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  role: MemberRole;
  active: boolean;
}

export interface PlatformInvite {
  tenantId: string;
  email: string;
  role: MemberRole;
}

export interface PlatformSession {
  tenantId: string;
  uid: string;
  signInAt: Date | null;
}

/** Cifras de una empresa para la pestaña Empresas. */
export interface TenantStats {
  /** Miembros con acceso. */
  members: number;
  open: number;
  /** Abiertos sin próxima acción. */
  noNext: number;
  /** Abiertos con la próxima acción vencida. */
  overdue: number;
  /** Ventas ganadas en los últimos 30 días (número y suma). */
  wonCount30: number;
  won30: number;
  /** Negocios que entraron por la web en los últimos 7 días. */
  web7: number;
  /** Último movimiento en cualquier negocio (alta, cambio o contacto). */
  lastActivity: Date | null;
}

export function emptyStats(): TenantStats {
  return { members: 0, open: 0, noNext: 0, overdue: 0, wonCount30: 0, won30: 0, web7: 0, lastActivity: null };
}

function latest(...dates: (Date | null)[]): Date | null {
  let best: Date | null = null;
  for (const d of dates) if (d && (!best || d > best)) best = d;
  return best;
}

/** Cifras de cada empresa (las que no tienen negocios ni miembros no aparecen: usar `emptyStats`). */
export function tenantStats(leads: readonly PlatformLead[], members: readonly PlatformMember[], now: Date): Map<string, TenantStats> {
  const out = new Map<string, TenantStats>();
  const get = (id: string) => {
    let s = out.get(id);
    if (!s) out.set(id, (s = emptyStats()));
    return s;
  };
  const month = addDays(now, -30);
  const week = addDays(now, -7);
  for (const m of members) if (m.active) get(m.tenantId).members++;
  for (const l of leads) {
    const s = get(l.tenantId);
    s.lastActivity = latest(s.lastActivity, l.createdAt, l.updatedAt, l.lastContactAt);
    if (l.source === 'web' && l.createdAt && l.createdAt >= week) s.web7++;
    if (l.stage === 'won') {
      const won = wonDate(l);
      if (won && won >= month && won <= now) {
        s.wonCount30++;
        s.won30 += l.value;
      }
    }
    if (isClosed(l.stage)) continue;
    s.open++;
    if (!l.nextFollowUpAt) s.noNext++;
    else if (l.nextFollowUpAt < now) s.overdue++;
  }
  return out;
}

/** Una persona en una empresa: miembro (con o sin acceso) o invitación sin usar. */
export interface Membership {
  tenantId: string;
  role: MemberRole;
  /** Con acceso. Una invitación no lo tiene todavía. */
  active: boolean;
  invited: boolean;
}

/** Fila del directorio de usuarios: una persona con todas sus empresas. */
export interface Person {
  /** uid si ya entró alguna vez; si solo está invitada, `invite:<email>`. */
  key: string;
  uid: string | null;
  name: string;
  email: string;
  photoURL: string | null;
  memberships: Membership[];
  lastSignIn: Date | null;
}

/**
 * Agrupa miembros e invitaciones de todas las empresas por persona. Una invitación pendiente
 * se suma a la persona con ese email (si ya está en otra empresa); si no, es una fila propia.
 */
export function directory(
  members: readonly PlatformMember[],
  invites: readonly PlatformInvite[],
  sessions: readonly PlatformSession[],
): Person[] {
  const byKey = new Map<string, Person>();
  const byEmail = new Map<string, Person>();
  for (const m of members) {
    let p = byKey.get(m.uid);
    if (!p) {
      p = { key: m.uid, uid: m.uid, name: m.displayName, email: m.email, photoURL: m.photoURL, memberships: [], lastSignIn: null };
      byKey.set(m.uid, p);
      byEmail.set(m.email.toLowerCase(), p);
    }
    if (!p.name) p.name = m.displayName;
    if (!p.photoURL) p.photoURL = m.photoURL;
    p.memberships.push({ tenantId: m.tenantId, role: m.role, active: m.active, invited: false });
  }
  for (const i of invites) {
    const email = i.email.toLowerCase();
    let p = byEmail.get(email);
    if (p?.memberships.some((x) => x.tenantId === i.tenantId)) continue;
    if (!p) {
      p = { key: `invite:${email}`, uid: null, name: '', email, photoURL: null, memberships: [], lastSignIn: null };
      byKey.set(p.key, p);
      byEmail.set(email, p);
    }
    p.memberships.push({ tenantId: i.tenantId, role: i.role, active: false, invited: true });
  }
  for (const s of sessions) {
    const p = byKey.get(s.uid);
    if (p) p.lastSignIn = latest(p.lastSignIn, s.signInAt);
  }
  return [...byKey.values()].sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}
