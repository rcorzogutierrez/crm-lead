import { describe, expect, it } from 'vitest';
import { isStaleChunkError } from './stale-chunks';

describe('isStaleChunkError', () => {
  it('reconoce el fallo de un chunk que ya no está en el hosting', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/chunk-ABC.js'))).toBe(true);
    expect(isStaleChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleChunkError(new TypeError('error loading dynamically imported module'))).toBe(true);
  });

  it('no confunde otros errores de navegación', () => {
    expect(isStaleChunkError(new Error('Cannot match any routes'))).toBe(false);
    expect(isStaleChunkError(null)).toBe(false);
  });
});
