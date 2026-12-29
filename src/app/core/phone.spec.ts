import { describe, expect, it } from 'vitest';
import { formatPhone, formatPhoneTyping, normalizePhone, looksLikePhone, telHref, whatsappHref } from './phone';
import { samePhone } from './text';

describe('normalizePhone', () => {
  it('pone +1 a diez dígitos de EE. UU. escritos de cualquier forma', () => {
    for (const raw of ['305 558 9114', '(305) 558-9114', '305.558.9114', '3055589114', ' 305-558-9114 ']) {
      expect(normalizePhone(raw)).toBe('+13055589114');
    }
  });

  it('acepta el 1 delante, con o sin +', () => {
    expect(normalizePhone('1 305 558 9114')).toBe('+13055589114');
    expect(normalizePhone('+1 (305) 558-9114')).toBe('+13055589114');
    expect(normalizePhone('+13055589114')).toBe('+13055589114');
  });

  it('respeta otro prefijo internacional (+ o 00)', () => {
    expect(normalizePhone('+52 55 1234 5678')).toBe('+525512345678');
    expect(normalizePhone('0052 55 1234 5678')).toBe('+525512345678');
  });

  it('deja tal cual lo que no reconoce', () => {
    expect(normalizePhone('')).toBe('');
    expect(normalizePhone('305 558 9114 ext 12')).toBe('305 558 9114 ext 12');
    expect(normalizePhone('558 9114')).toBe('558 9114');
    // Diez dígitos que no son de EE. UU. (la central empieza por 1): sin +1 inventado.
    expect(normalizePhone('55 1123 4567')).toBe('55 1123 4567');
  });

  it('es idempotente', () => {
    for (const raw of ['(305) 558-9114', '+52 55 1234 5678', '558 9114']) {
      expect(normalizePhone(normalizePhone(raw))).toBe(normalizePhone(raw));
    }
  });
});

describe('formatPhone', () => {
  it('muestra los de EE. UU. como (305) 558-9114', () => {
    expect(formatPhone('+13055589114')).toBe('(305) 558-9114');
    expect(formatPhone('305 558 9114')).toBe('(305) 558-9114');
  });

  it('muestra el resto como se guardó', () => {
    expect(formatPhone('+525512345678')).toBe('+525512345678');
    expect(formatPhone('558 9114')).toBe('558 9114');
  });
});

describe('enlaces', () => {
  it('tel: y WhatsApp llevan el código de país', () => {
    expect(telHref('(305) 558-9114')).toBe('tel:+13055589114');
    expect(whatsappHref('(305) 558-9114')).toBe('https://wa.me/13055589114');
    expect(whatsappHref('+52 55 1234 5678')).toBe('https://wa.me/525512345678');
  });

  it('sin número no hay enlace', () => {
    expect(telHref('')).toBeNull();
    expect(whatsappHref('123')).toBeNull();
  });
});

describe('formatPhoneTyping', () => {
  it('da formato a medida que se escribe', () => {
    expect(formatPhoneTyping('3')).toBe('(3');
    expect(formatPhoneTyping('3055')).toBe('(305) 5');
    expect(formatPhoneTyping('3055589')).toBe('(305) 558-9');
    expect(formatPhoneTyping('3055589114')).toBe('(305) 558-9114');
    expect(formatPhoneTyping('305-558-9114')).toBe('(305) 558-9114');
    expect(formatPhoneTyping('+1 305 558 9114')).toBe('+1 (305) 558-9114');
  });

  it('no toca otros prefijos, extensiones ni números de más', () => {
    expect(formatPhoneTyping('+52 55 1234')).toBe('+52 55 1234');
    expect(formatPhoneTyping('305 558 9114 ext')).toBe('305 558 9114 ext');
    expect(formatPhoneTyping('30555891145')).toBe('30555891145');
    expect(formatPhoneTyping('1305')).toBe('1305');
  });
});

describe('samePhone', () => {
  it('reconoce el mismo número escrito distinto', () => {
    expect(samePhone('305 558 9114', '(305) 558-9114')).toBe(true);
    expect(samePhone('+13055589114', '305.558.9114')).toBe(true);
    expect(samePhone('305 558 9114', '305 558 9115')).toBe(false);
  });
});

describe('looksLikePhone', () => {
  it('reconoce un teléfono escrito de cualquier forma', () => {
    for (const s of ['+17863202915', '(305) 558-9114', '305.558.9114', '305 558 9114', '00 52 55 1234 5678', '5581234']) {
      expect(looksLikePhone(s)).toBe(true);
    }
  });
  it('deja pasar nombres, aunque lleven cifras', () => {
    for (const s of ['Ktrachos Mini Market', '7-Eleven', 'Tienda 24', '1-800-Flowers', '305 Market', '', '123', '2024']) {
      expect(looksLikePhone(s)).toBe(false);
    }
  });
});
