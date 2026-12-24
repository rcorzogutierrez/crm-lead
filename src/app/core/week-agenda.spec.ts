import { FollowUp } from './models';
import {
  crowded,
  quarterOf,
  shiftDue,
  slotAt,
  slotOpen,
  spreadHour,
  weekAgenda,
  weekOf,
} from './week-agenda';

function fu(dueAt: Date, p: Partial<FollowUp> = {}): FollowUp {
  return {
    id: String(dueAt.getTime()),
    leadId: 'l',
    leadName: '',
    company: '',
    assigneeId: 'u1',
    dueAt,
    channel: 'call',
    note: '',
    status: 'pending',
    createdBy: 'u1',
    completedAt: null,
    ...p,
  };
}

// Miércoles 23 de diciembre de 2026, 10:00.
const now = new Date(2026, 11, 23, 10, 0);

describe('agenda de la semana', () => {
  it('va de lunes a domingo, sea cual sea el día que se pida', () => {
    expect(weekOf(new Date(2026, 11, 27, 18))).toEqual({
      start: new Date(2026, 11, 21),
      end: new Date(2026, 11, 28),
    });
    const w = weekAgenda(now, [], [], now);
    expect(w.days.map((d) => d.date.getDate())).toEqual([21, 22, 23, 24, 25, 26, 27]);
    expect(w.days[2].isToday).toBe(true);
    expect(w.days[1].isPast).toBe(true);
    expect(w.hours).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    expect(w.peak).toBeNull();
  });

  it('ordena por hora, marca vencidas solo en días pasados y deja fuera otras semanas', () => {
    const pending = [
      fu(new Date(2026, 11, 22, 15)),
      fu(new Date(2026, 11, 22, 9, 30), { channel: 'email' }),
      fu(new Date(2026, 11, 24, 9)),
      fu(new Date(2026, 11, 24, 9, 45)),
      fu(new Date(2026, 11, 28, 9)), // la semana siguiente
    ];
    const w = weekAgenda(now, pending, [], now);
    const tue = w.days[1];
    expect(tue.items.map((i) => i.fu.dueAt.getHours())).toEqual([9, 15]);
    expect(tue.late).toBe(2);
    expect(tue.items.every((i) => i.late)).toBe(true);
    expect(w.days[3].byHour.get(9)?.length).toBe(2);
    expect(w.days[3].late).toBe(0);
    expect(w).toMatchObject({ total: 4, late: 2, done: 0 });
    expect(w.peak?.key).toBe('2026-12-22');
  });

  it('con "Pendientes" cuenta los hechos aparte y con "Con hechos" los pinta', () => {
    const done = [fu(new Date(2026, 11, 21, 11), { status: 'done' })];
    const pending = [fu(new Date(2026, 11, 25, 12))];
    const only = weekAgenda(now, pending, done, now, false);
    expect(only.days[0]).toMatchObject({ total: 0, done: 1 });
    expect(only).toMatchObject({ total: 1, done: 1 });

    const all = weekAgenda(now, pending, done, now, true);
    expect(all.days[0].items).toEqual([{ fu: done[0], done: true, late: false }]);
    expect(all.total).toBe(2);
  });

  it('amplía las horas si hay acciones temprano o tarde', () => {
    const w = weekAgenda(
      now,
      [fu(new Date(2026, 11, 26, 7)), fu(new Date(2026, 11, 26, 21))],
      [],
      now,
    );
    expect(w.hours[0]).toBe(7);
    expect(w.hours.at(-1)).toBe(21);
  });
});

describe('mover en la semana', () => {
  const day = new Date(2026, 11, 24);
  const item = (d: Date, p: Partial<FollowUp> = {}, done = false) => ({
    fu: fu(d, p),
    done,
    late: false,
  });

  it('reparte en tramos de 15 minutos', () => {
    expect(slotAt(day, 10, 2)).toEqual(new Date(2026, 11, 24, 10, 30));
    expect(quarterOf(0, 52)).toBe(0);
    expect(quarterOf(26, 52)).toBe(2);
    expect(quarterOf(60, 52)).toBe(3);
    expect(quarterOf(-4, 52)).toBe(0);
  });

  it('no deja soltar en un tramo que ya pasó, sí en el que está en curso', () => {
    const at = new Date(2026, 11, 23, 10, 20);
    expect(slotOpen(new Date(2026, 11, 23, 10, 15), at)).toBe(true);
    expect(slotOpen(new Date(2026, 11, 23, 10, 0), at)).toBe(false);
    expect(slotOpen(new Date(2026, 11, 22, 18, 0), at)).toBe(false);
  });

  it('mueve por tramos y por días conservando la hora', () => {
    const d = new Date(2026, 11, 24, 10, 0);
    expect(shiftDue(d, 15)).toEqual(new Date(2026, 11, 24, 10, 15));
    expect(shiftDue(d, -15)).toEqual(new Date(2026, 11, 24, 9, 45));
    expect(shiftDue(d, 0, 1)).toEqual(new Date(2026, 11, 25, 10, 0));
  });

  it('reparte las de una hora cada 15 minutos y solo devuelve las que cambian', () => {
    const at10 = new Date(2026, 11, 24, 10, 0);
    const items = [
      item(at10, { id: 'a' }),
      item(at10, { id: 'b' }),
      item(at10, { id: 'c' }),
      item(new Date(2026, 11, 24, 10, 0), { id: 'hecha' }, true),
    ];
    expect(crowded(items)).toBe(true);
    const moves = spreadHour(items, day, 10);
    expect(moves.map((m) => [m.fu.id, m.dueAt.getMinutes()])).toEqual([
      ['b', 15],
      ['c', 30],
    ]);
    expect(crowded([items[0], items[3]])).toBe(false);
  });

  it('con más de cuatro acorta el paso para que quepan en la hora', () => {
    const at = new Date(2026, 11, 24, 9, 0);
    const items = Array.from({ length: 6 }, (_, i) => item(at, { id: `x${i}` }));
    const moves = spreadHour(items, day, 9);
    expect(moves.map((m) => m.dueAt.getMinutes())).toEqual([10, 20, 30, 40, 50]);
  });
});
