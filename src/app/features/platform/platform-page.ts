import { Component, computed, effect, inject } from '@angular/core';
import { Router, RouterLink, RouterOutlet } from '@angular/router';
import { LucideArrowLeft, LucideChevronsUpDown, LucideLogOut } from '@lucide/angular';
import { AuthService } from '../../core/auth.service';
import { t } from '../../core/i18n/i18n';
import { isClosed } from '../../core/models';
import { TenantService } from '../../core/tenant.service';
import { PlatformService } from '../../core/platform.service';
import { LangSwitch } from '../../shared/lang-switch';
import { Logo } from '../../shared/logo';
import { SectionTab, SectionTabs } from '../../shared/section-tabs';

const PLATFORM_TABS: readonly SectionTab[] = [
  { path: '/platform/companies', label: 'platform.tabCompanies' },
  { path: '/platform/users', label: 'platform.tabUsers' },
  { path: '/platform/deals', label: 'platform.tabDeals' },
];

/**
 * Panel de la plataforma (solo super-admin), fuera del riel porque no pertenece a ninguna
 * empresa: cabecera común y tres vistas (Empresas, Usuarios, Negocios).
 */
@Component({
  selector: 'app-platform-page',
  imports: [RouterLink, RouterOutlet, LangSwitch, Logo, SectionTabs, LucideArrowLeft, LucideChevronsUpDown, LucideLogOut],
  templateUrl: './platform-page.html',
  host: { class: 'block min-h-dvh' },
})
export class PlatformPage {
  protected readonly auth = inject(AuthService);
  protected readonly platform = inject(PlatformService);
  protected readonly tenant = inject(TenantService);
  private readonly router = inject(Router);
  protected readonly t = t;
  protected readonly tabs = PLATFORM_TABS;

  protected readonly summary = computed(() => {
    const companies = this.platform.tenants();
    return t('platform.summaryAll', {
      n: companies.length,
      active: companies.filter((c) => c.active).length,
      users: new Set(this.platform.members().filter((m) => m.active).map((m) => m.uid)).size,
      open: this.platform.leads().filter((l) => !isClosed(l.stage)).length,
    });
  });

  constructor() {
    effect(() => {
      if (this.auth.status() === 'signedOut') void this.router.navigateByUrl('/login');
    });
  }

  protected signOut(): void {
    void this.auth.signOut(this.auth.status() === 'member' ? 'manual' : null);
  }
}
