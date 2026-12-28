// Un teléfono de EE. UU. distinto en cada prueba. La captura reconoce un contacto repetido por su
// teléfono, así que dos pruebas con el mismo número acababan en el mismo contacto (pasó el 24 y el 28 dic 2026).
let last = 0;

export interface TestPhone {
  /** Lo que se escribe en el campo: diez dígitos. */
  digits: string;
  /** Cómo se guarda y cómo va en el enlace tel: (+1…). */
  e164: string;
  /** Cómo se ve en pantalla: (305) 555-0123. */
  display: string;
}

/**
 * Un número 305-NXX-XXXX que no se repite en la ejecución (hora en ms + un contador, más un poco de azar).
 * La central (NXX) empieza por 2–9, como exige el plan de numeración y `normalizePhone`.
 */
export function testPhone(): TestPhone {
  last = Math.max(last + 1, Date.now());
  const rest = String((last + Math.floor(Math.random() * 1000) * 1e4) % 1e6).padStart(6, '0');
  const n = `${2 + (Math.floor(last / 1e6) % 8)}${rest}`;
  const digits = `305${n}`;
  return { digits, e164: `+1${digits}`, display: `(305) ${n.slice(0, 3)}-${n.slice(3)}` };
}
