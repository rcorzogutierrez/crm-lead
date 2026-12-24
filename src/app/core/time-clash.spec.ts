import { FollowUp } from './models';
import { clashOf, clashesAt, nextFreeSlot } from './time-clash';

function fu(id: string, h: number, m: number, p: Partial<FollowUp> = {}): FollowUp {
  return {
    id,
    leadId: 'l-' + id,
    leadName: id,
    company: '',
    assigneeId: 'u1',
    dueAt: new Date(2026, 11, 24, h, m),
    channel: 'call',
    note: '',
    status: 'pending',
    createdBy: 'u1',
    completedAt: null,
    ...p,
  };
}

const at = (h: number, m: number) => new Date(2026, 11, 24, h, m);

describe('time-clash', () => {
  const octavio = fu('octavio', 10, 15);
  const dany = fu('dany', 10, 15);
  const cienfuegos = fu('cienfuegos', 10, 45);
  const list = [cienfuegos, dany, octavio];

  it('choca a menos de 15 min, del mismo responsable, sin la que se mueve', () => {
    expect(clashesAt(at(10, 15), list, 'u1').map((f) => f.id)).toEqual(['dany', 'octavio']);
    expect(clashesAt(at(10, 20), list, 'u1', 'dany').map((f) => f.id)).toEqual(['octavio']);
    expect(clashesAt(at(10, 30), list, 'u1')).toEqual([]);
    expect(clashesAt(at(10, 0), list, 'u1')).toEqual([]);
    expect(clashesAt(at(10, 15), list, 'u2')).toEqual([]);
  });

  it('no cuenta las hechas ni las descartadas', () => {
    const done = fu('x', 9, 0, { status: 'done' });
    const cancelled = fu('y', 9, 0, { status: 'cancelled' });
    expect(clashesAt(at(9, 0), [done, cancelled], 'u1')).toEqual([]);
  });

  it('propone el siguiente cuarto de hora libre', () => {
    expect(nextFreeSlot(at(10, 15), list, 'u1')).toEqual(at(10, 30));
    expect(nextFreeSlot(at(10, 20), list, 'u1')).toEqual(at(10, 30));
    // 10:30 libre pero 10:45 no: desde 10:40 salta a 11:00
    expect(nextFreeSlot(at(10, 40), list, 'u1')).toEqual(at(11, 0));
  });

  it('salta los tramos seguidos que están ocupados', () => {
    const full = [fu('a', 9, 0), fu('b', 9, 15), fu('c', 9, 30)];
    expect(nextFreeSlot(at(9, 0), full, 'u1')).toEqual(at(9, 45));
  });

  it('clashOf junta con quién choca y el hueco', () => {
    expect(clashOf(at(10, 30), list, 'u1')).toBeNull();
    const c = clashOf(at(10, 15), list, 'u1', 'octavio')!;
    expect(c.with.map((f) => f.id)).toEqual(['dany']);
    expect(c.next).toEqual(at(10, 30));
  });
});
