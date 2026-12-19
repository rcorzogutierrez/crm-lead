import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { TitleStrategy, provideRouter, withComponentInputBinding, withInMemoryScrolling, withNavigationErrorHandler, withViewTransitions } from '@angular/router';
import { provideLucideConfig } from '@lucide/angular';
import { routes } from './app.routes';
import { provideFirebase } from './core/firebase';
import { I18nTitleStrategy } from './core/i18n/title-strategy';
import { reloadOnStaleChunk } from './core/stale-chunks';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withViewTransitions({ skipInitialTransition: true }),
      // anchorScrolling: el índice de /privacy y /terms lleva a cada sección (`#id`).
      withInMemoryScrolling({ scrollPositionRestoration: 'top', anchorScrolling: 'enabled' }),
      // Pestaña abierta de antes de publicar: recarga en vez de quedarse quieta.
      withNavigationErrorHandler(reloadOnStaleChunk),
    ),
    provideFirebase(),
    provideLucideConfig({ strokeWidth: 1.75 }),
    { provide: TitleStrategy, useClass: I18nTitleStrategy },
  ],
};
