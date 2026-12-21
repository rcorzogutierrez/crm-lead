/** Enlaces directos de contacto a partir del teléfono/email del lead. */
export { telHref, whatsappHref } from '../core/phone';

export function mailHref(email: string): string | null {
  return email.includes('@') ? `mailto:${email}` : null;
}
