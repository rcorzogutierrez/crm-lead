import type { Lang } from './i18n/i18n';

/**
 * "Solicitar acceso" del login: manda la solicitud a la función `accessRequest`
 * (`POST /api/access-request`, ruta de Hosting), la misma que «Hablemos» de la landing.
 * No necesita cuenta. `website` (trampa invisible) y `elapsedMs` son el filtro de bots.
 */
export interface AccessRequestInput {
  name: string;
  /** Desde dónde se manda (en la app, siempre el login). */
  from: 'login';
  company: string;
  email: string;
  phone: string;
  message: string;
  lang: Lang;
  website: string;
  elapsedMs: number;
}

export class AccessRequestError extends Error {
  constructor(readonly code: 'rate' | 'invalid' | 'send') {
    super(code);
  }
}

export async function sendAccessRequest(input: AccessRequestInput, fetchImpl: typeof fetch = fetch): Promise<void> {
  let res: Response;
  try {
    res = await fetchImpl('/api/access-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
  } catch {
    throw new AccessRequestError('send');
  }
  if (res.ok) return;
  if (res.status === 429) throw new AccessRequestError('rate');
  if (res.status === 400) throw new AccessRequestError('invalid');
  throw new AccessRequestError('send');
}
