import { Service, inject } from '@angular/core';
import { DocumentData, doc, orderBy, query, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { DeletionsService } from './deletions.service';
import { FIRESTORE } from './firebase';
import { t } from './i18n/i18n';
import { AuthService } from './auth.service';
import { toDate } from './firestore-utils';
import { TenantService } from './tenant.service';
import { teamQuery } from './team-query';

/**
 * Clave de un sitio web que manda formularios al CRM (`intakeKeys/{id}`). El sitio recibe el
 * token `<empresa>.<clave>.<secreto>` y lo usa en `POST /api/intake` (función `intake`); aquí
 * solo queda el hash del secreto. Los contadores los escribe la función.
 */
export interface SiteKey {
  id: string;
  name: string;
  domain: string;
  /** Vendedor que recibe sus negocios; vacío = un admin (que luego reparte). */
  assigneeId: string;
  active: boolean;
  /** Aviso por email de cada lead al responsable del negocio (sin campo = sí). */
  notifyAssignee: boolean;
  /** Otros correos que reciben el aviso (hasta `MAX_NOTIFY_EMAILS`). */
  notifyEmails: string[];
  receivedCount: number;
  lastReceivedAt: Date | null;
  /** Envíos rechazados (con la clave buena): esos leads no entraron. Los anota la función. */
  rejectedCount: number;
  lastRejectedAt: Date | null;
  /** Código del último rechazo (`invalid:email`, `rate-limit`…). */
  lastRejectedError: string;
  createdAt: Date | null;
}

export interface NewSite {
  name: string;
  domain: string;
  assigneeId: string;
}

export function mapSite(id: string, d: DocumentData): SiteKey {
  return {
    id,
    name: d['name'] ?? '',
    domain: d['domain'] ?? '',
    assigneeId: d['assigneeId'] ?? '',
    active: d['active'] !== false,
    notifyAssignee: d['notifyAssignee'] !== false,
    notifyEmails: Array.isArray(d['notifyEmails']) ? d['notifyEmails'].filter((e: unknown) => typeof e === 'string') : [],
    receivedCount: typeof d['receivedCount'] === 'number' ? d['receivedCount'] : 0,
    lastReceivedAt: toDate(d['lastReceivedAt']),
    rejectedCount: typeof d['rejectedCount'] === 'number' ? d['rejectedCount'] : 0,
    lastRejectedAt: toDate(d['lastRejectedAt']),
    lastRejectedError: typeof d['lastRejectedError'] === 'string' ? d['lastRejectedError'] : '',
    createdAt: toDate(d['createdAt']),
  };
}

/** Por qué se rechazó un envío, en palabras (los códigos son los de `functions/src/intake-core.ts`). */
export function rejectionReason(code: string): string {
  switch (code) {
    case 'invalid:name':
      return t('sites.rej.name');
    case 'invalid:email':
      return t('sites.rej.email');
    case 'invalid:phone':
      return t('sites.rej.phone');
    case 'invalid:contact':
      return t('sites.rej.contact');
    case 'rate-limit':
      return t('sites.rej.rate');
    case 'no-assignee':
      return t('sites.rej.assignee');
    default:
      return t('sites.rej.other', { code });
  }
}

/**
 * Aviso del sitio cuyo último envío se rechazó (después del último que entró): ese lead se
 * perdió y el formulario puede haber cambiado. `null` si lo último que llegó entró bien.
 */
export function rejectionNotice(s: SiteKey, ago: (d: Date) => string): string | null {
  const at = s.lastRejectedAt;
  if (!at || (s.lastReceivedAt && s.lastReceivedAt >= at)) return null;
  return t('sites.rejected', { when: ago(at), reason: rejectionReason(s.lastRejectedError) });
}

/** Correos adicionales que puede tener el aviso de un sitio (igual que en `firestore.rules`). */
export const MAX_NOTIFY_EMAILS = 5;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Lee la lista de correos que escribe el admin (comas, punto y coma, espacios o saltos de
 * línea): en minúsculas y sin repetir. `bad` es lo que no parece un email.
 */
export function parseEmails(raw: string): { emails: string[]; bad: string[] } {
  const emails: string[] = [];
  const bad: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const e = part.trim().toLowerCase();
    if (!e) continue;
    if (e.length > 160 || !EMAIL.test(e)) bad.push(part.trim());
    else if (!emails.includes(e)) emails.push(e);
  }
  return { emails, bad };
}

/** Secreto aleatorio de 40 caracteres en base64url (240 bits). */
export function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(30));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Dominio sin protocolo ni ruta: "https://www.acme.com/contacto" → "www.acme.com". */
export function cleanDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '');
}

/** Sitios web de la empresa activa (solo admin). */
@Service()
export class SitesService {
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly db = inject(FIRESTORE);
  private readonly deletions = inject(DeletionsService);

  private readonly live = teamQuery(
    () => query(this.tenant.col('intakeKeys'), orderBy('createdAt', 'asc')),
    mapSite,
    () => this.auth.isAdmin(),
  );

  readonly sites = this.live.data;
  readonly loading = this.live.loading;
  readonly error = this.live.error;

  /**
   * Crea la clave y devuelve el token completo. Es la única vez que existe el secreto:
   * en Firestore solo se guarda su hash.
   */
  async create(input: NewSite): Promise<string> {
    const ref = doc(this.tenant.col('intakeKeys'));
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
    return `${this.tenant.id()}.${ref.id}.${secret}`;
  }

  setAssignee(id: string, assigneeId: string): Promise<void> {
    return updateDoc(this.tenant.doc('intakeKeys', id), { assigneeId, updatedAt: serverTimestamp() });
  }

  /** A quién avisa por email cada lead que entra por el sitio (lo lee la función `intake`). */
  setNotify(id: string, notifyAssignee: boolean, notifyEmails: string[]): Promise<void> {
    return updateDoc(this.tenant.doc('intakeKeys', id), { notifyAssignee, notifyEmails, updatedAt: serverTimestamp() });
  }

  setActive(id: string, active: boolean): Promise<void> {
    return updateDoc(this.tenant.doc('intakeKeys', id), { active, updatedAt: serverTimestamp() });
  }

  /** Borra un sitio ya desactivado, con su entrada en el Registro. Lo que entró por él se queda. */
  async remove(s: SiteKey): Promise<void> {
    const batch = writeBatch(this.db);
    batch.delete(this.tenant.doc('intakeKeys', s.id));
    this.deletions.record(batch, { kind: 'site', refId: s.id, label: s.name, detail: siteDetail(s), snapshot: siteSnapshot(s) });
    await batch.commit();
  }
}

/** Resumen de un sitio borrado para el Registro (nunca el hash de la clave). */
export function siteDetail(s: SiteKey): string {
  const n = t(s.receivedCount === 1 ? 'sites.received1' : 'sites.receivedN', { n: s.receivedCount });
  return [s.domain, n].filter(Boolean).join(' · ');
}
export function siteSnapshot(s: SiteKey): Record<string, unknown> {
  return {
    name: s.name,
    domain: s.domain,
    assigneeId: s.assigneeId,
    notifyAssignee: s.notifyAssignee,
    notifyEmails: s.notifyEmails,
    receivedCount: s.receivedCount,
    lastReceivedAt: s.lastReceivedAt,
    createdAt: s.createdAt,
  };
}
