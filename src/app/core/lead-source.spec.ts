import { describe, expect, it } from 'vitest';
import { leadSourceOf, pickableSources } from './models';

describe('leadSourceOf', () => {
  it('un negocio «web» que no entró por un sitio se creó a mano', () => {
    expect(leadSourceOf('web', false)).toBe('manual');
  });

  it('lo que entró por /api/intake (con origin) sigue siendo web', () => {
    expect(leadSourceOf('web', true)).toBe('web');
  });

  it('respeta los demás orígenes y da «otro» si falta', () => {
    expect(leadSourceOf('phone', false)).toBe('phone');
    expect(leadSourceOf('manual', false)).toBe('manual');
    expect(leadSourceOf(undefined, false)).toBe('other');
  });
});

describe('pickableSources', () => {
  it('no ofrece «Formulario web» al crear a mano', () => {
    const ids = pickableSources().map((s) => s.id);
    expect(ids).not.toContain('web');
    expect(ids).toContain('manual');
  });

  it('lo mantiene al editar un negocio que sí vino de la web', () => {
    expect(pickableSources('web').map((s) => s.id)).toContain('web');
  });
});
