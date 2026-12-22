import { inMinutes } from './dates';

describe('inMinutes (posponer o programar en minutos u horas)', () => {
  it('suma los minutos y redondea hacia arriba a los 5 min', () => {
    const now = new Date(2026, 11, 22, 10, 16, 30);
    expect(inMinutes(120, now)).toEqual(new Date(2026, 11, 22, 12, 20));
    expect(inMinutes(15, now)).toEqual(new Date(2026, 11, 22, 10, 35));
  });

  it('una hora ya redonda se queda igual', () => {
    expect(inMinutes(60, new Date(2026, 11, 22, 10, 15))).toEqual(new Date(2026, 11, 22, 11, 15));
  });

  it('pasa al día siguiente si hace falta', () => {
    expect(inMinutes(120, new Date(2026, 11, 22, 23, 1))).toEqual(new Date(2026, 11, 23, 1, 5));
  });
});
