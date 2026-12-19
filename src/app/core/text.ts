// Normalizar textos para buscar y para detectar contactos repetidos.

export const normEmail = (s: string) => s.trim().toLowerCase();
export const normalizeText = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const phoneDigits = (s: string) => s.replace(/\D/g, '');

/** Dos teléfonos coinciden si sus dígitos son iguales o uno termina en el otro (prefijo de país). */
export function samePhone(a: string, b: string): boolean {
  const x = phoneDigits(a);
  const y = phoneDigits(b);
  if (x.length < 7 || y.length < 7) return false;
  return x === y || x.endsWith(y) || y.endsWith(x);
}
