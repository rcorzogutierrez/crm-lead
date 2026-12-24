import { describe, expect, it } from 'vitest';
import { advancesOnContact } from './first-contact';

describe('advancesOnContact', () => {
  it('pasa de Nuevo a Contactado al hablar con el cliente', () => {
    for (const ch of ['call', 'whatsapp', 'email', 'meeting'] as const) expect(advancesOnContact('new', ch)).toBe(true);
  });

  it('una tarea o una nota no cuentan como contacto', () => {
    expect(advancesOnContact('new', 'task')).toBe(false);
    expect(advancesOnContact('new', 'note')).toBe(false);
  });

  it('solo mueve los negocios en Nuevo', () => {
    for (const st of ['contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost'] as const) {
      expect(advancesOnContact(st, 'call')).toBe(false);
    }
    expect(advancesOnContact(undefined, 'call')).toBe(false);
  });
});
