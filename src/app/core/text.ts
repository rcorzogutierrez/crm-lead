// Normalizar textos para buscar y para detectar contactos repetidos.

import { normalizePhone } from './phone';

export const normEmail = (s: string) => s.trim().toLowerCase();
/** Mismo criterio que la entrada web (`functions/src/intake-core.ts`): algo@dominio.ext, sin espacios. */
export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
export const normalizeText = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export const phoneDigits = (s: string) => s.replace(/\D/g, '');

/**
 * Dos teléfonos coinciden si, ya normalizados (+1 por defecto), sus dígitos son iguales o uno
 * termina en el otro (un prefijo de país distinto escrito a mano).
 */
export function samePhone(a: string, b: string): boolean {
  const x = phoneDigits(normalizePhone(a));
  const y = phoneDigits(normalizePhone(b));
  if (x.length < 7 || y.length < 7) return false;
  return x === y || x.endsWith(y) || y.endsWith(x);
}
