import { DueInfo, FieldDef, dueInfo, fieldsFor } from './custom-fields';
import { dealLines } from './deal-lines';
import type { Contact, Lead } from './models';

/**
 * "Fechas por vencer" de Hoy: las fechas de los campos propios con aviso (`alertDays`) que ya
 * entraron en su aviso o vencieron hace poco. Sirve igual para una renovación de póliza, el fin
 * de una garantía o la próxima revisión: nada de aquí conoce el sector. Puro y probado.
 */

/** Hasta cuántos días después de vencida sigue en la lista (luego se da por perdida o atendida). */
export const PAST_WINDOW_DAYS = 60;

export interface DateAlert {
  key: string;
  field: FieldDef;
  /** Fecha guardada (`AAAA-MM-DD`). */
  value: string;
  due: DueInfo;
  /** Venta (negocio ganado) o contacto que lleva la fecha. */
  leadId: string | null;
  contactId: string | null;
  name: string;
  /** Qué compró (solo en ventas). */
  what: string;
  assigneeId: string;
  /** Próxima acción ya programada en esa venta, si la hay. */
  nextFollowUpAt: Date | null;
}

type AlertLead = Pick<
  Lead,
  'id' | 'contactId' | 'name' | 'stage' | 'wonAt' | 'custom' | 'assigneeId' | 'nextFollowUpAt' | 'serviceId' | 'serviceName' | 'quantity' | 'unitPrice' | 'priceAck' | 'extras'
>;
type AlertContact = Pick<Contact, 'id' | 'name' | 'custom' | 'assigneeId' | 'archived'>;

function inWindow(d: DueInfo, def: FieldDef): boolean {
  return d.days >= -PAST_WINDOW_DAYS && d.days <= (def.alertDays ?? -1);
}

const serviceIds = (l: AlertLead) => dealLines(l).map((x) => x.serviceId).filter((s): s is string => !!s);

/**
 * Una venta deja de avisar si el mismo contacto compró después alguno de sus servicios
 * (la renovación quedó como venta nueva) o si alguien cambió la fecha (ya no cae en el aviso).
 */
export function dateAlerts(
  defs: readonly FieldDef[],
  leads: readonly AlertLead[],
  contacts: readonly AlertContact[],
  now: Date,
): DateAlert[] {
  const dated = (f: FieldDef) => f.type === 'date' && f.alertDays != null;
  const saleDefs = fieldsFor(defs, 'sale').filter(dated);
  const contactDefs = fieldsFor(defs, 'contact').filter(dated);
  const out: DateAlert[] = [];

  if (saleDefs.length) {
    const won = leads.filter((l) => l.stage === 'won');
    for (const l of won) {
      const ids = serviceIds(l);
      const renewed =
        !!l.contactId &&
        won.some(
          (o) =>
            o.id !== l.id &&
            o.contactId === l.contactId &&
            (o.wonAt?.getTime() ?? 0) > (l.wonAt?.getTime() ?? 0) &&
            serviceIds(o).some((s) => ids.includes(s)),
        );
      if (renewed) continue;
      for (const f of fieldsFor(saleDefs, 'sale', ids)) {
        const v = l.custom[f.id];
        const due = dueInfo(f, v, now);
        if (!due || !inWindow(due, f)) continue;
        out.push({
          key: `${l.id}:${f.id}`,
          field: f,
          value: v as string,
          due,
          leadId: l.id,
          contactId: l.contactId,
          name: l.name,
          what: dealLines(l).map((x) => x.serviceName).filter(Boolean).join(' + '),
          assigneeId: l.assigneeId,
          nextFollowUpAt: l.nextFollowUpAt,
        });
      }
    }
  }

  if (contactDefs.length) {
    for (const c of contacts) {
      if (c.archived) continue;
      for (const f of contactDefs) {
        const v = c.custom[f.id];
        const due = dueInfo(f, v, now);
        if (!due || !inWindow(due, f)) continue;
        out.push({
          key: `${c.id}:${f.id}`,
          field: f,
          value: v as string,
          due,
          leadId: null,
          contactId: c.id,
          name: c.name,
          what: '',
          assigneeId: c.assigneeId,
          nextFollowUpAt: null,
        });
      }
    }
  }

  return out.sort((a, b) => a.due.days - b.due.days || a.name.localeCompare(b.name));
}
