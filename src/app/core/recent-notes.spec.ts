import { describe, expect, it } from 'vitest';
import { Activity } from './models';
import { recentNotes } from './recent-notes';

const a = (
  id: string,
  type: Activity['type'],
  body: string,
  extra: Partial<Activity> = {},
): Activity => ({
  id,
  type,
  body,
  createdBy: 'u1',
  createdAt: new Date(2026, 11, 22),
  ...extra,
});

describe('recentNotes', () => {
  it('deja solo lo anotado, en el mismo orden', () => {
    const list = [
      a('1', 'stage', 'new → contacted'),
      a('2', 'call', 'se le mandó el catálogo'),
      a('3', 'created', 'Catálogo'),
      a('4', 'note', 'Prefiere los martes'),
      a('5', 'pricing', 'Bronce'),
    ];
    expect(recentNotes(list).map((x) => x.id)).toEqual(['2', '4']);
  });

  it('se salta las llamadas sin contestar y las entradas vacías', () => {
    const list = [
      a('1', 'call', 'No contestó (intento 2)', { result: 'no-answer' }),
      a('2', 'whatsapp', '  '),
      a('3', 'email', 'Le escribí'),
    ];
    expect(recentNotes(list).map((x) => x.id)).toEqual(['3']);
  });

  it('corta en el máximo', () => {
    const list = ['1', '2', '3', '4'].map((id) => a(id, 'note', `nota ${id}`));
    expect(recentNotes(list).map((x) => x.id)).toEqual(['1', '2', '3']);
    expect(recentNotes(list, 1).map((x) => x.id)).toEqual(['1']);
  });
});
