import { describe, expect, it } from 'vitest';
import { prefillEmail } from './request-access';

describe('prefillEmail', () => {
  it('acepta el email que manda la landing', () => {
    expect(prefillEmail(' ana@empresa.com ')).toBe('ana@empresa.com');
  });
  it('ignora lo que no es un email', () => {
    expect(prefillEmail(null)).toBe('');
    expect(prefillEmail('hola')).toBe('');
    expect(prefillEmail('a b@c.com')).toBe('');
    expect(prefillEmail('x'.repeat(170) + '@a.com')).toBe('');
  });
});
