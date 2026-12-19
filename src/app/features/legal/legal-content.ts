/**
 * Forma de los textos legales. Van fuera de `es.ts` / `en.ts` porque son largos y solo se leen
 * aquí: así se cargan con la página (lazy) y no pesan en el bundle inicial.
 *
 * En los textos, `{operator}`, `{state}` y `{app}` se sustituyen con `LEGAL`; `{email}` se pinta
 * como enlace de correo y `{privacy}` / `{terms}` como enlace al otro documento.
 */
export interface LegalSection {
  /** Ancla en la URL (`/privacy#rights`): en inglés y estable entre idiomas. */
  id: string;
  title: string;
  blocks: readonly LegalBlock[];
}

/** Un párrafo, o una lista; cada elemento puede llevar delante un término en negrita. */
export type LegalBlock = string | { list: readonly (string | readonly [term: string, text: string])[] };

export interface LegalDoc {
  title: string;
  /** Lo esencial en pocas líneas, antes del texto completo. */
  summary: readonly string[];
  sections: readonly LegalSection[];
}

export interface LegalTexts {
  privacy: LegalDoc;
  terms: LegalDoc;
}

export type LegalDocId = keyof LegalTexts;
