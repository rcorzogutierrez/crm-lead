import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { LucideSearch, LucideX } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { agoLabel } from '../../core/dates';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { t } from '../../core/i18n/i18n';
import { MemberRole } from '../../core/models';
import { PlatformService } from '../../core/platform.service';
import { Membership, Person, directory } from '../../core/platform-stats';
import { ToastService } from '../../core/toast.service';
import { Avatar } from '../../shared/avatar';
import { EmptyState } from '../../shared/empty-state';

type Status = '' | 'active' | 'blocked' | 'invited';

/** Cambio pendiente de confirmar (en línea, debajo de la empresa). */
interface Pending {
  key: string;
  tenantId: string;
  role?: MemberRole;
  active?: boolean;
}

/**
 * Plataforma → Usuarios: todas las personas de todas las empresas, cada una con su rol en cada
 * empresa. El super-admin cambia rol y acceso (como el admin de esa empresa en Equipo), nunca
 * los suyos ni los del último admin activo de una empresa.
 */
@Component({
  selector: 'app-platform-users',
  imports: [Avatar, EmptyState, LucideSearch, LucideX],
  templateUrl: './platform-users.html',
})
export class PlatformUsers {
  protected readonly platform = inject(PlatformService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly params = toSignal(inject(ActivatedRoute).queryParamMap, { requireSync: true });
  private readonly toast = inject(ToastService);
  private readonly clock = inject(Clock);
  protected readonly t = t;

  /** Filtros en la URL: `?search=&company=&role=admin|member&status=active|blocked|invited`. */
  protected readonly search = computed(() => this.params().get('search') ?? '');
  protected readonly company = computed(() => this.params().get('company') ?? '');
  protected readonly role = computed(() => this.params().get('role') ?? '');
  protected readonly status = computed(() => (this.params().get('status') ?? '') as Status);

  /** Persona con el panel de gestión abierto. */
  protected readonly open = signal<string | null>(null);
  protected readonly pending = signal<Pending | null>(null);
  protected readonly busy = signal(false);

  protected readonly people = computed(() => directory(this.platform.members(), this.platform.invites(), this.platform.sessions()));

  protected readonly filtered = computed(() => {
    const q = this.search().trim().toLowerCase();
    const company = this.company();
    const role = this.role();
    const status = this.status();
    return this.people().filter((p) => {
      if (q && !`${p.name} ${p.email}`.toLowerCase().includes(q)) return false;
      return p.memberships.some(
        (m) =>
          (!company || m.tenantId === company) &&
          (!role || m.role === role) &&
          (!status || (status === 'invited' ? m.invited : status === 'active' ? m.active : !m.active && !m.invited)),
      );
    });
  });

  protected readonly hasFilters = computed(() => !!(this.search() || this.company() || this.role() || this.status()));

  /** Admins con acceso por empresa: al último no se le quita el rol ni el acceso. */
  private readonly activeAdmins = computed(() => {
    const n = new Map<string, number>();
    for (const m of this.platform.members()) if (m.role === 'admin' && m.active) n.set(m.tenantId, (n.get(m.tenantId) ?? 0) + 1);
    return n;
  });

  protected companyName(id: string): string {
    return this.platform.tenantName().get(id) ?? id;
  }

  protected roleLabel(role: MemberRole): string {
    return t(role === 'admin' ? 'role.admin' : 'role.member');
  }

  protected ago(d: Date | null): string {
    return agoLabel(d, this.clock.now());
  }

  protected isMe(p: Person): boolean {
    return p.uid === this.auth.uid();
  }

  /** Es el último admin con acceso de esa empresa: dejarlo así evita una empresa sin admin. */
  protected lastAdmin(m: Membership): boolean {
    return m.role === 'admin' && m.active && (this.activeAdmins().get(m.tenantId) ?? 0) <= 1;
  }

  /** Lo que se puede gestionar de una persona: sus empresas donde ya entró (no invitaciones). */
  protected manageable(p: Person): boolean {
    return !this.isMe(p) && p.memberships.some((m) => !m.invited);
  }

  protected setParam(key: string, value: string | null): void {
    void this.router.navigate([], { queryParams: { [key]: value || null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  protected clearFilters(): void {
    void this.router.navigate([], { queryParams: {}, replaceUrl: true });
  }

  protected toggle(p: Person): void {
    this.pending.set(null);
    this.open.update((k) => (k === p.key ? null : p.key));
  }

  protected askRole(p: Person, m: Membership, role: MemberRole): void {
    if (role === m.role) return this.pending.set(null);
    this.pending.set({ key: p.key, tenantId: m.tenantId, role });
  }

  protected askAccess(p: Person, m: Membership): void {
    this.pending.set({ key: p.key, tenantId: m.tenantId, active: !m.active });
  }

  protected isPending(p: Person, m: Membership): Pending | null {
    const x = this.pending();
    return x && x.key === p.key && x.tenantId === m.tenantId ? x : null;
  }

  protected confirmText(p: Person, m: Membership, x: Pending): string {
    const params = { name: p.name || p.email, company: this.companyName(m.tenantId) };
    if (x.role) return t(x.role === 'admin' ? 'platform.confirmAdmin' : 'platform.confirmMember', params);
    return t(x.active ? 'platform.confirmRestore' : 'platform.confirmRevoke', params);
  }

  protected async apply(p: Person, m: Membership): Promise<void> {
    const x = this.isPending(p, m);
    if (!x || !p.uid) return;
    this.busy.set(true);
    try {
      const patch = x.role ? { role: x.role } : { active: !!x.active };
      await this.platform.updateMember(m.tenantId, p.uid, patch);
      this.pending.set(null);
      this.toast.show(t('platform.memberUpdated', { name: p.name || p.email, company: this.companyName(m.tenantId) }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
