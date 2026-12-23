import { FollowUp } from './models';
import { weekAgenda, weekOf } from './week-agenda';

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
