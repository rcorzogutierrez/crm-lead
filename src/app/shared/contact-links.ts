/** Enlaces directos de contacto a partir del teléfono/email del lead. */
export { telHref, whatsappHref } from '../core/phone';

export function mailHref(email: string): string | null {
  return email.includes('@') ? `mailto:${email}` : null;
}

/** Búsqueda en Google Maps del negocio en su dirección ("" si no hay dirección). */
export function mapHref(address: string, name = ''): string {
  const a = address.trim();
  if (!a) return '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name.trim() ? `${name.trim()} ${a}` : a)}`;
}
