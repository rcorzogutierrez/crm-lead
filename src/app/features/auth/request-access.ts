import { Component, inject, signal } from '@angular/core';
import { FormField, email, form, maxLength, required, submit, validate } from '@angular/forms/signals';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { LucideMailCheck } from '@lucide/angular';
import { AccessRequestError, sendAccessRequest } from '../../core/access-request';
import { I18nKey, lang, t } from '../../core/i18n/i18n';

/**
 * "Solicitar acceso" (`/login?mode=request`), dentro de la hoja de entrar: quien encontró la app
 * y no tiene invitación deja nombre, empresa y email (y, si quiere, teléfono y para qué la usaría).
 * Lo recibe el super-admin en Plataforma → Avisos y por email.
 */
@Component({
  selector: 'app-request-access',
  imports: [FormField, RouterLink, LucideMailCheck],
  host: { class: 'grid gap-3.5' },
  template: `
    @if (requestSent(); as who) {
      <p
        class="flex items-start gap-2.5 rounded-lg bg-ok-soft px-3 py-2.5 text-[0.875rem] text-ink"
        role="status"
      >
        <svg
          lucideMailCheck
          [size]="18"
          class="mt-px shrink-0 text-ok"
          aria-hidden="true"
        ></svg>
        {{ t('request.sent', who) }}
      </p>
      <p class="text-[0.8125rem] text-ink-3">{{ t('verify.spam') }}</p>
      <a routerLink="/login" class="btn-secondary h-11 w-full text-[0.9375rem]">{{
        t('reset.back')
      }}</a>
    } @else {
      <p class="-mt-1 text-[0.8125rem] text-ink-2">{{ t('request.hint') }}</p>
      <form class="grid gap-3.5" novalidate (submit)="request($event)">
        <div>
          <label class="field-label" for="rq-name">{{ t('signup.name') }}</label>
          <input
            id="rq-name"
            class="input h-11"
            autocomplete="name"
            [formField]="requestForm.name"
          />
          @if (requestForm.name().touched() && requestForm.name().invalid()) {
            <p class="field-error">{{ t($any(requestForm.name().errors()[0].message)) }}</p>
          }
        </div>
        <div>
          <label class="field-label" for="rq-company">{{ t('request.company') }}</label>
          <input
            id="rq-company"
            class="input h-11"
            autocomplete="organization"
            [formField]="requestForm.company"
          />
          @if (requestForm.company().touched() && requestForm.company().invalid()) {
            <p class="field-error">
              {{ t($any(requestForm.company().errors()[0].message)) }}
            </p>
          }
        </div>
        <div class="grid gap-3.5">
          <div>
            <label class="field-label" for="rq-email">{{ t('login.email') }}</label>
            <input
              id="rq-email"
              type="email"
              class="input h-11"
              autocomplete="email"
              [formField]="requestForm.email"
            />
            @if (requestForm.email().touched() && requestForm.email().invalid()) {
              <p class="field-error">
                {{ t($any(requestForm.email().errors()[0].message)) }}
              </p>
            }
          </div>
          <div>
            <label class="field-label" for="rq-phone"
              >{{ t('request.phone') }}
              <span class="font-normal text-ink-3">({{ t('request.optional') }})</span></label
            >
            <input
              id="rq-phone"
              type="tel"
              class="input h-11"
              autocomplete="tel"
              [formField]="requestForm.phone"
            />
            @if (requestForm.phone().touched() && requestForm.phone().invalid()) {
              <p class="field-error">
                {{ t($any(requestForm.phone().errors()[0].message)) }}
              </p>
            }
          </div>
        </div>
        <div>
          <label class="field-label" for="rq-message"
            >{{ t('request.message') }}
            <span class="font-normal text-ink-3">({{ t('request.optional') }})</span></label
          >
          <textarea
            id="rq-message"
            class="input min-h-20 resize-y py-2"
            rows="3"
            aria-describedby="rq-message-hint"
            [formField]="requestForm.message"
          ></textarea>
          <p id="rq-message-hint" class="mt-1 text-[0.8125rem] text-ink-3">
            {{ t('request.messageHint') }}
          </p>
        </div>
        <!-- Trampa para bots: fuera de la vista y del orden de tabulación; una persona no la ve -->
        <div class="absolute -left-[9999px] size-px overflow-hidden" aria-hidden="true">
          <label for="rq-website">{{ t('request.trap') }}</label>
          <input
            id="rq-website"
            tabindex="-1"
            autocomplete="off"
            [value]="trap()"
            (input)="trap.set($any($event.target).value)"
          />
        </div>
        @if (formError(); as err) {
          <p
            class="rounded-lg bg-ribbon-soft px-3 py-2 text-[0.8125rem] font-medium text-ribbon"
            role="alert"
          >
            {{ t(err) }}
          </p>
        }
        <!-- Aviso en el momento de recoger los datos (CCPA) -->
        <p class="text-[0.8125rem] text-ink-2">
          {{ t('request.privacy') }}
          <a routerLink="/privacy" class="font-semibold text-pen underline underline-offset-2 hover:text-pen-strong">{{ t('request.privacyLink') }}</a>
        </p>
        <button
          type="submit"
          class="btn-primary h-11 w-full text-[0.9375rem]"
          [disabled]="requestForm().submitting()"
        >
          {{ requestForm().submitting() ? t('request.sending') : t('request.submit') }}
        </button>
      </form>
      <p class="text-center text-[0.8125rem] text-ink-2">
        {{ t('request.haveAccess') }}
        <a routerLink="/login" class="font-semibold text-pen hover:underline">{{
          t('login.enter')
        }}</a>
      </p>
    }
  `,
})
export class RequestAccess {
  protected readonly t = t;
  protected readonly formError = signal<I18nKey | null>(null);

  /** Solicitar acceso: otro modelo, para no mezclar el nombre con el de crear contraseña. */
  protected readonly requestModel = signal({
    name: '',
    company: '',
    // La landing (crmlead.app) manda aquí el email que se escribió en ella (`?email=`).
    email: prefillEmail(inject(ActivatedRoute).snapshot.queryParamMap.get('email')),
    phone: '',
    message: '',
  });
  protected readonly requestForm = form(this.requestModel, (p) => {
    required(p.name, { message: 'signup.nameRequired' });
    maxLength(p.name, 120, { message: 'request.err.invalid' });
    required(p.company, { message: 'request.companyRequired' });
    maxLength(p.company, 160, { message: 'request.err.invalid' });
    maxLength(p.email, 160, { message: 'request.err.invalid' });
    maxLength(p.message, 1000, { message: 'request.err.invalid' });
    required(p.email, { message: 'form.emailRequired' });
    email(p.email, { message: 'form.emailInvalid' });
    validate(p.phone, ({ value }) =>
      !value().trim() || /^[\d\s()+.-]{6,}$/.test(value().trim())
        ? null
        : { kind: 'phone', message: 'request.phoneInvalid' },
    );
  });
  /** Trampa para bots (campo invisible) y cuándo se abrió el formulario. */
  protected readonly trap = signal('');
  private openedAt = Date.now();
  /** Tras enviar: a quién y a qué email se le responderá. */
  protected readonly requestSent = signal<{ name: string; email: string } | null>(null);

  protected async request(event: Event): Promise<void> {
    event.preventDefault();
    this.formError.set(null);
    await submit(this.requestForm, async () => {
      const r = this.requestModel();
      try {
        await sendAccessRequest({
          ...r,
          lang: lang(),
          website: this.trap(),
          elapsedMs: Date.now() - this.openedAt,
        });
        this.requestSent.set({ name: r.name.trim().split(/\s+/)[0], email: r.email.trim().toLowerCase() });
      } catch (err) {
        const code = err instanceof AccessRequestError ? err.code : 'send';
        this.formError.set(code === 'rate' ? 'request.err.rate' : code === 'invalid' ? 'request.err.invalid' : 'request.err.send');
      }
      return undefined;
    });
  }
}

/** Email que llega en la URL desde la landing: solo si parece un email y no es enorme. */
export function prefillEmail(value: string | null): string {
  const v = (value ?? '').trim();
  return v.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : '';
}
