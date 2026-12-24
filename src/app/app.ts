import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { LucideRefreshCw, LucideWifiOff, LucideX } from '@lucide/angular';
import { AppVersionService } from './core/app-version';
import { t } from './core/i18n/i18n';
import { IdleService } from './core/idle.service';
import { NetworkService } from './core/network';
import { ToastService } from './core/toast.service';
import { UnsavedChanges } from './core/unsaved-changes';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, LucideRefreshCw, LucideWifiOff, LucideX],
  template: `
    <router-outlet />
    <div
      class="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex print:hidden flex-col items-center gap-2 px-4 lg:right-6 lg:bottom-6 lg:left-auto lg:items-end"
      aria-live="polite"
      role="status"
    >
      <!-- Sin red: lo que se ve es la copia guardada en este equipo y lo que se guarde espera a la conexión.
           Se queda mientras dure; no se cierra, porque cerrarlo no devuelve la red. -->
      @if (!network.online()) {
        <div class="toast pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-lg bg-ink py-3 pr-4 pl-4 text-sm text-white shadow-lift">
          <svg lucideWifiOff [size]="18" class="mt-0.5 shrink-0 text-highlight" aria-hidden="true"></svg>
          <p class="flex-1">
            <span class="block font-bold">{{ t('network.offlineTitle') }}</span>
            <span class="block text-white/75">{{ t('network.offlineBody') }}</span>
          </p>
        </div>
      }
      <!-- Versión nueva publicada: se queda hasta que se actualiza o se pospone (no compite con el aviso de inactividad) -->
      @if (version.available() && idle.remaining() === null) {
        <div class="toast pointer-events-auto flex w-full max-w-md flex-wrap items-start gap-x-3 gap-y-2 rounded-lg bg-ink py-3 pr-2.5 pl-4 text-sm text-white shadow-lift">
          <svg lucideRefreshCw [size]="18" class="mt-0.5 shrink-0 text-highlight" aria-hidden="true"></svg>
          <p class="min-w-56 flex-1">
            <span class="block font-bold">{{ t('update.title') }}</span>
            <!-- Con algo a medio escribir, el aviso lo dice (en texto, no solo con color); si no, recargar no pierde nada -->
            @if (unsaved()) {
              <span class="mt-0.5 block font-medium text-highlight">{{ t('update.unsaved') }}</span>
            } @else {
              <span class="block text-white/75">{{ t('update.body') }}</span>
            }
          </p>
          <div class="ml-auto flex shrink-0 items-center gap-1">
            <button type="button" class="btn btn-sm px-3 font-medium text-white/80 hover:bg-white/10 hover:text-white" (click)="version.later()">
              {{ t('update.later') }}
            </button>
            <button type="button" class="btn btn-sm bg-white px-3 font-bold text-ink hover:bg-white/90" (click)="version.reload()">
              {{ t('update.reload') }}
            </button>
          </div>
        </div>
      }
      @for (toast of toasts.toasts(); track toast.id) {
        <div
          class="toast pointer-events-auto flex max-w-md items-center gap-3 rounded-lg py-2.5 pr-2 pl-4 text-sm font-medium shadow-lift"
          [class]="toast.tone === 'error' ? 'bg-ribbon text-white' : 'bg-ink text-white'"
        >
          <span class="flex-1">{{ toast.text }}</span>
          @if (toast.extra) {
            <button type="button" class="shrink-0 rounded-md px-2 py-1 font-bold whitespace-nowrap text-white hover:bg-white/10" (click)="toast.extra.run(); toasts.dismiss(toast.id)">
              {{ toast.extra.label }}
            </button>
          }
          @if (toast.action) {
            <button type="button" class="rounded-md px-2 py-1 font-bold text-highlight hover:bg-white/10" (click)="toast.action.run(); toasts.dismiss(toast.id)">
              {{ toast.action.label }}
            </button>
          }
          <button type="button" class="grid size-7 place-items-center rounded-md text-white/70 hover:bg-white/10 hover:text-white" [attr.aria-label]="t('toast.close')" (click)="toasts.dismiss(toast.id)">
            <svg lucideX [size]="14"></svg>
          </button>
        </div>
      }
    </div>
  `,
})
export class App {
  protected readonly toasts = inject(ToastService);
  protected readonly version = inject(AppVersionService);
  protected readonly unsaved = inject(UnsavedChanges).any;
  protected readonly idle = inject(IdleService);
  protected readonly network = inject(NetworkService);
  protected readonly t = t;

  constructor() {
    this.version.start();
  }
}
