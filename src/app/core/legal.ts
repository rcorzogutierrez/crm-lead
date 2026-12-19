/**
 * Datos de quien ofrece CRM Lead, usados en la política de privacidad y los términos de uso
 * (`features/legal/`). Cambiar aquí y, si cambia el contenido de los textos, `LEGAL_UPDATED`.
 */
export const LEGAL = {
  /** Quién ofrece el servicio ("nosotros" en los textos). */
  operator: 'CS Premier Group Corp',
  /** Ciudad de su sede. */
  city: 'Homestead',
  /** Estado de EE. UU. cuyas leyes rigen los términos. */
  state: 'Florida',
  /** Email para privacidad, borrado de datos y dudas sobre los términos. */
  email: 'privacy@crmlead.app',
  /** Fecha de la versión vigente de los dos textos (AAAA-MM-DD). */
  updated: '2026-12-19',
} as const;
