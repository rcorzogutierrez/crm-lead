import { Component, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormField, form, maxLength, required, submit } from '@angular/forms/signals';
import { LucideCopy, LucideGlobe, LucideKeyRound, LucideMail, LucideTriangleAlert } from '@lucide/angular';
import { Clock } from '../../core/clock.service';
import { agoLabel, fullLabel } from '../../core/dates';
import { firestoreErrorMessage } from '../../core/firestore-utils';
import { t } from '../../core/i18n/i18n';
import { MembersService } from '../../core/members.service';
import { MAX_NOTIFY_EMAILS, NewSite, SiteKey, SitesService, parseEmails, rejectionNotice } from '../../core/sites.service';
import { ToastService } from '../../core/toast.service';
import { EmptyState } from '../../shared/empty-state';
import { SETTINGS_TABS, SectionTabs } from '../../shared/section-tabs';
import { UnsavedChanges } from '../../core/unsaved-changes';

/** Token recién creado: se muestra una sola vez. */
interface Revealed {
  site: string;
  token: string;
}

/**
 * Sitios web (solo admin): una clave por sitio que manda formularios al CRM. Cada envío entra
 * como negocio nuevo de la empresa, con "Llamar" para ahora. El token se ve solo al crearlo.
 */
@Component({
  selector: 'app-sites-page',
  imports: [RouterLink, FormField, EmptyState, SectionTabs, LucideCopy, LucideGlobe, LucideKeyRound, LucideMail, LucideTriangleAlert],
  templateUrl: './sites-page.html',
})
export class SitesPage {
  protected readonly sites = inject(SitesService);
  protected readonly members = inject(MembersService);
  private readonly toast = inject(ToastService);
  private readonly clock = inject(Clock);
  private readonly injector = inject(Injector);

  protected readonly t = t;
  protected readonly settingsTabs = SETTINGS_TABS;
  protected readonly full = fullLabel;
  protected readonly endpoint = `${location.origin}/api/intake`;

  protected readonly model = signal<NewSite>({ name: '', domain: '', assigneeId: '' });
  protected readonly siteForm = form(this.model, (p) => {
    required(p.name, { message: 'sites.nameRequired' });
    maxLength(p.name, 80, { message: 'sites.nameLong' });
    maxLength(p.domain, 200, { message: 'sites.domainLong' });
  });

  protected readonly revealed = signal<Revealed | null>(null);
  /** Sitio que el admin está por desactivar (confirmación en línea). */
  protected readonly confirmId = signal<string | null>(null);

  protected readonly summary = computed(() => {
    const all = this.sites.sites();
    const active = all.filter((s) => s.active).length;
    return all.length ? t('sites.count', { active, total: all.length }) : t('sites.intro');
  });

  constructor() {
    inject(UnsavedChanges).watch(() => this.siteForm().dirty());
  }

  protected assigneeName(s: SiteKey): string {
    return s.assigneeId ? this.members.name(s.assigneeId) : t('sites.anyAdmin');
  }
  /** El responsable guardado ya no tiene acceso: sus negocios van a un admin. */
  protected assigneeGone(s: SiteKey): boolean {
    return !!s.assigneeId && !this.members.active().some((m) => m.uid === s.assigneeId);
  }
  protected last(s: SiteKey): string {
    return s.lastReceivedAt ? agoLabel(s.lastReceivedAt, this.clock.now()) : '';
  }

  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    await submit(this.siteForm, async () => {
      const input = this.model();
      try {
        const token = await this.sites.create(input);
        this.revealed.set({ site: input.name.trim(), token });
        this.model.set({ name: '', domain: '', assigneeId: '' });
        this.siteForm().reset();
        this.focusLater('site-token');
      } catch (err) {
        this.toast.error(firestoreErrorMessage(err));
      }
    });
  }

  /** El último envío del sitio se rechazó (ese lead no entró), o null. */
  protected rejected(s: SiteKey): string | null {
    return rejectionNotice(s, (d) => agoLabel(d, this.clock.now()));
  }

  protected async copy(): Promise<void> {
    const r = this.revealed();
    if (!r) return;
    try {
      await navigator.clipboard.writeText(r.token);
      this.toast.show(t('sites.copied'));
    } catch {
      this.toast.error(t('sites.copyFailed'));
    }
  }

  protected done(): void {
    this.revealed.set(null);
    // Al título, no al campo: enfocar el nombre vacío y salir lo marcaría como error.
    this.focusLater('site-new-title');
  }

  protected async pickAssignee(s: SiteKey, uid: string): Promise<void> {
    try {
      await this.sites.setAssignee(s.id, uid);
      this.toast.show(t('sites.assigneeChanged', { site: s.name, name: uid ? this.members.name(uid) : t('sites.anyAdmin') }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  protected askDisable(s: SiteKey): void {
    this.notifyId.set(null);
    this.confirmId.set(s.id);
    this.focusLater('site-off-ok-' + s.id);
  }
  protected cancelDisable(s: SiteKey): void {
    this.confirmId.set(null);
    this.focusLater('site-off-' + s.id);
  }
  protected async setActive(s: SiteKey, active: boolean): Promise<void> {
    try {
      await this.sites.setActive(s.id, active);
      this.confirmId.set(null);
      this.toast.show(t(active ? 'sites.enabled' : 'sites.disabled', { site: s.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    }
  }

  protected readonly deleteId = signal<string | null>(null);
  protected readonly deleting = signal(false);
  protected askDelete(s: SiteKey): void {
    this.confirmId.set(null);
    this.notifyId.set(null);
    this.deleteId.set(s.id);
    this.focusLater('site-del-ok-' + s.id);
  }
  protected cancelDelete(s: SiteKey): void {
    this.deleteId.set(null);
    this.focusLater('site-del-' + s.id);
  }
  /** Borra un sitio desactivado (queda en Ajustes → Registro). */
  protected async remove(s: SiteKey): Promise<void> {
    this.deleting.set(true);
    try {
      await this.sites.remove(s);
      this.deleteId.set(null);
      this.toast.show(t('sites.deleted', { site: s.name }));
    } catch (err) {
      this.toast.error(firestoreErrorMessage(err));
    } finally {
      this.deleting.set(false);
    }
  }

  // ---- Avisos por email (panel en línea bajo el sitio) ----
  protected readonly maxEmails = MAX_NOTIFY_EMAILS;
  protected readonly notifyId = signal<string | null>(null);
  protected readonly notifyAssignee = signal(true);
  protected readonly notifyEmails = signal('');
  protected readonly notifyError = signal('');
  protected readonly savingNotify = signal(false);

  /** "Aviso por email al responsable y a rafa@acme.com" o "Sin aviso por email". */
  protected notifyLine(s: SiteKey): string {
    const who = s.notifyEmails.join(', ');
    if (s.notifyAssignee) return who ? t('sites.notifyToOwnerAnd', { who }) : t('sites.notifyToOwner');
    return who ? t('sites.notifyTo', { who }) : t('sites.notifyNone');
  }

  protected openNotify(s: SiteKey): void {
    this.confirmId.set(null);
    this.deleteId.set(null);
    this.notifyAssignee.set(s.notifyAssignee);
    this.notifyEmails.set(s.notifyEmails.join(', '));
    this.notifyError.set('');
    this.notifyId.set(s.id);
    this.focusLater('site-notify-me-' + s.id);
  }
  protected closeNotify(s: SiteKey): void {
    this.notifyId.set(null);
    this.focusLater('site-notify-' + s.id);
  }
  protected async saveNotify(s: SiteKey, event: Event): Promise<void> {
    event.preventDefault();
    const { emails, bad } = parseEmails(this.notifyEmails());
    if (bad.length) return this.notifyError.set(t('sites.notifyBad', { list: bad.join(', ') }));
    if (emails.length > MAX_NOTIFY_EMAILS) return this.notifyError.set(t('sites.notifyMax', { n: MAX_NOTIFY_EMAILS }));
    this.savingNotify.set(true);
    try {
      await this.sites.setNotify(s.id, this.notifyAssignee(), emails);
      this.toast.show(t('sites.notifySaved', { site: s.name }));
      this.closeNotify(s);
    } catch (err) {
      this.notifyError.set(firestoreErrorMessage(err));
    } finally {
      this.savingNotify.set(false);
    }
  }

  private focusLater(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }
}
