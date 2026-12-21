import { Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { FormField, email, form, required, submit } from '@angular/forms/signals';
import { LucideLogIn, LucideLogOut } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { Clock } from '../../core/clock.service';
import { fullLabel, stampLabel } from '../../core/dates';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { t } from '../../core/i18n/i18n';
import { LeadsService } from '../../core/leads.service';
import { MembersService } from '../../core/members.service';
import { Invite, Member, MemberRole, SessionLog } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { Avatar } from '../../shared/avatar';
import { SETTINGS_TABS, SectionTabs } from '../../shared/section-tabs';
import { UnsavedChanges } from '../../core/unsaved-changes';

interface Stamp {
  label: string;
  full: string;
  iso: string;
}

/** Equipo: miembros, roles e invitaciones (solo admins pueden cambiar). */
@Component({
  selector: 'app-team',
  imports: [FormField, Avatar, SectionTabs, LucideLogIn, LucideLogOut],
  templateUrl: './team.html',
})
export class Team {
  protected readonly auth = inject(AuthService);
  protected readonly members = inject(MembersService);
  private readonly leads = inject(LeadsService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly clock = inject(Clock);

  protected readonly t = t;
  protected readonly settingsTabs = SETTINGS_TABS;
  protected readonly inviteModel = signal<{ email: string; role: MemberRole }>({ email: '', role: 'member' });
  protected readonly inviteForm = form(this.inviteModel, (p) => {
    required(p.email, { message: 'team.emailRequired' });
    email(p.email, { message: 'form.emailInvalid' });
  });

  protected readonly workload = computed(() => {
    const counts = new Map<string, number>();
    for (const l of this.leads.open()) counts.set(l.assigneeId, (counts.get(l.assigneeId) ?? 0) + 1);
    return counts;
  });

  protected readonly confirmUid = signal<string | null>(null);
  /** Cambio de rol elegido en el selector, a la espera de confirmación en línea. */
  protected readonly pendingRole = signal<{ uid: string; role: MemberRole } | null>(null);

  /** Miembro sin acceso que el admin está por borrar, y a quién pasan sus datos. */
  protected readonly deleting = signal<{ uid: string; heir: string; busy: boolean } | null>(null);
  /** Quien puede heredar negocios y contactos: miembros con acceso. */
  protected readonly heirs = computed(() => this.members.active());

  constructor() {
    inject(UnsavedChanges).watch(() => this.inviteForm().dirty());
  }

  protected askDelete(m: Member): void {
    this.deleting.set({ uid: m.uid, heir: this.auth.uid(), busy: false });
    this.focusLater(() => document.getElementById('del-member-q-' + m.uid)?.focus());
  }
  protected cancelDelete(m: Member): void {
    this.deleting.set(null);
    this.focusLater(() => document.getElementById('del-member-' + m.uid)?.focus());
  }
  protected setHeir(uid: string): void {
    this.deleting.update((d) => (d ? { ...d, heir: uid } : d));
  }
  protected async remove(m: Member): Promise<void> {
    const del = this.deleting();
    if (del?.uid !== m.uid) return;
    this.deleting.set({ ...del, busy: true });
    try {
      await this.members.remove(m, del.heir);
      this.deleting.set(null);
      this.toast.show(t('team.deleted', { name: m.displayName }));
    } catch (err) {
      this.deleting.set({ ...del, busy: false });
      this.toast.error(err instanceof Error && !('code' in err) ? err.message : firestoreErrorMessage(err));
    }
  }

  /** Pide confirmar en línea y lleva el foco al botón que confirma. */
  protected askRevoke(m: Member): void {
    this.confirmUid.set(m.uid);
    this.focusLater(() => document.getElementById('revoke-ok-' + m.uid)?.focus());
  }

  protected cancelRevoke(m: Member): void {
    this.confirmUid.set(null);
    this.focusLater(() => document.getElementById('revoke-' + m.uid)?.focus());
  }

  /** Mueve el foco cuando el cambio ya está pintado. */
  private focusLater(focus: () => void): void {
    afterNextRender(focus, { injector: this.injector });
  }

  /**
   * Última entrada y salida para la fila de un miembro (solo admin).
   * Si entró después de su última salida, esa sesión aún no tiene salida: o sigue dentro
   * o cerró el navegador sin salir. No se puede saber cuál, así que se dice tal cual.
   */
  protected sessionLine(m: Member): { signIn: Stamp | null; signOut: Stamp | null; idle: boolean } | null {
    const s: SessionLog | undefined = this.members.sessions().get(m.uid);
    if (!s || (!s.signInAt && !s.signOutAt)) return null;
    const closed = !!s.signOutAt && (!s.signInAt || s.signOutAt >= s.signInAt);
    return {
      signIn: s.signInAt && this.stamp(s.signInAt),
      signOut: closed && s.signOutAt ? this.stamp(s.signOutAt) : null,
      idle: closed && s.signOutReason === 'idle',
    };
  }

  private stamp(d: Date): Stamp {
    return { label: stampLabel(d, this.clock.now()), full: fullLabel(d), iso: d.toISOString() };
  }

  protected roleLabel(role: MemberRole): string {
    return role === 'admin' ? t('role.admin') : t('role.member');
  }

  /** Valor que muestra el selector: el elegido mientras se confirma, si no el guardado. */
  protected shownRole(m: Member): MemberRole {
    const pending = this.pendingRole();
    return pending?.uid === m.uid ? pending.role : m.role;
  }

  protected pickRole(m: Member, role: MemberRole): void {
    this.pendingRole.set(role === m.role ? null : { uid: m.uid, role });
  }

  protected async invite(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.inviteForm, async () => {
      const { email: mail, role } = this.inviteModel();
      if (this.members.members().some((m) => m.email.toLowerCase() === mail.trim().toLowerCase())) {
        this.toast.error(t('team.already'));
        return undefined;
      }
      // Ya invitada: volver a crearla choca con las reglas (solo se cambia el rol), así que
      // si pide otro rol se cambia el de la invitación pendiente.
      const pending = this.members.invites().find((i) => i.email === mail.trim().toLowerCase());
      if (pending) {
        if (pending.role === role) {
          this.toast.error(t('team.alreadyInvited', { email: pending.email }));
          return undefined;
        }
        await this.setInviteRole(pending, role);
        this.inviteModel.set({ email: '', role: 'member' });
        this.inviteForm().reset();
        return undefined;
      }
      try {
        await this.members.invite(mail, role);
        this.toast.show(t('team.invited', { email: mail }));
        this.inviteModel.set({ email: '', role: 'member' });
        this.inviteForm().reset();
      } catch (err) {
        this.toast.error(firestoreErrorMessage(err));
      }
      return undefined;
    });
  }

  protected async confirmRole(m: Member): Promise<void> {
    const pending = this.pendingRole();
    if (pending?.uid !== m.uid) return;
    try {
      await this.members.setRole(m.uid, pending.role);
      this.toast.show(t('team.roleChanged', { name: m.displayName, role: this.roleLabel(pending.role) }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.pendingRole.set(null);
    }
  }

  protected async setInviteRole(inv: Invite, role: MemberRole): Promise<void> {
    try {
      await this.members.setInviteRole(inv.email, role);
      this.toast.show(t('team.inviteRoleChanged', { email: inv.email, role: this.roleLabel(role) }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  protected async toggleActive(m: Member): Promise<void> {
    try {
      await this.members.setActive(m.uid, !m.active);
      this.confirmUid.set(null);
      this.toast.show(t(m.active ? 'team.revoked' : 'team.restored', { name: m.displayName }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  protected async revoke(mail: string): Promise<void> {
    try {
      await this.members.revokeInvite(mail);
      this.toast.show(t('team.withdrawn', { email: mail }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }
}
