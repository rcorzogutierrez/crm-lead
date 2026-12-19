import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideCheck } from '@lucide/angular';
import { LEGAL } from '../../core/legal';
import { intlLocale, lang, t } from '../../core/i18n/i18n';
import { LangSwitch } from '../../shared/lang-switch';
import { Logo } from '../../shared/logo';
import { SectionTab, SectionTabs } from '../../shared/section-tabs';
import { LegalBlock, LegalDocId } from './legal-content';
import { legalEn } from './legal.en';
import { legalEs } from './legal.es';

/** Trozo de un párrafo: texto, o un enlace (correo de contacto o el otro documento). */
type Piece = { text: string } | { mail: string } | { doc: LegalDocId };

/** Sustituye los datos de quien ofrece el servicio (`LEGAL`) en un texto. */
export function fillLegal(text: string): string {
  return text
    .replaceAll('{operator}', LEGAL.operator)
    .replaceAll('{state}', LEGAL.state)
    .replaceAll('{city}', LEGAL.city)
    .replaceAll('{app}', 'CRM Lead');
}

/** Parte un texto en trozos: `{email}`, `{privacy}` y `{terms}` pasan a ser enlaces. */
export function legalPieces(text: string): Piece[] {
  return fillLegal(text)
    .split(/(\{email\}|\{privacy\}|\{terms\})/)
    .filter(Boolean)
    .map((part): Piece => {
      if (part === '{email}') return { mail: LEGAL.email };
      if (part === '{privacy}') return { doc: 'privacy' };
      if (part === '{terms}') return { doc: 'terms' };
      return { text: part };
    });
}

/** Un texto de los documentos, con sus enlaces. */
@Component({
  selector: 'app-legal-text',
  imports: [RouterLink],
  template: `@for (p of pieces(); track $index) {
    @if ('mail' in p) {
      <a class="legal-link" [href]="'mailto:' + p.mail">{{ p.mail }}</a>
    } @else if ('doc' in p) {
      <a class="legal-link" [routerLink]="'/' + p.doc">{{ t(p.doc === 'privacy' ? 'legal.privacyInline' : 'legal.termsInline') }}</a>
    } @else {
      <ng-container>{{ p.text }}</ng-container>
    }
  }`,
})
export class LegalText {
  readonly text = input.required<string>();
  protected readonly t = t;
  protected readonly pieces = computed(() => legalPieces(this.text()));
}

const TABS: readonly SectionTab[] = [
  { path: '/privacy', label: 'legal.privacy' },
  { path: '/terms', label: 'legal.terms' },
];

/**
 * Política de privacidad (`/privacy`) y términos de uso (`/terms`): públicas, sin sesión, para que las
 * enlacen el login, "Solicitar acceso" y la pantalla de consentimiento de Google. Se leen como un
 * documento de la agenda: títulos de sección en el margen, texto a la derecha.
 */
@Component({
  selector: 'app-legal-page',
  imports: [RouterLink, LangSwitch, Logo, SectionTabs, LucideCheck, LegalText],
  host: { class: 'block min-h-dvh' },
  template: `
    <header
      class="rail-surface sticky top-0 z-30 flex h-14 items-center gap-2.5 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] text-rail-ink"
    >
      <div class="relative flex items-center gap-2.5">
        <app-logo [size]="28" />
        <a routerLink="/" class="home-link date-face text-base font-bold" [attr.aria-label]="t('legal.homeLink')" [title]="t('legal.homeLink')">CRM Lead</a>
      </div>
      <app-lang-switch tone="rail" class="ml-auto" />
    </header>

    <main id="main" class="page page-narrow" tabindex="-1">
      <header>
        <h1 class="page-title text-balance">{{ content().title }}</h1>
        <p class="mt-1 text-ink-2">{{ t('legal.updated', { date: updated() }) }}</p>
        <app-section-tabs class="mt-3 block" [tabs]="tabs" label="legal.views" />
      </header>

      <section class="mt-6 rounded-page bg-sheet-2 px-5 py-4" aria-labelledby="legal-summary">
        <h2 id="legal-summary" class="section-title">{{ t('legal.summary') }}</h2>
        <ul class="mt-2.5 grid max-w-prose gap-2 text-[0.9375rem] leading-6">
          @for (line of content().summary; track $index) {
            <li class="flex gap-2.5">
              <svg lucideCheck [size]="16" [strokeWidth]="2.5" class="mt-1 shrink-0 text-ok" aria-hidden="true"></svg>
              <span>
                <app-legal-text [text]="line" />
              </span>
            </li>
          }
        </ul>
      </section>

      <nav class="mt-8" aria-labelledby="legal-contents">
        <h2 id="legal-contents" class="section-title">{{ t('legal.contents') }}</h2>
        <ol class="mt-2 gap-x-8 text-[0.9375rem] sm:columns-2">
          @for (s of content().sections; track s.id) {
            <li class="break-inside-avoid">
              <a class="flex min-h-9 items-center text-ink-2 underline decoration-rule-strong underline-offset-4 hover:text-ink hover:decoration-pen" routerLink="." [fragment]="s.id">{{ s.title }}</a>
            </li>
          }
        </ol>
      </nav>

      <article class="sheet mt-6" [attr.aria-label]="content().title">
        @for (s of content().sections; track s.id; let first = $first) {
          <section
            class="grid scroll-mt-20 grid-cols-1 sm:grid-cols-[12rem_minmax(0,1fr)]"
            [class.border-t]="!first"
            [class.border-rule]="!first"
            [id]="s.id"
            [attr.aria-labelledby]="s.id + '-h'"
          >
            <h2 [id]="s.id + '-h'" class="date-face self-start px-5 pt-5 text-[1.0625rem] leading-snug font-bold text-balance sm:sticky sm:top-14 sm:pb-5">
              {{ s.title }}
            </h2>
            <div class="grid gap-3 px-5 pt-2 pb-5 text-[0.9375rem] leading-[1.65] sm:border-l sm:border-margin/70 sm:pt-5">
              @for (b of s.blocks; track $index) {
                @if (isList(b)) {
                  <ul class="grid max-w-prose list-disc gap-2 pl-5 marker:text-ink-3">
                    @for (item of b.list; track $index) {
                      <li>
                        @if (isTerm(item)) {
                          <strong class="font-semibold">{{ fill(item[0]) }}:</strong>{{ ' ' }}
                          <app-legal-text [text]="item[1]" />
                        } @else {
                          <app-legal-text [text]="item" />
                        }
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="max-w-prose">
                    <app-legal-text [text]="b" />
                  </p>
                }
              }
            </div>
          </section>
        }
      </article>
    </main>
  `,
})
export class LegalPage {
  /** Qué documento: lo pone la ruta (`data: { doc }`). */
  readonly doc = input.required<LegalDocId>();
  protected readonly t = t;
  protected readonly tabs = TABS;

  protected readonly content = computed(() => (lang() === 'en' ? legalEn : legalEs)[this.doc()]);
  protected readonly updated = computed(() =>
    new Intl.DateTimeFormat(intlLocale(), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${LEGAL.updated}T12:00:00Z`)),
  );

  protected isList(b: LegalBlock): b is Exclude<LegalBlock, string> {
    return typeof b !== 'string';
  }

  protected readonly fill = fillLegal;

  protected isTerm(item: string | readonly [string, string]): item is readonly [string, string] {
    return typeof item !== 'string';
  }
}
