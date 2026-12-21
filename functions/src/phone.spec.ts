import { describe, expect, it } from 'vitest';
import { formatPhone, normalizePhone, telHref } from './phone.js';

// Copia de src/app/core/phone.ts: lo básico para saber que no se ha separado.
describe('phone (funciones)', () => {
  it('normaliza, muestra y enlaza igual que la app', () => {
    expect(normalizePhone('(305) 558-9114')).toBe('+13055589114');
    expect(normalizePhone('+52 55 1234 5678')).toBe('+525512345678');
    expect(normalizePhone('558 9114')).toBe('558 9114');
    expect(formatPhone('+13055589114')).toBe('(305) 558-9114');
    expect(telHref('305 558 9114')).toBe('tel:+13055589114');
  });
});
