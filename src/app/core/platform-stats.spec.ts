import { Lead } from './models';
import { PlatformLead, PlatformMember, PlatformSite, directory, setupOf, tenantStats, trialCallAt } from './platform-stats';

const NOW = new Date(2026, 11, 5, 12, 0);
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

function lead(tenantId: string, p: Partial<Lead>): PlatformLead {
  return {
    tenantId,
    id: Math.random().toString(36).slice(2),
    name: 'X',
    company: '',
    email: '',
    phone: '',
    source: 'phone',
    stage: 'new',
    value: 0,
    assigneeId: 'u1',
    notes: '',
    lostReason: '',
    lostCode: null,
    extras: [],
    invoiceId: null,
    custom: {},
    nextFollowUpAt: null,
    lastContactAt: null,
    createdBy: 'u1',
    createdAt: daysAgo(60),
    updatedAt: null,
    contactId: null,
    serviceId: null,
    serviceName: '',
    detail: '',
    quantity: 1,
    unitPrice: 0,
    tier: 'bronze',
    tierPct: 3,
    priceAck: null,
    wonAt: null,
    lostAt: null,
    ...p,
  };
}

function member(tenantId: string, uid: string, p: Partial<PlatformMember> = {}): PlatformMember {
  return { tenantId, uid, email: `${uid}@x.com`, displayName: uid.toUpperCase(), photoURL: null, role: 'member', active: true, platform: false, ...p };
}

describe('tenantStats', () => {
  it('cuenta abiertos, sin próxima acción, vencidos, ganado en 30 días y web en 7 días por empresa', () => {
    const stats = tenantStats(
      [
        lead('a', { stage: 'new' }),
        lead('a', { stage: 'proposal', nextFollowUpAt: daysAgo(1) }),
        lead('a', { stage: 'contacted', nextFollowUpAt: daysAgo(-2), source: 'web', createdAt: daysAgo(3) }),
        lead('a', { stage: 'won', value: 500, wonAt: daysAgo(10) }),
        lead('a', { stage: 'won', value: 900, wonAt: daysAgo(40) }),
        lead('a', { stage: 'lost', source: 'web', createdAt: daysAgo(9) }),
        lead('b', { stage: 'won', value: 100, wonAt: daysAgo(1), updatedAt: daysAgo(1) }),
      ],
      [member('a', 'u1'), member('a', 'u2', { active: false }), member('b', 'u3')],
      NOW,
    );
    expect(stats.get('a')).toEqual({
      members: 1,
      open: 3,
      noNext: 1,
      overdue: 1,
      wonCount30: 1,
      won30: 500,
      web7: 1,
      lastActivity: daysAgo(3),
    });
    expect(stats.get('b')).toMatchObject({ members: 1, open: 0, wonCount30: 1, won30: 100, lastActivity: daysAgo(1) });
  });
});

describe('directory', () => {
  it('junta a la misma persona de varias empresas y le suma sus invitaciones', () => {
    const people = directory(
      [member('a', 'u1', { role: 'admin', displayName: 'Rafa' }), member('b', 'u1'), member('a', 'u2', { displayName: 'Ana', active: false })],
      [
        { tenantId: 'c', email: 'U1@x.com', role: 'admin' },
        { tenantId: 'a', email: 'u2@x.com', role: 'member' },
        { tenantId: 'c', email: 'nuevo@x.com', role: 'admin' },
      ],
      [
        { tenantId: 'a', uid: 'u1', signInAt: daysAgo(3) },
        { tenantId: 'b', uid: 'u1', signInAt: daysAgo(1) },
      ],
    );
    expect(people.map((p) => p.key)).toEqual(['u2', 'invite:nuevo@x.com', 'u1']);
    const rafa = people.find((p) => p.key === 'u1')!;
    expect(rafa.memberships).toEqual([
      { tenantId: 'a', role: 'admin', active: true, invited: false },
      { tenantId: 'b', role: 'member', active: true, invited: false },
      { tenantId: 'c', role: 'admin', active: false, invited: true },
    ]);
    expect(rafa.lastSignIn).toEqual(daysAgo(1));
    // Ana ya es miembro de "a": su invitación vieja no se duplica.
    expect(people.find((p) => p.key === 'u2')!.memberships).toHaveLength(1);
    expect(people.find((p) => p.key === 'invite:nuevo@x.com')!.uid).toBeNull();
  });
});

describe('setupOf', () => {
  const site = (tenantId: string, p: Partial<PlatformSite> = {}): PlatformSite => ({ tenantId, id: 's', active: true, receivedCount: 0, ...p });

  it('empieza por el admin, luego el sitio y luego el primer formulario', () => {
    expect(setupOf('a', [], []).next).toBe('admin');
    // Un vendedor o un admin sin acceso no cuentan.
    expect(setupOf('a', [member('a', 'u1'), member('a', 'u2', { role: 'admin', active: false })], []).next).toBe('admin');
    const admins = [member('a', 'u1', { role: 'admin' })];
    expect(setupOf('a', admins, [site('a', { active: false }), site('b')]).next).toBe('site');
    expect(setupOf('a', admins, [site('a')]).next).toBe('form');
    expect(setupOf('a', admins, [site('a', { receivedCount: 3 })])).toEqual({ admin: true, site: true, form: true, next: null });
  });

  it('el super-admin que entró cuenta como admin con acceso', () => {
    expect(setupOf('a', [member('a', 'rafa', { role: 'admin', platform: true })], []).next).toBe('site');
  });
});

describe('trialCallAt', () => {
  it('llama a los 30 días a las 10:00', () => {
    const d = trialCallAt(new Date(2026, 11, 24, 16, 45));
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2027, 0, 23, 10, 0]);
  });
});
