// Teléfonos: se guardan en formato internacional (E.164, "+13055589114") y se muestran como
// "(305) 558-9114". Diez dígitos de EE. UU./Canadá sin prefijo llevan +1. Lo que no se
// reconoce (una extensión, un número corto) se guarda tal como se escribió.
// functions/src/phone.ts copia normalizePhone, formatPhone y telHref: un cambio aquí se repite allí.

/** Número de EE. UU./Canadá: área y central empiezan por 2–9. */
const NANP = /^[2-9]\d{2}[2-9]\d{6}$/;

/** Formato de guardado: "+13055589114", o el texto tal cual si no se reconoce. */
export function normalizePhone(raw: string): string {
  const text = raw.trim();
  if (!text) return '';
  // Letras (una extensión "ext 12", una nota): no se toca.
  if (/[a-z]/i.test(text)) return text;
  let digits = text.replace(/\D/g, '');
  const international = text.startsWith('+') || text.startsWith('00');
  if (international) {
    if (!text.startsWith('+')) digits = digits.slice(2);
    return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : text;
  }
  if (NANP.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1') && NANP.test(digits.slice(1))) return `+${digits}`;
  return text;
}

/** Para mostrar: "(305) 558-9114" si es de EE. UU./Canadá; si no, tal como se guardó. */
export function formatPhone(stored: string): string {
  const n = normalizePhone(stored);
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(n);
  return m && NANP.test(n.slice(2)) ? `(${m[1]}) ${m[2]}-${m[3]}` : n;
}

/** Enlace `tel:` (con +1 si hacía falta), o null si no parece un teléfono. */
export function telHref(phone: string): string | null {
  const n = normalizePhone(phone);
  const target = n.startsWith('+') ? n : n.replace(/[^\d+]/g, '');
  return target.replace(/\D/g, '').length >= 6 ? `tel:${target}` : null;
}

/** Enlace de WhatsApp: necesita el código de país, que el +1 por defecto completa. */
export function whatsappHref(phone: string): string | null {
  const digits = normalizePhone(phone).replace(/\D/g, '');
  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

/**
 * Formato mientras se escribe: "(305) 558-9114" para números de diez dígitos sin prefijo y
 * "+1 (305) 558-9114" con +1. Otro prefijo internacional, letras o más dígitos de la cuenta
 * se dejan como están.
 */
export function formatPhoneTyping(value: string): string {
  if (/[a-z]/i.test(value)) return value;
  const plusOne = /^\s*\+\s*1/.test(value);
  if (value.trim().startsWith('+') && !plusOne) return value;
  const digits = value.replace(/\D/g, '').slice(plusOne ? 1 : 0);
  if (!digits || digits.length > 10 || (!plusOne && digits.startsWith('1'))) return value;
  const area = digits.slice(0, 3);
  const mid = digits.slice(3, 6);
  const end = digits.slice(6);
  let out = `(${area}`;
  if (digits.length > 3) out += `) ${mid}`;
  if (digits.length > 6) out += `-${end}`;
  return plusOne ? `+1 ${out}` : out;
}

/**
 * Texto que es un teléfono y nada más ("+17863202915", "(305) 558-9114", "305.558.9114"): solo
 * cifras y signos de teléfono, con 7 a 15 cifras. Sirve para que un nombre o una empresa no se
 * guarden con un número en vez del nombre (un "7-Eleven" o "Tienda 24" sí son nombres).
 */
export function looksLikePhone(text: string): boolean {
  const s = text.trim();
  if (!/^\+?[\d\s()./-]+$/.test(s)) return false;
  const digits = s.replace(/\D/g, '').length;
  return digits >= 7 && digits <= 15;
}
