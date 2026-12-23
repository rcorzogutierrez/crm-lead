import { AgendaEntry, FollowUp, Lead, ProspectEntry } from './models';
import { customRange } from './reports';
import { workByMember, workItems, workSummary } from './work-log';

const day = (d: number, h = 10) => new Date(2026, 11, d, h);
const range = customRange(day(22), day(22));

function lead(p: Partial<Lead>): Lead {
  return {
    id: 'l', name: 'Ana', company: '', email: '', phone: '', source: 'web', stage: 'new', value: 0, assigneeId: 'u1',
    notes: '', lostReason: '', lostCode: null, extras: [], invoiceId: null, custom: {}, nextFollowUpAt: null,
    lastContactAt: null, createdBy: 'u1', createdAt: null, updatedAt: null, contactId: null, serviceId: null,
    serviceName: '', detail: '', quantity: 1, unitPrice: 0, tier: 'bronze', tierPct: 3, priceAck: null, wonAt: null,
    lostAt: null, ...p,
  };
}

function fu(p: Partial<FollowUp>): FollowUp {
  return {
    id: 'f', leadId: 'l', leadName: 'Ana', company: 'Acme', assigneeId: 'u1', dueAt: day(21), channel: 'call', note: '',
    status: 'done', createdBy: 'u1', completedAt: null, ...p,
  };
}

const entry = (p: Partial<ProspectEntry>): ProspectEntry => ({ id: 'p', contactId: 'c', name: 'Taller', action: 'no-answer', by: 'u1', at: null, ...p });

describe('work-log', () => {
  const src = {
    followups: [
      fu({ id: 'a', completedAt: day(22, 9), outcome: 'Quiere precio' }),
      fu({ id: 'b', completedAt: day(22, 11), channel: 'whatsapp', assigneeId: 'u2' }),
      fu({ id: 'c', completedAt: day(21) }), // otro día
      fu({ id: 'd', completedAt: day(22), status: 'cancelled' }),
    ],
    leads: [
      lead({ id: 'n', createdAt: day(22, 8) }),
      lead({ id: 'i', createdAt: day(22, 12), source: 'list' }),
      lead({ id: 's', createdAt: day(22, 13), stage: 'lost', lostCode: 'spam' }),
    ],
    prospecting: [
      entry({ id: '1', at: day(22, 14) }),
      entry({ id: '2', at: day(22, 15), action: 'discarded' }),
      entry({ id: '3', at: day(22, 16), action: 'completed', by: 'u2' }),
      entry({ id: '4', at: null }), // aún sin hora del servidor
    ],
  };

  it('junta lo hecho en el rango, lo más reciente primero, sin spam ni cancelados', () => {
    const items = workItems(src, range);
    expect(items.map((x) => x.id)).toEqual(['p-3', 'p-2', 'p-1', 'l-i', 'f-b', 'f-a', 'l-n']);
    expect(items.find((x) => x.id === 'f-a')).toMatchObject({ kind: 'followup', name: 'Ana · Acme', note: 'Quiere precio', leadId: 'l' });
    expect(items.find((x) => x.id === 'l-i')!.kind).toBe('interested');
  });

  it('filtra por persona y resume por tipo y canal', () => {
    const s = workSummary(workItems(src, range, 'u1'));
    expect(s).toEqual({
      followups: 1,
      contacted: 1,
      missed: 0,
      byChannel: [{ channel: 'call', count: 1, missed: 0 }],
      snoozed: 0,
      dropped: 0,
      notes: 0,
      deals: 1,
      interested: 1,
      noAnswer: 1,
      discarded: 1,
      completed: 0,
      total: 5,
    });
  });

  it('agrupa por persona, la más activa primero', () => {
    const rows = workByMember(workItems(src, range));
    expect(rows.map((r) => [r.uid, r.summary.total])).toEqual([
      ['u1', 5],
      ['u2', 2],
    ]);
  });

  describe('la agenda: sin contestar, pospuestos y descartados', () => {
    const agenda = (p: Partial<AgendaEntry>): AgendaEntry => ({
      id: 'g', action: 'snoozed', followupId: 'f', leadId: 'l', name: 'Dany · Food Giant', channel: 'call',
      body: '', from: day(22, 11), to: day(22, 13), by: 'u1', at: day(22, 11), ...p,
    });
    const day22 = {
      followups: [
        fu({ id: 'a', completedAt: day(22, 9), outcome: 'Quiere precio' }),
        fu({ id: 'm', completedAt: day(22, 11), result: 'no-answer', outcome: 'No contestó (intento 1)…' }),
        fu({ id: 'v', completedAt: day(22, 12), result: 'voicemail' }),
        fu({ id: 'w', completedAt: day(22, 13), channel: 'whatsapp' }),
      ],
      leads: [],
      prospecting: [entry({ id: '1', at: day(22, 14) })],
      agenda: [
        agenda({ id: 's1' }),
        agenda({ id: 's2', at: day(22, 15) }),
        agenda({ id: 'd1', action: 'discarded', to: null, at: day(22, 16) }),
        agenda({ id: 'x', at: day(21) }), // otro día
      ],
    };

    it('una llamada sin contestar cuenta como llamada y como «no contesta», sin su texto automático', () => {
      const items = workItems(day22, range);
      expect(items.find((x) => x.id === 'f-m')).toMatchObject({ kind: 'missed', result: 'no-answer', note: undefined });
      expect(items.find((x) => x.id === 'f-v')!.result).toBe('voicemail');
      const s = workSummary(items);
      expect(s.followups).toBe(4);
      expect(s.contacted).toBe(2);
      expect(s.missed).toBe(2);
      expect(s.noAnswer).toBe(3); // 2 de la agenda + 1 de Por llamar
      expect(s.byChannel).toEqual([
        { channel: 'call', count: 3, missed: 2 },
        { channel: 'whatsapp', count: 1, missed: 0 },
      ]);
    });

    it('cuenta lo pospuesto y lo descartado del rango, sin contarlo como contacto', () => {
      const items = workItems(day22, range);
      expect(items.find((x) => x.id === 'a-s1')).toMatchObject({ kind: 'snoozed', to: day(22, 13), leadId: 'l' });
      const s = workSummary(items);
      expect(s.snoozed).toBe(2);
      expect(s.dropped).toBe(1);
      expect(s.contacted).toBe(2);
      expect(s.total).toBe(8);
    });

    it('lo registrado en la ficha sin tarea cuenta como contactado (o como nota), con lo que se escribió', () => {
      const items = workItems(
        {
          ...day22,
          agenda: [
            agenda({ id: 'c', action: 'logged', followupId: '', channel: 'whatsapp', body: 'Le mandé precios', to: null }),
            agenda({ id: 'n', action: 'logged', followupId: '', channel: 'note', body: 'Prefiere por la tarde', to: null }),
          ],
        },
        range,
      );
      expect(items.find((x) => x.id === 'a-c')).toMatchObject({ kind: 'followup', channel: 'whatsapp', note: 'Le mandé precios' });
      expect(items.find((x) => x.id === 'a-n')).toMatchObject({ kind: 'note', channel: undefined });
      const s = workSummary(items);
      expect(s.contacted).toBe(3);
      expect(s.notes).toBe(1);
      expect(s.byChannel.find((c) => c.channel === 'whatsapp')!.count).toBe(2);
    });
  });
});
