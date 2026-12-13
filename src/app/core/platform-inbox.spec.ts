import { Lead } from './models';
import { PlatformLead } from './platform-stats';
import { byDay, inboxItems, unreadCount } from './platform-inbox';

const NOW = new Date(2026, 11, 13, 12, 0);
const hoursAgo = (n: number) => new Date(NOW.getTime() - n * 3_600_000);

function lead(id: string, tenantId: string, p: Partial<Lead>): PlatformLead {
  return { id, tenantId, name: id, source: 'phone', stage: 'new', createdBy: 'ana', createdAt: hoursAgo(1), ...p } as PlatformLead;
}

describe('Avisos de la plataforma', () => {
  const leads = [
    lead('viejo', 'a', { createdAt: hoursAgo(24 * 20) }),
    lead('web', 'adrian', { source: 'web', createdBy: 'rafa', createdAt: hoursAgo(2) }),
    lead('mio', 'a', { createdBy: 'rafa', createdAt: hoursAgo(3) }),
    lead('ana', 'danaidy', { createdAt: hoursAgo(30) }),
    lead('sin-fecha', 'a', { createdAt: null }),
  ];

  it('muestra lo nuevo de todas las empresas, del más reciente al más antiguo', () => {
    const items = inboxItems(leads, 'rafa', null, NOW);
    // Lo de hace 20 días queda fuera; lo que él creó a mano no le avisa, lo de la web sí.
    expect(items.map((i) => i.lead.id)).toEqual(['web', 'ana']);
  });

  it('lo nuevo es lo que llegó después de su última visita (sin visita, la última semana)', () => {
    expect(unreadCount(inboxItems(leads, 'rafa', null, NOW))).toBe(2);
    const items = inboxItems(leads, 'rafa', hoursAgo(10), NOW);
    expect(items.map((i) => i.unread)).toEqual([true, false]);
    expect(unreadCount(items)).toBe(1);
  });

  it('agrupa por día', () => {
    const days = byDay(inboxItems(leads, 'rafa', null, NOW));
    expect(days.map((d) => d.items.map((i) => i.lead.id))).toEqual([['web'], ['ana']]);
  });
});
