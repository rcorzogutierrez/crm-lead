import { FieldDef, emptyField } from './custom-fields';
import { dateAlerts } from './date-alerts';

const now = new Date(2026, 11, 21, 10, 0);
const renewal: FieldDef = { ...emptyField('sale', 'ren'), label: 'Renovación', type: 'date', alertDays: 30 };
const expiry: FieldDef = { ...emptyField('contact', 'lic'), label: 'Vence licencia', type: 'date', alertDays: 15 };

function lead(id: string, p: Record<string, unknown> = {}) {
  return {
    id,
    contactId: 'c1',
    name: 'María',
    stage: 'won' as const,
    wonAt: new Date(2025, 11, 1),
    custom: {},
    assigneeId: 'u1',
    nextFollowUpAt: null,
    serviceId: 'auto',
    serviceName: 'Seguro de auto',
    quantity: 1,
    unitPrice: 100,
    priceAck: null,
    extras: [],
    ...p,
  };
}

describe('dateAlerts', () => {
  it('lista las ventas dentro del aviso o vencidas hace poco, de la más urgente a la menos', () => {
    const out = dateAlerts(
      [renewal],
      [
        lead('soon', { custom: { ren: '2027-01-08' } }),
        lead('past', { custom: { ren: '2026-11-02' }, contactId: 'c2', serviceId: 'vida' }),
        lead('far', { custom: { ren: '2027-06-01' }, contactId: 'c3' }),
        lead('old', { custom: { ren: '2026-08-01' }, contactId: 'c4' }),
        lead('open', { custom: { ren: '2026-12-30' }, contactId: 'c5', stage: 'proposal' }),
      ],
      [],
      now,
    );
    expect(out.map((a) => a.leadId)).toEqual(['past', 'soon']);
    expect(out[0].due.state).toBe('past');
    expect(out[1].what).toBe('Seguro de auto');
  });

  it('deja de avisar si el contacto volvió a comprar el mismo servicio después', () => {
    const out = dateAlerts(
      [renewal],
      [lead('a', { custom: { ren: '2027-01-08' } }), lead('b', { wonAt: new Date(2026, 11, 20), custom: { ren: '2028-01-08' } })],
      [],
      now,
    );
    expect(out).toEqual([]);
  });

  it('respeta los servicios del campo y los campos archivados', () => {
    const onlyLife = { ...renewal, services: ['vida'] };
    expect(dateAlerts([onlyLife], [lead('a', { custom: { ren: '2027-01-08' } })], [], now)).toEqual([]);
    expect(dateAlerts([{ ...renewal, archived: true }], [lead('a', { custom: { ren: '2027-01-08' } })], [], now)).toEqual([]);
  });

  it('incluye fechas del contacto, salvo contactos archivados', () => {
    const contacts = [
      { id: 'c1', name: 'Jorge', custom: { lic: '2026-12-31' }, assigneeId: 'u2', archived: false },
      { id: 'c2', name: 'Ana', custom: { lic: '2026-12-25' }, assigneeId: 'u2', archived: true },
    ];
    const out = dateAlerts([expiry], [], contacts, now);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ contactId: 'c1', leadId: null, name: 'Jorge' });
  });
});
