import { describe, expect, it } from 'vitest';
import { LEGAL } from '../../core/legal';
import { legalPieces } from './legal-page';
import { legalEn } from './legal.en';
import { legalEs } from './legal.es';

describe('textos legales', () => {
  it('convierte {email} y los otros documentos en enlaces y rellena los datos', () => {
    expect(legalPieces('Escribe a {operator}: {email}. Ver los {terms}.')).toEqual([
      { text: `Escribe a ${LEGAL.operator}: ` },
      { mail: LEGAL.email },
      { text: '. Ver los ' },
      { doc: 'terms' },
      { text: '.' },
    ]);
  });

  it('los dos idiomas tienen las mismas secciones en el mismo orden', () => {
    for (const doc of ['privacy', 'terms'] as const) {
      expect(legalEn[doc].sections.map((s) => s.id)).toEqual(legalEs[doc].sections.map((s) => s.id));
      expect(legalEn[doc].summary.length).toBe(legalEs[doc].summary.length);
    }
  });

  it('no deja marcadores sin sustituir', () => {
    const all = JSON.stringify([legalEs, legalEn]);
    const unknown = [...all.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => !['operator', 'state', 'city', 'app', 'email', 'privacy', 'terms'].includes(k));
    expect(unknown).toEqual([]);
  });
});
