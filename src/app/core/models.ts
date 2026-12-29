import type { Person } from './contact-people';
import type { CustomValues } from './custom-fields';
import { I18nKey, t } from './i18n/i18n';
import type { DealLine } from './deal-lines';

/** Etapas del pipeline, en orden. `won` y `lost` son etapas cerradas. */
export type Stage = 'new' | 'contacted' | 'qualified' | 'proposal' | 'negotiation' | 'won' | 'lost';

export type LeadSource =
  | 'web'
  | 'whatsapp'
  | 'phone'
  | 'referral'
  | 'social'
  | 'event'
  | 'email'
  // Cargado de un listado de contactos (Contactos → Cargar listado).
  | 'list'
  // Creado a mano en la captura sin decir por dónde llegó (como «Manually created» en Pipedrive
  // u «Offline sources» en HubSpot). «Formulario web» queda solo para lo que entra por /api/intake.
  | 'manual'
  | 'other';

export type ContactChannel = 'call' | 'whatsapp' | 'email' | 'meeting' | 'task';

export type ActivityType = ContactChannel | 'note' | 'stage' | 'created' | 'followup' | 'pricing' | 'invoice' | 'payment';

/** Motivo de pérdida, de una lista corta para que los reportes puedan agruparlo. */
export type LostCode = 'price' | 'competitor' | 'hasIt' | 'noResponse' | 'timing' | 'notFit' | 'spam' | 'other';

/** Categoría de venta: porcentaje sobre el precio oficial del servicio. */
export type PriceTier = 'bronze' | 'silver' | 'gold';
/**
 * Categoría guardada en un negocio: una de las de porcentaje o `none` (precio final del
 * catálogo, sin suma), que solo se usa en empresas con el modo de precios `final`.
 */
export type SaleTier = PriceTier | 'none';
/** Cómo vende la empresa (`meta/pricing.mode`): con categorías sobre el precio oficial o al precio final del catálogo. */
export type PricingMode = 'tiers' | 'final';

export type MemberRole = 'admin' | 'member';

export interface Member {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  role: MemberRole;
  active: boolean;
  /** El super-admin de la plataforma, que entró en la empresa como admin (sin invitación). */
  platform?: boolean;
}

/** Cómo terminó la última sesión: botón "Cerrar sesión" o cierre automático por inactividad. */
export type SignOutReason = 'manual' | 'idle';

/** Última entrada y salida de un miembro (`sessions/{uid}`; solo la lee un admin). */
export interface SessionLog {
  uid: string;
  signInAt: Date | null;
  signOutAt: Date | null;
  signOutReason: SignOutReason | null;
}

export interface Invite {
  email: string;
  role: MemberRole;
  invitedBy: string;
  createdAt: Date | null;
}

/**
 * Persona o empresa. Es "cliente" en cuanto gana su primer lead; antes es prospecto.
 * El estado se deriva de sus leads, no se guarda.
 */
export interface Contact {
  id: string;
  name: string;
  company: string;
  /** En minúsculas, para detectar duplicados. */
  email: string;
  /** Teléfono principal (el de Llamar y WhatsApp, y el que se copia a sus negocios). */
  phone: string;
  /** Los demás teléfonos, en el orden en que se añadieron (ver `core/contact-phones.ts`). */
  otherPhones: string[];
  /** Etiqueta de cada número (Móvil, Oficina, Dueño…), con el número guardado como clave. */
  phoneLabels: Record<string, string>;
  /** Cargo de la persona principal (Dueño, Encargado…), texto libre. */
  role: string;
  /** Las demás personas del negocio, cada una con su teléfono (ver `core/contact-people.ts`). */
  people: Person[];
  /** Copia de los teléfonos de `people`, para que la entrada web los encuentre. */
  peoplePhones: string[];
  /** Dirección postal, en texto libre (llega así de los listados). */
  address: string;
  assigneeId: string;
  notes: string;
  /**
   * Cargado de un listado y aún sin teléfono para llamarle. Mientras le falte la persona
   * (también ya en "Por llamar"), `name` guarda el nombre del negocio y `company` va vacío.
   */
  toComplete: boolean;
  /**
   * Del listado, con teléfono (la persona puede faltar), y aún sin saber si sirve: se llama desde la cola
   * "Por llamar". Si le interesa se le abre un negocio (y deja de estar por llamar).
   */
  toCall: boolean;
  /** Llamadas sin respuesta desde la cola "Por llamar", y la última. */
  callAttempts: number;
  lastCallAt: Date | null;
  createdBy: string;
  createdAt: Date | null;
  updatedAt: Date | null;
  /**
   * Resumen de compras guardado en el contacto, porque un vendedor no ve los leads de
   * los demás. null = aún no calculado (contactos anteriores; lo calcula la app de un admin).
   */
  stats: ContactStats | null;
  /** Archivado por un admin: ya no se trabaja, se oculta de la lista pero conserva su historial. */
  archived: boolean;
  archivedAt: Date | null;
  /** Valores de los campos personalizados del contacto (Ajustes → Campos), por clave de campo. */
  custom: CustomValues;
}

export interface ContactStats {
  wonCount: number;
  wonTotal: number;
  firstWonAt: Date | null;
  /** Negocios abiertos por responsable (uid → cantidad). */
  openBy: Record<string, number>;
}

export type ContactDraft = Pick<Contact, 'name' | 'company' | 'email' | 'phone' | 'address' | 'assigneeId' | 'notes'> & Partial<Pick<Contact, 'role'>>;

/** Qué es lo que se vende: un servicio, un producto o un material (sin control de stock). */
export type ItemKind = 'service' | 'product' | 'material';

export const ITEM_KINDS: readonly { id: ItemKind; readonly label: string; readonly plural: string }[] = [
  { id: 'service', get label() { return t('kind.service'); }, get plural() { return t('kind.services'); } },
  { id: 'product', get label() { return t('kind.product'); }, get plural() { return t('kind.products'); } },
  { id: 'material', get label() { return t('kind.material'); }, get plural() { return t('kind.materials'); } },
];

export function kindLabel(kind: ItemKind): string {
  return ITEM_KINDS.find((k) => k.id === kind)?.label ?? kind;
}

/**
 * Elemento del catálogo (servicio, producto o material); en el código y en Firestore sigue
 * siendo `services`. Solo un admin lo crea o edita.
 */
export interface ServiceItem {
  id: string;
  /** Los anteriores a este campo son servicios. */
  kind: ItemKind;
  name: string;
  description: string;
  /** Precio oficial por unidad. */
  price: number;
  /** Unidad de cobro ("hora", "unidad", "metro"…); vacío = precio único. */
  unit: string;
  active: boolean;
  /** ¿Se le suma el impuesto de venta en la factura? (los anteriores a este campo, sí). */
  taxable: boolean;
}

export type ServiceItemDraft = Pick<ServiceItem, 'kind' | 'name' | 'description' | 'price' | 'unit' | 'active' | 'taxable'>;

/** Porcentaje de cada categoría (doc `meta/pricing`). */
export type TierRates = Record<PriceTier, number>;

export const DEFAULT_TIER_RATES: TierRates = { bronze: 3, silver: 5, gold: 7 };

export const TIERS: readonly { id: PriceTier; readonly label: string }[] = [
  { id: 'bronze', get label() { return t('tier.bronze'); } },
  { id: 'silver', get label() { return t('tier.silver'); } },
  { id: 'gold', get label() { return t('tier.gold'); } },
];

export function tierLabel(tier: SaleTier): string {
  if (tier === 'none') return t('tier.none');
  return TIERS.find((x) => x.id === tier)?.label ?? tier;
}

/** Categoría con su porcentaje para mostrar ("Plata +5 %"); a precio final, solo "Precio final". */
export function tierText(tier: SaleTier, pct: number): string {
  return tier === 'none' ? tierLabel(tier) : `${tierLabel(tier)} +${pct} %`;
}

/** Precio de venta: oficial × cantidad + porcentaje de la categoría, redondeado a centavos. */
export function salePrice(unitPrice: number, quantity: number, pct: number): number {
  return Math.round(unitPrice * quantity * (100 + pct)) / 100;
}

/**
 * Un lead es una oportunidad: un servicio que se le intenta vender a un contacto.
 * `name`, `company`, `email` y `phone` son copia del contacto (para listas y follow-ups).
 */
/** Lo que mandó el formulario de un sitio web (lo escribe la función `intake`; no se edita). */
export interface LeadOrigin {
  /** Sitio (clave de `/api/intake`) por el que entró. */
  keyId?: string;
  site: string;
  page: string;
  /** Solo en los recibidos desde dic. 2026; antes se copiaban a `detail` y `notes`. */
  interest?: string;
  message?: string;
  /** Campos propios del formulario de ese sitio ("Días de entrega"), en el orden en que llegaron. */
  fields: { label: string; value: string }[];
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
}

export interface Lead {
  id: string;
  name: string;
  company: string;
  email: string;
  phone: string;
  source: LeadSource;
  stage: Stage;
  /** Valor estimado del negocio, en la moneda del equipo. */
  value: number;
  assigneeId: string;
  notes: string;
  /** Detalle libre del motivo de pérdida (antes era el único campo). */
  lostReason: string;
  /** Motivo de pérdida de la lista; null en los anteriores a la lista y en los no perdidos. */
  lostCode: LostCode | null;
  /** Fecha del próximo follow-up pendiente (desnormalizada desde `followups`). */
  nextFollowUpAt: Date | null;
  lastContactAt: Date | null;
  createdBy: string;
  createdAt: Date | null;
  updatedAt: Date | null;
  /** Contacto al que pertenece; null en leads anteriores a los contactos. */
  contactId: string | null;
  /** Servicio del catálogo; null si se registró sin servicio. */
  serviceId: string | null;
  serviceName: string;
  /** Detalle libre del servicio ("salida en julio"). */
  detail: string;
  quantity: number;
  /** Precio oficial por unidad, copiado del catálogo al crear (o al aceptar un cambio). */
  unitPrice: number;
  tier: SaleTier;
  tierPct: number;
  /** Precio oficial nuevo que se decidió no aplicar (para no volver a avisar). */
  priceAck: number | null;
  /** Más servicios en la misma compra (el primero va en los campos de arriba). Ver `deal-lines.ts`. */
  extras: DealLine[];
  wonAt: Date | null;
  /** Cuándo pasó a Perdido (null en los anteriores a este campo y en los no perdidos). */
  lostAt: Date | null;
  /** Factura vigente de la venta (`invoices/{id}`); null si no se ha facturado o se anuló. */
  invoiceId: string | null;
  /** Valores de los campos personalizados de la venta (Ajustes → Campos), por clave de campo. */
  custom: CustomValues;
  /** Solo los que entraron por un sitio web. */
  origin?: LeadOrigin | null;
}

/** Fecha en que se ganó un lead (los anteriores a `wonAt` usan su última actualización). */
export function wonDate(l: Lead): Date | null {
  return l.wonAt ?? l.updatedAt ?? l.createdAt;
}

/** Datos de precio de un lead con servicio. */
export type LeadPricing = Pick<Lead, 'serviceId' | 'serviceName' | 'quantity' | 'unitPrice' | 'extras' | 'tier' | 'tierPct' | 'value'>;

export type LeadDraft = Pick<
  Lead,
  'name' | 'company' | 'email' | 'phone' | 'source' | 'stage' | 'value' | 'assigneeId' | 'notes'
>;

export interface FollowUp {
  id: string;
  leadId: string;
  leadName: string;
  company: string;
  assigneeId: string;
  dueAt: Date;
  channel: ContactChannel;
  note: string;
  status: 'pending' | 'done' | 'cancelled';
  createdBy: string;
  /** Cuándo se marcó hecho (solo en los `done`). */
  completedAt: Date | null;
  /** Qué pasó, apuntado al hacerlo (solo en los `done`). */
  outcome?: string;
  /** Resultado de una llamada sin hablar con nadie (solo en los `done` marcados con «No contestó»). */
  result?: CallResult;
  /** Intentos seguidos sin contestar antes de este follow-up (0 o sin campo = ninguno). */
  attempt?: number;
  /** Con quién es, si no es la persona principal del contacto (ver `core/contact-people.ts`), y su nombre copiado. */
  personId?: string;
  personName?: string;
}

/**
 * Resultado de una llamada en la que no se habló con el cliente, como los "call outcomes" de los CRM
 * (No answer / Left voicemail). Una llamada con conversación se registra con «Hecho».
 */
export type CallResult = 'no-answer' | 'voicemail';

export interface Activity {
  id: string;
  type: ActivityType;
  body: string;
  createdBy: string;
  createdAt: Date | null;
  /** Para cambios de etapa. */
  from?: Stage;
  to?: Stage;
  /** Llamada sin conversación («No contestó»). */
  result?: CallResult;
  /** Con quién se habló, si no fue la persona principal. */
  personName?: string;
}

export interface StageMeta {
  id: Stage;
  /** Nombre traducido (getter: sigue al idioma actual). */
  readonly label: string;
  /** Clase de color del punto/borde de la etapa. */
  dot: string;
  /** Clases del badge de la etapa. */
  badge: string;
  closed: boolean;
}

export const STAGES: readonly StageMeta[] = [
  { id: 'new', get label() { return t('stage.new'); }, dot: 'bg-stage-new', badge: 'bg-stage-new/15 text-stage-new-ink', closed: false },
  { id: 'contacted', get label() { return t('stage.contacted'); }, dot: 'bg-stage-contacted', badge: 'bg-stage-contacted/15 text-stage-contacted-ink', closed: false },
  { id: 'qualified', get label() { return t('stage.qualified'); }, dot: 'bg-stage-qualified', badge: 'bg-stage-qualified/15 text-stage-qualified-ink', closed: false },
  { id: 'proposal', get label() { return t('stage.proposal'); }, dot: 'bg-stage-proposal', badge: 'bg-stage-proposal/18 text-stage-proposal-ink', closed: false },
  { id: 'negotiation', get label() { return t('stage.negotiation'); }, dot: 'bg-stage-negotiation', badge: 'bg-stage-negotiation/20 text-stage-negotiation-ink', closed: false },
  { id: 'won', get label() { return t('stage.won'); }, dot: 'bg-stage-won', badge: 'bg-stage-won text-white', closed: true },
  { id: 'lost', get label() { return t('stage.lost'); }, dot: 'bg-stage-lost', badge: 'bg-stage-lost/15 text-ink-2', closed: true },
];

export const OPEN_STAGES = STAGES.filter((s) => !s.closed);

export function stageMeta(stage: Stage): StageMeta {
  return STAGES.find((s) => s.id === stage) ?? STAGES[0];
}

export const SOURCES: readonly { id: LeadSource; readonly label: string }[] = [
  { id: 'web', get label() { return t('source.web'); } },
  { id: 'whatsapp', get label() { return t('source.whatsapp'); } },
  { id: 'phone', get label() { return t('source.phone'); } },
  { id: 'referral', get label() { return t('source.referral'); } },
  { id: 'social', get label() { return t('source.social'); } },
  { id: 'event', get label() { return t('source.event'); } },
  { id: 'email', get label() { return t('source.email'); } },
  { id: 'list', get label() { return t('source.list'); } },
  { id: 'manual', get label() { return t('source.manual'); } },
  { id: 'other', get label() { return t('source.other'); } },
];

/**
 * Orígenes que una persona elige al crear o editar un negocio. «Formulario web» no: lo pone
 * solo la entrada de los sitios (`/api/intake`), que guarda además `origin`. Si el negocio ya
 * es web, se mantiene en la lista para no perderlo al editar.
 */
export function pickableSources(current?: LeadSource): readonly { id: LeadSource; readonly label: string }[] {
  return SOURCES.filter((s) => s.id !== 'web' || current === 'web');
}

/**
 * Origen de un negocio leído de Firestore. Hasta el 29 dic 2026 la captura proponía
 * «Formulario web» por defecto, así que un negocio `web` sin `origin` (lo que deja la entrada
 * de los sitios) se creó a mano.
 */
export function leadSourceOf(source: unknown, hasOrigin: boolean): LeadSource {
  if (typeof source !== 'string' || !source) return 'other';
  if (source === 'web' && !hasOrigin) return 'manual';
  return source as LeadSource;
}

export function sourceLabel(source: LeadSource): string {
  return SOURCES.find((s) => s.id === source)?.label ?? t('source.other');
}

export const CHANNELS: readonly { id: ContactChannel; readonly label: string; readonly verb: string }[] = [
  { id: 'call', get label() { return t('channel.call'); }, get verb() { return t('channel.call.verb'); } },
  { id: 'whatsapp', get label() { return t('channel.whatsapp'); }, get verb() { return t('channel.whatsapp.verb'); } },
  { id: 'email', get label() { return t('channel.email'); }, get verb() { return t('channel.email.verb'); } },
  { id: 'meeting', get label() { return t('channel.meeting'); }, get verb() { return t('channel.meeting.verb'); } },
  { id: 'task', get label() { return t('channel.task'); }, get verb() { return t('channel.task.verb'); } },
];

export function channelLabel(channel: ContactChannel): string {
  return CHANNELS.find((c) => c.id === channel)?.label ?? t('channel.task');
}

export const LOST_REASONS: readonly { id: LostCode; readonly label: string }[] = [
  { id: 'price', get label() { return t('lost.price'); } },
  { id: 'competitor', get label() { return t('lost.competitor'); } },
  { id: 'hasIt', get label() { return t('lost.hasIt'); } },
  { id: 'noResponse', get label() { return t('lost.noResponse'); } },
  { id: 'timing', get label() { return t('lost.timing'); } },
  { id: 'notFit', get label() { return t('lost.notFit'); } },
  { id: 'spam', get label() { return t('lost.spam'); } },
  { id: 'other', get label() { return t('lost.other'); } },
];

/** Motivo de pérdida legible: el de la lista y, si lo hay, el detalle ("Precio · muy caro para julio"). */
export function lostReasonLabel(lead: Pick<Lead, 'lostCode' | 'lostReason'>): string {
  const code = LOST_REASONS.find((r) => r.id === lead.lostCode)?.label ?? '';
  return [code, lead.lostReason.trim()].filter(Boolean).join(' · ');
}

/**
 * Cerrado como spam o promoción: no era un cliente posible, así que no cuenta en Reportes
 * como negocio que entró ni como perdido.
 */
export function isSpam(lead: Pick<Lead, 'stage' | 'lostCode'>): boolean {
  return lead.stage === 'lost' && lead.lostCode === 'spam';
}

export function isClosed(stage: Stage): boolean {
  return stage === 'won' || stage === 'lost';
}

const ACTIVITY_LABEL: Record<ActivityType, I18nKey> = {
  note: 'act.note',
  call: 'channel.call',
  whatsapp: 'channel.whatsapp',
  email: 'channel.email',
  meeting: 'channel.meeting',
  task: 'channel.task',
  stage: 'act.stage',
  created: 'act.created',
  followup: 'act.followup',
  pricing: 'act.pricing',
  invoice: 'act.invoice',
  payment: 'act.payment',
};

/** Nombre de un tipo de actividad en el idioma actual. */
export function activityLabel(type: ActivityType): string {
  return t(ACTIVITY_LABEL[type] ?? 'act.note');
}

/**
 * Lo que hizo un vendedor con un contacto de las colas de un listado, para Reportes (el
 * "resultado de la llamada" de los CRM): encontró su teléfono (`completed`), lo llamó y no
 * contestó (`no-answer`) o no le sirve (`discarded`). "Le interesa" no se anota aquí: es el
 * negocio con origen `list` que crea la captura.
 */
export type ProspectAction = 'completed' | 'no-answer' | 'discarded';

/** Una entrada del registro `prospecting/{id}`: no se edita ni se borra. */
/**
 * Trabajo del vendedor que no deja otro rastro consultable: posponer o descartar una tarea de la agenda,
 * y registrar en la ficha del negocio una llamada, mensaje, reunión o nota sin tarea previa (`logged`).
 */
export type AgendaAction = 'snoozed' | 'discarded' | 'logged';

/**
 * Una entrada del registro `agendaLog/{id}`: sin él Mi actividad no podría contar lo pospuesto, lo
 * descartado ni lo registrado en la ficha. No se edita; su autor solo la borra al deshacer (unos minutos).
 */
export interface AgendaEntry {
  id: string;
  action: AgendaAction;
  followupId: string;
  leadId: string;
  /** Nombre del negocio cuando se hizo. */
  name: string;
  /** Canal de la tarea; en `logged`, el tipo de lo registrado (también `note`). */
  channel: ContactChannel | 'note';
  /** En `logged`: el comienzo de lo que se escribió. */
  body: string;
  /** Fecha que tenía y, al posponer, la nueva. */
  from: Date | null;
  to: Date | null;
  by: string;
  at: Date | null;
}

export interface ProspectEntry {
  id: string;
  contactId: string;
  /** Nombre del contacto (o de su negocio) cuando se hizo, por si luego cambia o se borra. */
  name: string;
  action: ProspectAction;
  by: string;
  at: Date | null;
}
