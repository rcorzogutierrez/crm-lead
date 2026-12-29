import {
  RulesTestEnvironment,
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  CollectionReference,
  DocumentReference,
  Firestore,
  Timestamp,
  collection as rawCollection,
  collectionGroup,
  deleteDoc,
  deleteField,
  increment,
  doc as rawDoc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

// Pruebas de firestore.rules. Empresa de ejemplo (tenants/acme):
// - ana: admin · luis y pedro: vendedores · inés: vendedora desactivada · extraño: sin empresa.
// Catálogo: "web" a 1000 por unidad, categorías por defecto (3 / 5 / 7 %).
// Otra empresa (tenants/beta) con su admin, berta, para probar el aislamiento.
// rafa es el super-admin de la plataforma (platformAdmins/rafa).

const TENANT = 'tenants/acme';
const OTHER = 'tenants/beta';

// Las rutas de las pruebas son relativas a la empresa de ejemplo; `rawDoc` / `rawCollection`
// usan rutas absolutas.
function doc(ref: CollectionReference): DocumentReference;
function doc(fs: Firestore, path: string, ...segments: string[]): DocumentReference;
function doc(a: Firestore | CollectionReference, path?: string, ...segments: string[]): DocumentReference {
  return a.type === 'collection' ? rawDoc(a) : rawDoc(a, `${TENANT}/${path}`, ...segments);
}
function collection(fs: Firestore, path: string, ...segments: string[]): CollectionReference {
  return rawCollection(fs, `${TENANT}/${path}`, ...segments);
}

let env: RulesTestEnvironment;

const ANA = 'ana';
const LUIS = 'luis';
const PEDRO = 'pedro';
const INES = 'ines';
const STRANGER = 'extrano';
const BERTA = 'berta';
const RAFA = 'rafa';

const emailOf = (uid: string) => `${uid}@ejemplo.com`;

function db(uid: string): Firestore {
  return env
    .authenticatedContext(uid, { email: emailOf(uid), email_verified: true })
    .firestore() as unknown as Firestore;
}

const member = (uid: string, role: 'admin' | 'member', active = true) => ({
  uid,
  email: emailOf(uid),
  displayName: uid,
  photoURL: null,
  role,
  active,
});

const contact = (assigneeId: string, createdBy = assigneeId) => ({
  name: 'Cliente',
  company: 'Empresa',
  email: 'cliente@empresa.com',
  phone: '',
  notes: '',
  assigneeId,
  createdBy,
});

// Lead del servicio "web": 2 unidades a 1000 en bronce (+3 %) = 2060.
const lead = (assigneeId: string, extra: Record<string, unknown> = {}) => ({
  name: 'Cliente',
  company: 'Empresa',
  email: 'cliente@empresa.com',
  phone: '',
  notes: '',
  detail: '',
  source: 'web',
  stage: 'new',
  assigneeId,
  createdBy: assigneeId,
  contactId: 'c1',
  serviceId: 'web',
  serviceName: 'Sitio web',
  quantity: 2,
  unitPrice: 1000,
  tier: 'bronze',
  tierPct: 3,
  value: 2060,
  ...extra,
});

const followUp = (leadId: string, assigneeId: string, createdBy = assigneeId) => ({
  leadId,
  leadName: 'Cliente',
  company: 'Empresa',
  assigneeId,
  createdBy,
  dueAt: Timestamp.fromDate(new Date('2026-11-01T10:00:00Z')),
  channel: 'call',
  note: '',
  status: 'pending',
});

/** Carga datos saltándose las reglas (rutas dentro de la empresa de ejemplo). */
async function seed(data: Record<string, Record<string, unknown>>): Promise<void> {
  await seedRaw(Object.fromEntries(Object.entries(data).map(([path, value]) => [`${TENANT}/${path}`, value])));
}

/** Igual, con rutas absolutas. */
async function seedRaw(data: Record<string, Record<string, unknown>>): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fs = ctx.firestore() as unknown as Firestore;
    for (const [path, value] of Object.entries(data)) {
      await setDoc(rawDoc(fs, path), value);
    }
  });
}

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-crm-lead-rules',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await seedRaw({
    [TENANT]: { name: 'Acme', active: true },
    [OTHER]: { name: 'Beta', active: true },
    [`${OTHER}/members/${BERTA}`]: member(BERTA, 'admin'),
    [`${OTHER}/contacts/b1`]: contact(BERTA),
    [`platformAdmins/${RAFA}`]: { email: emailOf(RAFA) },
  });
  await seed({
    [`members/${ANA}`]: member(ANA, 'admin'),
    [`members/${LUIS}`]: member(LUIS, 'member'),
    [`members/${PEDRO}`]: member(PEDRO, 'member'),
    [`members/${INES}`]: member(INES, 'member', false),
    'services/web': {
      name: 'Sitio web',
      description: '',
      price: 1000,
      unit: 'unidad',
      active: true,
    },
    'contacts/c1': contact(LUIS),
    'contacts/c2': contact(PEDRO),
    'leads/luis-1': lead(LUIS),
    'leads/pedro-1': lead(PEDRO, { contactId: 'c2' }),
    'leads/luis-1/activities/a1': { type: 'note', body: 'hola', createdBy: LUIS },
    'leads/pedro-1/activities/a1': { type: 'note', body: 'hola', createdBy: PEDRO },
    'followups/f-luis': followUp('luis-1', LUIS),
    'followups/f-pedro': followUp('pedro-1', PEDRO),
  });
});

describe('Alta en el equipo', () => {
  it('nadie se da de alta en una empresa sin invitación, ni como admin', async () => {
    await assertFails(setDoc(doc(db(STRANGER), `members/${STRANGER}`), member(STRANGER, 'admin')));
    await assertFails(setDoc(doc(db(STRANGER), `members/${STRANGER}`), member(STRANGER, 'member')));
  });

  it('nadie crea una empresa salvo el super-admin', async () => {
    const tenant = { name: 'Nueva', active: true, createdBy: STRANGER, createdAt: serverTimestamp() };
    await assertFails(setDoc(rawDoc(db(STRANGER), 'tenants/nueva'), tenant));
    await assertFails(setDoc(rawDoc(db(ANA), 'tenants/nueva'), { ...tenant, createdBy: ANA }));
    await assertSucceeds(setDoc(rawDoc(db(RAFA), 'tenants/nueva'), { ...tenant, createdBy: RAFA }));
  });

  it('un invitado entra con el rol de su invitación, no con otro', async () => {
    await seed({
      [`invites/${emailOf(STRANGER)}`]: {
        email: emailOf(STRANGER),
        role: 'member',
        invitedBy: ANA,
      },
    });
    const fs = db(STRANGER);
    await assertFails(setDoc(doc(fs, `members/${STRANGER}`), member(STRANGER, 'admin')));
    await assertSucceeds(setDoc(doc(fs, `members/${STRANGER}`), member(STRANGER, 'member')));
  });

  it('un correo sin verificar no lee nada', async () => {
    const fs = env
      .authenticatedContext(LUIS, { email: emailOf(LUIS), email_verified: false })
      .firestore() as unknown as Firestore;
    await assertFails(getDoc(doc(fs, 'contacts/c1')));
  });

  it('con contraseña, la invitación solo vale tras confirmar el email', async () => {
    const mail = 'nuevo@example.com';
    await seed({ [`invites/${mail}`]: { email: mail, role: 'member', invitedBy: ANA } });
    const newbie = { uid: 'nuevo', email: mail, displayName: 'Nuevo', photoURL: null, role: 'member', active: true };
    const as = (verified: boolean) =>
      env
        .authenticatedContext('nuevo', { email: mail, email_verified: verified, firebase: { sign_in_provider: 'password' } })
        .firestore() as unknown as Firestore;
    // Quien se registra con el email de otro no lo puede confirmar: no ve la invitación ni se da de alta.
    await assertFails(getDoc(doc(as(false), `invites/${mail}`)));
    await assertFails(setDoc(doc(as(false), 'members/nuevo'), newbie));
    await assertSucceeds(getDoc(doc(as(true), `invites/${mail}`)));
    await assertSucceeds(setDoc(doc(as(true), 'members/nuevo'), newbie));
  });

  it('quien no es del equipo o está desactivado no lee datos', async () => {
    await assertFails(getDoc(doc(db(STRANGER), 'contacts/c1')));
    await assertFails(getDoc(doc(db(INES), 'contacts/c1')));
    await assertFails(getDoc(doc(db(INES), 'services/web')));
  });
});

describe('Roles y acceso', () => {
  it('un admin cambia el rol y el acceso de otro miembro', async () => {
    await assertSucceeds(updateDoc(doc(db(ANA), `members/${LUIS}`), { role: 'admin' }));
    await assertSucceeds(updateDoc(doc(db(ANA), `members/${PEDRO}`), { active: false }));
  });

  it('nadie cambia su propio rol ni acceso, ni siquiera un admin', async () => {
    await assertFails(updateDoc(doc(db(ANA), `members/${ANA}`), { role: 'member' }));
    await assertFails(updateDoc(doc(db(ANA), `members/${ANA}`), { active: false }));
    await assertFails(updateDoc(doc(db(LUIS), `members/${LUIS}`), { role: 'admin' }));
  });

  it('un vendedor no cambia el rol de otro', async () => {
    await assertFails(updateDoc(doc(db(LUIS), `members/${PEDRO}`), { role: 'admin' }));
    await assertFails(updateDoc(doc(db(LUIS), `members/${ANA}`), { active: false }));
  });

  it('el rol solo puede ser admin o member', async () => {
    await assertFails(updateDoc(doc(db(ANA), `members/${LUIS}`), { role: 'jefe' }));
  });

  it('cada uno actualiza su nombre, pero no otros campos de su ficha', async () => {
    await assertSucceeds(updateDoc(doc(db(LUIS), `members/${LUIS}`), { displayName: 'Luis G.' }));
    await assertFails(updateDoc(doc(db(LUIS), `members/${LUIS}`), { email: 'otro@ejemplo.com' }));
  });

  it('solo un admin invita y cambia el rol de una invitación', async () => {
    const invite = { email: 'nuevo@ejemplo.com', role: 'member', invitedBy: LUIS };
    await assertFails(setDoc(doc(db(LUIS), 'invites/nuevo@ejemplo.com'), invite));
    await assertSucceeds(
      setDoc(doc(db(ANA), 'invites/nuevo@ejemplo.com'), { ...invite, invitedBy: ANA }),
    );
    await assertFails(updateDoc(doc(db(LUIS), 'invites/nuevo@ejemplo.com'), { role: 'admin' }));
    await assertSucceeds(updateDoc(doc(db(ANA), 'invites/nuevo@ejemplo.com'), { role: 'admin' }));
  });

  it('un admin borra solo a otro miembro sin acceso, con su última sesión', async () => {
    await seed({ [`sessions/${INES}`]: { signInAt: Timestamp.now() } });
    await assertFails(deleteDoc(doc(db(ANA), `members/${LUIS}`)));
    await assertFails(deleteDoc(doc(db(LUIS), `members/${INES}`)));
    await assertFails(deleteDoc(doc(db(ANA), `members/${ANA}`)));
    await assertFails(deleteDoc(doc(db(LUIS), `sessions/${INES}`)));
    await assertSucceeds(deleteDoc(doc(db(ANA), `sessions/${INES}`)));
    await assertSucceeds(deleteDoc(doc(db(ANA), `members/${INES}`)));
  });
});

describe('Contactos (todo el equipo)', () => {
  it('un vendedor ve los contactos de otros y crea los suyos', async () => {
    await assertSucceeds(getDoc(doc(db(LUIS), 'contacts/c2')));
    await assertSucceeds(getDocs(collection(db(LUIS), 'contacts')));
    await assertSucceeds(setDoc(doc(db(LUIS), 'contacts/c3'), contact(LUIS)));
  });

  it('un vendedor edita un contacto, pero no cambia su responsable', async () => {
    await assertSucceeds(updateDoc(doc(db(LUIS), 'contacts/c2'), { phone: '555' }));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { assigneeId: LUIS }));
  });

  it('varios teléfonos: hasta 5 además del principal, con etiquetas', async () => {
    const ok = { phone: '+13055550101', otherPhones: ['+13055550102', '+13055550103'], phoneLabels: { '+13055550101': 'Dueño', '+13055550102': 'Oficina' } };
    await assertSucceeds(updateDoc(doc(db(LUIS), 'contacts/c2'), ok));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { otherPhones: ['1', '2', '3', '4', '5', '6'] }));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { otherPhones: '+13055550102' }));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { phoneLabels: ['Dueño'] }));
  });

  it('varias personas: hasta 10, con cargo y la copia de sus teléfonos', async () => {
    const julio = { id: 'p1', name: 'Julio', role: 'Dueño', phone: '+17865995342', email: '' };
    await assertSucceeds(updateDoc(doc(db(LUIS), 'contacts/c2'), { role: 'Encargado', people: [julio], peoplePhones: [julio.phone] }));
    const eleven = Array.from({ length: 11 }, (_, i) => ({ ...julio, id: `p${i}` }));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { people: eleven }));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { people: julio }));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { peoplePhones: '+17865995342' }));
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c2'), { role: 'x'.repeat(61) }));
  });

  it('solo un admin cambia el responsable o borra un contacto', async () => {
    await assertSucceeds(updateDoc(doc(db(ANA), 'contacts/c2'), { assigneeId: LUIS }));
    await assertFails(deleteDoc(doc(db(LUIS), 'contacts/c1')));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'contacts/c1')));
  });

  it('solo un admin archiva; cualquiera reactiva', async () => {
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c1'), { archived: true }));
    await assertFails(
      updateDoc(doc(db(LUIS), 'contacts/c1'), { archivedAt: Timestamp.fromDate(new Date()) }),
    );
    await assertSucceeds(
      updateDoc(doc(db(ANA), 'contacts/c1'), { archived: true, archivedAt: Timestamp.fromDate(new Date()) }),
    );
    // Editar otros datos de un archivado no lo reactiva ni lo impide.
    await assertSucceeds(updateDoc(doc(db(LUIS), 'contacts/c1'), { phone: '555' }));
    await assertSucceeds(updateDoc(doc(db(LUIS), 'contacts/c1'), { archived: false, archivedAt: null }));
    await assertFails(updateDoc(doc(db(ANA), 'contacts/c1'), { archived: 'sí' }));
  });

  it('al archivar, el admin pasa sus negocios abiertos a perdido y cancela sus follow-ups', async () => {
    const fs = db(ANA);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'leads/luis-1'), { stage: 'lost', lostReason: 'Archivado', nextFollowUpAt: null });
    batch.set(doc(fs, 'leads/luis-1/activities/a9'), { type: 'stage', from: 'new', to: 'lost', body: 'Archivado', createdBy: ANA });
    batch.update(doc(fs, 'followups/f-luis'), { status: 'cancelled' });
    batch.update(doc(fs, 'contacts/c1'), { archived: true, archivedAt: Timestamp.fromDate(new Date()), openBy: {} });
    await assertSucceeds(batch.commit());
  });

  it('solo un admin borra un contacto, aunque sea un cliente con ventas', async () => {
    await seed({ 'contacts/c3': { ...contact(LUIS), wonCount: 1, wonTotal: 2060 } });
    await assertFails(deleteDoc(doc(db(LUIS), 'contacts/c3')));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'contacts/c3')));
  });

  it('un admin borra un contacto con sus negocios, historial y follow-ups', async () => {
    const fs = db(ANA);
    const first = writeBatch(fs);
    first.delete(doc(fs, 'leads/luis-1/activities/a1'));
    first.delete(doc(fs, 'followups/f-luis'));
    await assertSucceeds(first.commit());
    await assertSucceeds(deleteDoc(doc(fs, 'leads/luis-1')));
    await assertSucceeds(deleteDoc(doc(fs, 'contacts/c1')));
  });

  it('una acción y su entrada del historial dicen con quién (otra persona del contacto)', async () => {
    await assertSucceeds(updateDoc(doc(db(LUIS), 'followups/f-luis'), { personId: 'p1', personName: 'Julio' }));
    await assertFails(updateDoc(doc(db(LUIS), 'followups/f-luis'), { personName: 'x'.repeat(201) }));
    await assertFails(updateDoc(doc(db(LUIS), 'followups/f-luis'), { personId: 7 }));
    const entry = { type: 'call', body: 'Habló con Julio', createdBy: LUIS, createdAt: serverTimestamp() };
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/luis-1/activities/con-julio'), { ...entry, personName: 'Julio' }));
    await assertFails(setDoc(doc(db(LUIS), 'leads/luis-1/activities/con-julio-2'), { ...entry, personName: 'x'.repeat(201) }));
  });

  it('un vendedor no borra el historial ni los follow-ups de otro', async () => {
    await assertFails(deleteDoc(doc(db(LUIS), 'leads/pedro-1/activities/a1')));
    await assertFails(deleteDoc(doc(db(LUIS), 'followups/f-pedro')));
  });

  it('un vendedor carga un listado de 100 contactos por completar en un solo lote', async () => {
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    const stats = { statsV: 1, wonCount: 0, wonTotal: 0, firstWonAt: null, openBy: {} };
    for (let i = 0; i < 100; i++) {
      batch.set(doc(fs, `contacts/l${i}`), {
        ...contact(LUIS),
        ...stats,
        name: `Panadería ${i}`,
        company: '',
        email: '',
        address: `${i} Main St, Miami, FL 33101`,
        toComplete: true,
        toCall: false,
        callAttempts: 0,
      });
    }
    await assertSucceeds(batch.commit());
  });

  it('dirección y "por completar" se validan', async () => {
    await assertFails(setDoc(doc(db(LUIS), 'contacts/c3'), { ...contact(LUIS), address: 'x'.repeat(501) }));
    await assertFails(setDoc(doc(db(LUIS), 'contacts/c3'), { ...contact(LUIS), toComplete: 'sí' }));
    await assertFails(setDoc(doc(db(LUIS), 'contacts/c3'), { ...contact(LUIS), address: 5 }));
  });

  it('del listado: completar, llamada sin respuesta, descartar y abrir negocio', async () => {
    await seed({ 'contacts/c3': { ...contact(LUIS), name: 'Panadería Sol', company: '', phone: '', toComplete: true } });
    const fs = db(LUIS);
    // Completo: pasa a por llamar, sin negocio.
    await assertSucceeds(
      updateDoc(doc(fs, 'contacts/c3'), { name: 'Marta Ruiz', company: 'Panadería Sol', phone: '305 555 0101', toComplete: false, toCall: true }),
    );
    await assertSucceeds(updateDoc(doc(fs, 'contacts/c3'), { callAttempts: 1, lastCallAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(fs, 'contacts/c3'), { callAttempts: 'dos' }));
    await assertFails(updateDoc(doc(fs, 'contacts/c3'), { toCall: 'sí' }));
    // Le interesa: negocio del listado y el contacto sale de la cola, en el mismo lote.
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'contacts/c3'), { toCall: false, openBy: { [LUIS]: 1 } });
    batch.set(doc(fs, 'leads/luis-3'), lead(LUIS, { contactId: 'c3', source: 'list' }));
    batch.set(doc(fs, 'followups/f-3'), followUp('luis-3', LUIS));
    await assertSucceeds(batch.commit());
    await assertFails(setDoc(doc(fs, 'leads/luis-4'), lead(LUIS, { source: 'listado' })));
    // Creado a mano en la captura.
    await assertSucceeds(setDoc(doc(fs, 'leads/luis-5'), lead(LUIS, { source: 'manual' })));
  });

  it('del listado: "no me sirve" lo archiva el admin; el vendedor solo lo saca de la cola', async () => {
    await seed({ 'contacts/c3': { ...contact(LUIS), toCall: true } });
    await assertFails(updateDoc(doc(db(LUIS), 'contacts/c3'), { toCall: false, archived: true, archivedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(doc(db(LUIS), 'contacts/c3'), { toCall: false }));
    await assertSucceeds(updateDoc(doc(db(ANA), 'contacts/c3'), { toCall: false, archived: true, archivedAt: serverTimestamp() }));
  });

  it('nadie crea un contacto a nombre de otro creador', async () => {
    await assertFails(setDoc(doc(db(LUIS), 'contacts/c3'), contact(LUIS, PEDRO)));
  });
});

describe('Leads: cada vendedor ve solo los suyos', () => {
  it('un vendedor lee su lead pero no el de otro', async () => {
    await assertSucceeds(getDoc(doc(db(LUIS), 'leads/luis-1')));
    await assertFails(getDoc(doc(db(LUIS), 'leads/pedro-1')));
  });

  it('un vendedor necesita filtrar por assigneeId; el admin no', async () => {
    const mine = query(collection(db(LUIS), 'leads'), where('assigneeId', '==', LUIS));
    await assertSucceeds(getDocs(mine));
    await assertFails(getDocs(collection(db(LUIS), 'leads')));
    await assertSucceeds(getDocs(collection(db(ANA), 'leads')));
  });

  it('un negocio nuevo con un contacto archivado lo reactiva en el mismo batch', async () => {
    await seed({ 'contacts/c1': { ...contact(LUIS), archived: true, archivedAt: Timestamp.fromDate(new Date()) } });
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    batch.set(doc(fs, 'leads/luis-2'), lead(LUIS));
    batch.update(doc(fs, 'contacts/c1'), { archived: false, archivedAt: null });
    await assertSucceeds(batch.commit());
  });

  it('un vendedor crea leads solo a su nombre', async () => {
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/luis-2'), lead(LUIS)));
    await assertFails(setDoc(doc(db(LUIS), 'leads/luis-3'), lead(PEDRO, { createdBy: LUIS })));
  });

  it('venta en el momento: el vendedor crea contacto y negocio ya ganado, con su postventa', async () => {
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    const won = { statsV: 1, wonCount: 1, wonTotal: 2060, firstWonAt: serverTimestamp(), openBy: {} };
    batch.set(doc(fs, 'contacts/c9'), { ...contact(LUIS), ...won });
    batch.set(doc(fs, 'leads/luis-9'), lead(LUIS, { contactId: 'c9', stage: 'won', wonAt: serverTimestamp() }));
    batch.set(doc(fs, 'followups/f9'), followUp('luis-9', LUIS));
    await assertSucceeds(batch.commit());
    // Con un contacto que ya existe: una venta más en su resumen.
    const again = writeBatch(fs);
    again.update(doc(fs, 'contacts/c9'), { wonCount: 2, wonTotal: 4120 });
    again.set(doc(fs, 'leads/luis-10'), lead(LUIS, { contactId: 'c9', stage: 'won', wonAt: serverTimestamp() }));
    await assertSucceeds(again.commit());
  });

  it('un vendedor no edita ni borra el lead de otro', async () => {
    await assertFails(updateDoc(doc(db(LUIS), 'leads/pedro-1'), { notes: 'mío' }));
    await assertFails(deleteDoc(doc(db(LUIS), 'leads/pedro-1')));
  });

  it('solo un admin reasigna un lead', async () => {
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-1'), { assigneeId: PEDRO }));
    await assertSucceeds(updateDoc(doc(db(ANA), 'leads/luis-1'), { assigneeId: PEDRO }));
  });

  it('al reasignar, el admin arrastra los follow-ups pendientes', async () => {
    const fs = db(ANA);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'leads/luis-1'), { assigneeId: PEDRO });
    batch.update(doc(fs, 'followups/f-luis'), { assigneeId: PEDRO });
    await assertSucceeds(batch.commit());
  });

  it('borrar: el creador si sigue de responsable, o un admin', async () => {
    await seed({ 'leads/luis-2': lead(LUIS, { createdBy: ANA }) });
    await assertFails(deleteDoc(doc(db(LUIS), 'leads/luis-2')));
    await assertSucceeds(deleteDoc(doc(db(LUIS), 'leads/luis-1')));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'leads/luis-2')));
  });

  it('el historial sigue la visibilidad del lead', async () => {
    await assertSucceeds(getDocs(collection(db(LUIS), 'leads/luis-1/activities')));
    await assertFails(getDocs(collection(db(LUIS), 'leads/pedro-1/activities')));
    await assertSucceeds(getDocs(collection(db(ANA), 'leads/pedro-1/activities')));
    const note = { type: 'note', body: 'x', createdBy: LUIS };
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/luis-1/activities/a2'), note));
    await assertFails(setDoc(doc(db(LUIS), 'leads/pedro-1/activities/a2'), note));
  });

  it('los follow-ups siguen la visibilidad del lead', async () => {
    const mine = query(collection(db(LUIS), 'followups'), where('assigneeId', '==', LUIS));
    await assertSucceeds(getDocs(mine));
    await assertFails(getDoc(doc(db(LUIS), 'followups/f-pedro')));
    await assertFails(getDocs(collection(db(LUIS), 'followups')));
    await assertSucceeds(setDoc(doc(db(LUIS), 'followups/f2'), followUp('luis-1', LUIS)));
    await assertFails(setDoc(doc(db(LUIS), 'followups/f3'), followUp('pedro-1', PEDRO, LUIS)));
    // El follow-up es del responsable del lead, aunque lo programe el admin.
    await assertFails(setDoc(doc(db(ANA), 'followups/f4'), followUp('luis-1', ANA)));
    await assertSucceeds(setDoc(doc(db(ANA), 'followups/f4'), followUp('luis-1', LUIS, ANA)));
  });
});

describe('Catálogo y categorías de venta (solo admin)', () => {
  const service = { name: 'SEO', description: '', price: 500, unit: 'mes', active: true };

  it('un vendedor lee el catálogo pero no lo edita', async () => {
    await assertSucceeds(getDoc(doc(db(LUIS), 'services/web')));
    await assertFails(setDoc(doc(db(LUIS), 'services/seo'), service));
    await assertFails(updateDoc(doc(db(LUIS), 'services/web'), { price: 1 }));
  });

  it('un admin crea, cambia precios y borra servicios; un vendedor no borra', async () => {
    await assertSucceeds(setDoc(doc(db(ANA), 'services/seo'), service));
    await assertSucceeds(updateDoc(doc(db(ANA), 'services/web'), { price: 1200 }));
    await assertFails(updateDoc(doc(db(ANA), 'services/web'), { price: -1 }));
    await assertFails(deleteDoc(doc(db(LUIS), 'services/web')));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'services/web')));
    // Un negocio con el servicio borrado se sigue editando si no cambia su precio.
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1'), { stage: 'contacted', notes: 'sigue' }));
  });

  it('el tipo es servicio, producto o material (sin tipo = servicio)', async () => {
    await assertSucceeds(setDoc(doc(db(ANA), 'services/cable'), { ...service, kind: 'material', unit: 'metro', price: 3.5 }));
    await assertSucceeds(setDoc(doc(db(ANA), 'services/router'), { ...service, kind: 'product', unit: 'unidad' }));
    await assertSucceeds(updateDoc(doc(db(ANA), 'services/web'), { kind: 'service' }));
    await assertFails(setDoc(doc(db(ANA), 'services/x'), { ...service, kind: 'stock' }));
    await assertFails(updateDoc(doc(db(ANA), 'services/web'), { kind: 3 }));
    await assertFails(setDoc(doc(db(LUIS), 'services/y'), { ...service, kind: 'product' }));
  });

  it('solo un admin cambia los % de categoría, entre 0 y 100', async () => {
    const pricing = { bronze: 4, silver: 6, gold: 8 };
    await assertFails(setDoc(doc(db(LUIS), 'meta/pricing'), pricing));
    await assertFails(setDoc(doc(db(ANA), 'meta/pricing'), { ...pricing, gold: 150 }));
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/pricing'), pricing));
  });

  it('solo un admin elige el modo de precios: con categorías o precio final', async () => {
    const pricing = { bronze: 3, silver: 5, gold: 7 };
    await assertFails(setDoc(doc(db(LUIS), 'meta/pricing'), { ...pricing, mode: 'final' }));
    await assertFails(setDoc(doc(db(ANA), 'meta/pricing'), { ...pricing, mode: 'gratis' }));
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/pricing'), { ...pricing, mode: 'final' }));
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/pricing'), { ...pricing, mode: 'tiers' }));
  });
});

describe('Precio de un lead', () => {
  it('se crea con el precio oficial y el % vigente de la categoría', async () => {
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS)));
    await assertSucceeds(
      setDoc(doc(db(LUIS), 'leads/n2'), lead(LUIS, { tier: 'gold', tierPct: 7, value: 2140 })),
    );
  });

  it('el valor puede llevar centavos (180 × 1 + 3 % = 185.40)', async () => {
    await seed({ 'services/tour': { name: 'Tour', description: '', price: 180, unit: 'persona', active: true } });
    const tour = { serviceId: 'tour', serviceName: 'Tour', unitPrice: 180, quantity: 1 };
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { ...tour, value: 185.4 })));
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n3'), lead(LUIS, { ...tour, quantity: 3, value: 556.2 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n2'), lead(LUIS, { ...tour, value: 185 })));
  });

  it('la cantidad admite decimales (2,5 metros de un material a 3,50 = 9,01 con bronce)', async () => {
    await seed({ 'services/cable': { kind: 'material', name: 'Cable', description: '', price: 3.5, unit: 'metro', active: true } });
    const cable = { serviceId: 'cable', serviceName: 'Cable', unitPrice: 3.5, quantity: 2.5 };
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { ...cable, value: 9.01 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n2'), lead(LUIS, { ...cable, quantity: 0, value: 0 })));
  });

  it('no se puede vender por debajo del precio oficial', async () => {
    await assertFails(
      setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { unitPrice: 900, value: 1854 })),
    );
  });

  it('el % debe ser el de la categoría y el valor debe cuadrar', async () => {
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { tierPct: 0, value: 2000 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { tierPct: 5, value: 2100 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { value: 5000 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { tier: 'platino' })));
  });

  it('usa los % que fije el admin en meta/pricing', async () => {
    await seed({ 'meta/pricing': { bronze: 4, silver: 6, gold: 8 } });
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS)));
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { tierPct: 4, value: 2080 })));
  });

  it('a precio final (sin categoría) solo si la empresa vende así', async () => {
    const final = { tier: 'none', tierPct: 0, value: 2000 };
    // Con categorías (por defecto o elegidas), «sin categoría» no vale.
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, final)));
    await seed({ 'meta/pricing': { bronze: 3, silver: 5, gold: 7, mode: 'tiers' } });
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, final)));
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-1'), final));
    // A precio final: el oficial tal cual, sin sumar nada.
    await seed({ 'meta/pricing': { bronze: 3, silver: 5, gold: 7, mode: 'final' } });
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, final)));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n2'), lead(LUIS, { ...final, value: 2060 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n3'), lead(LUIS, { ...final, tierPct: 3, value: 2060 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n4'), lead(LUIS, { ...final, unitPrice: 900, value: 1800 })));
    // Un negocio abierto con bronce pasa a precio final al editarlo.
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1'), { ...final, quantity: 3, value: 3000 }));
    // Un artículo a $0 (interés en una línea de productos, aún sin pedido).
    await seed({ 'services/linea': { kind: 'product', name: 'Línea', description: '', price: 0, unit: '', active: true } });
    const linea = { serviceId: 'linea', serviceName: 'Línea', unitPrice: 0, quantity: 1 };
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n5'), lead(LUIS, { ...linea, ...final, value: 0 })));
  });

  it('una venta a precio final conserva su categoría si la empresa vuelve a las categorías', async () => {
    await seed({
      'meta/pricing': { bronze: 3, silver: 5, gold: 7, mode: 'tiers' },
      'leads/luis-final': lead(LUIS, { tier: 'none', tierPct: 0, value: 2000 }),
    });
    const ref = doc(db(LUIS), 'leads/luis-final');
    await assertSucceeds(updateDoc(ref, { quantity: 3, value: 3000 }));
    await assertSucceeds(updateDoc(ref, { tier: 'silver', tierPct: 5, value: 3150 }));
  });

  it('sin servicio, el valor es 0 y no se escribe a mano', async () => {
    const bare = {
      serviceId: null,
      serviceName: null,
      quantity: null,
      unitPrice: null,
      tier: null,
      tierPct: null,
    };
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { ...bare, value: 0 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n2'), lead(LUIS, { ...bare, value: 500 })));
    await assertFails(updateDoc(doc(db(LUIS), 'leads/n'), { value: 500 }));
  });

  it('una venta lleva al menos un servicio: ni se crea ganada ni se gana sin él', async () => {
    const bare = { serviceId: null, serviceName: null, quantity: null, unitPrice: null, tier: null, tierPct: null, value: 0 };
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { ...bare, stage: 'won' })));
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, bare)));
    await assertFails(updateDoc(doc(db(LUIS), 'leads/n'), { stage: 'won' }));
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1'), { stage: 'won' }));
    // Las ventas antiguas sin servicio siguen pudiendo editarse.
    await seed({ 'leads/legacy': lead(LUIS, { ...bare, stage: 'won' }) });
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/legacy'), { notes: 'ok' }));
  });

  it('si sube el precio oficial, un lead abierto conserva el pactado o toma el nuevo', async () => {
    await seed({
      'services/web': { name: 'Sitio web', description: '', price: 1200, unit: 'u', active: true },
    });
    // Mantener el pactado (1000) y cambiar la cantidad.
    await assertSucceeds(
      updateDoc(doc(db(LUIS), 'leads/luis-1'), { quantity: 3, value: 3090, priceAck: 1200 }),
    );
    // Tomar el nuevo precio oficial.
    await assertSucceeds(
      updateDoc(doc(db(LUIS), 'leads/luis-1'), { unitPrice: 1200, quantity: 1, value: 1236 }),
    );
    // Un precio inventado, no.
    await assertFails(
      updateDoc(doc(db(LUIS), 'leads/luis-1'), { unitPrice: 800, quantity: 1, value: 824 }),
    );
  });

  it('un lead ganado no cambia de precio', async () => {
    await seed({ 'leads/luis-won': lead(LUIS, { stage: 'won' }) });
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-won'), { quantity: 3, value: 3090 }));
    await assertFails(
      updateDoc(doc(db(ANA), 'leads/luis-won'), { tier: 'gold', tierPct: 7, value: 2140 }),
    );
    // Otros campos sí.
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-won'), { notes: 'pagado' }));
  });
});

describe('Varios servicios en una compra', () => {
  // Sitio web 2 × 1000 y tour 1 × 180, en bronce (+3 %): 2060 + 185.40 = 2245.40.
  const tourLine = { serviceId: 'tour', serviceName: 'Tour', quantity: 1, unitPrice: 180, ack: null };
  const withTour = (extra: Record<string, unknown> = {}) => lead(LUIS, { extras: [tourLine], value: 2245.4, ...extra });
  beforeEach(async () => {
    await seed({ 'services/tour': { name: 'Tour', description: '', price: 180, unit: 'persona', active: true } });
  });

  it('se crea con cada servicio a su precio oficial y el valor es la suma', async () => {
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n'), withTour()));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n2'), withTour({ value: 2060 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n3'), withTour({ extras: [{ ...tourLine, unitPrice: 100 }], value: 2163 })));
    await assertFails(setDoc(doc(db(LUIS), 'leads/n4'), withTour({ extras: [{ ...tourLine, descuento: 50 }] })));
    // Hasta cuatro servicios por compra (el principal y tres más), también al editar.
    const three = Array.from({ length: 3 }, () => tourLine);
    await assertSucceeds(setDoc(doc(db(LUIS), 'leads/n6'), lead(LUIS, { extras: three, value: 2060 + 3 * 185.4 })));
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1'), { extras: three, value: 2060 + 3 * 185.4 }));
    const four = Array.from({ length: 4 }, () => tourLine);
    await assertFails(setDoc(doc(db(LUIS), 'leads/n5'), lead(LUIS, { extras: four, value: 2060 + 4 * 185.4 })));
  });

  it('sin servicio principal no hay servicios extra', async () => {
    const bare = { serviceId: null, serviceName: '', quantity: 1, unitPrice: 0, tierPct: 0, value: 0 };
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { ...bare, extras: [tourLine] })));
  });

  it('al editar: un servicio nuevo va al precio vigente', async () => {
    const ref = doc(db(LUIS), 'leads/luis-1');
    await assertSucceeds(updateDoc(ref, { extras: [tourLine], value: 2245.4 }));
    await assertFails(updateDoc(ref, { extras: [{ ...tourLine, unitPrice: 150 }], value: 2214.5 }));
  });

  it('al editar: un servicio que sigue en su lugar conserva su precio pactado', async () => {
    // El tour sube a 200: el negocio sigue con su 180 pactado al cambiar de categoría…
    await seed({
      'leads/luis-1': withTour(),
      'services/tour': { name: 'Tour', description: '', price: 200, unit: 'persona', active: true },
    });
    const ref = doc(db(LUIS), 'leads/luis-1');
    await assertSucceeds(updateDoc(ref, { tier: 'gold', tierPct: 7, value: 2140 + 192.6 }));
    // …o descarta el aviso del precio nuevo en esa línea.
    await assertSucceeds(updateDoc(ref, { extras: [{ ...tourLine, ack: 200 }] }));
    // Un tour añadido de nuevo ya va al precio de hoy.
    await assertFails(updateDoc(ref, { extras: [{ ...tourLine, ack: 200 }, tourLine], value: 2140 + 2 * 192.6 }));
    await assertSucceeds(
      updateDoc(ref, { extras: [{ ...tourLine, ack: 200 }, { ...tourLine, unitPrice: 200 }], value: 2140 + 192.6 + 214 }),
    );
  });

  it('una venta ganada no cambia de servicios', async () => {
    await seed({ 'leads/luis-won': withTour({ stage: 'won' }) });
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-won'), { extras: [], value: 2060 }));
  });
});

describe('Resumen de compras del contacto', () => {
  // c1 con una venta ganada y un negocio abierto de Luis y otro de Pedro.
  const stats = { statsV: 1, wonCount: 1, wonTotal: 2060, firstWonAt: null, openBy: { [LUIS]: 1, [PEDRO]: 1 } };
  beforeEach(async () => {
    await seed({ 'contacts/c1': { ...contact(LUIS), ...stats } });
  });

  it('un vendedor lo mueve como lo mueve un lead suyo', async () => {
    const ref = doc(db(LUIS), 'contacts/c1');
    // Gana su negocio: abierto −1, ventas +1.
    await assertSucceeds(updateDoc(ref, { [`openBy.${LUIS}`]: 0, wonCount: 2, wonTotal: 4120 }));
    // Borra una venta suya: ventas −1.
    await assertSucceeds(updateDoc(ref, { wonCount: 1, wonTotal: 2060 }));
    // Primera venta: fija la fecha con la hora del servidor.
    await assertSucceeds(updateDoc(ref, { wonCount: 2, wonTotal: 4120, firstWonAt: serverTimestamp() }));
  });

  it('un vendedor no reescribe el resumen a mano', async () => {
    const ref = doc(db(LUIS), 'contacts/c1');
    await assertFails(updateDoc(ref, { wonCount: 0, wonTotal: 0, openBy: {} }));
    await assertFails(updateDoc(ref, { wonCount: 5 }));
    await assertFails(updateDoc(ref, { wonTotal: 999999 }));
    await assertFails(updateDoc(ref, { [`openBy.${PEDRO}`]: 0 }));
    await assertFails(updateDoc(ref, { [`openBy.${LUIS}`]: 9 }));
    await assertFails(updateDoc(ref, { statsV: 2 }));
    await assertFails(updateDoc(ref, { wonCount: 'muchas' }));
    await assertFails(updateDoc(ref, { firstWonAt: Timestamp.fromDate(new Date('2020-01-01')) }));
  });

  it('un admin lo recalcula entero', async () => {
    await assertSucceeds(
      updateDoc(doc(db(ANA), 'contacts/c1'), { statsV: 1, wonCount: 3, wonTotal: 6180, openBy: {} }),
    );
  });

  it('un contacto nuevo nace con el resumen de su primer lead', async () => {
    const fresh = { ...contact(LUIS), statsV: 1, wonCount: 0, wonTotal: 0, firstWonAt: null };
    await assertSucceeds(setDoc(doc(db(LUIS), 'contacts/c3'), { ...fresh, openBy: { [LUIS]: 1 } }));
    await assertFails(setDoc(doc(db(LUIS), 'contacts/c4'), { ...fresh, openBy: { [PEDRO]: 1 } }));
    await assertFails(setDoc(doc(db(LUIS), 'contacts/c5'), { ...fresh, wonCount: 7, wonTotal: 9000, openBy: {} }));
  });
});

describe('Validación al editar', () => {
  it('un vendedor no mueve su lead a otro contacto; el admin sí', async () => {
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-1'), { contactId: 'c2' }));
    await assertSucceeds(updateDoc(doc(db(ANA), 'leads/luis-1'), { contactId: 'c2' }));
  });

  it('no se vende un servicio archivado', async () => {
    await seed({ 'services/viejo': { name: 'Viejo', description: '', price: 1000, unit: 'u', active: false } });
    await assertFails(setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { serviceId: 'viejo' })));
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-1'), { serviceId: 'viejo' }));
    // Un lead que ya lo tenía lo conserva aunque se archive.
    await seed({ 'leads/luis-v': lead(LUIS, { serviceId: 'viejo' }) });
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-v'), { quantity: 3, value: 3090 }));
  });

  it('un follow-up editado sigue teniendo fecha, canal y tamaños válidos', async () => {
    const ref = doc(db(LUIS), 'followups/f-luis');
    await assertSucceeds(updateDoc(ref, { dueAt: Timestamp.fromDate(new Date('2026-12-01T10:00:00Z')) }));
    await assertSucceeds(updateDoc(ref, { status: 'done', outcome: 'Hablamos' }));
    await assertFails(updateDoc(ref, { dueAt: 'mañana' }));
    await assertFails(updateDoc(ref, { channel: 'paloma' }));
    await assertFails(updateDoc(ref, { note: 'x'.repeat(1001) }));
    await assertFails(updateDoc(ref, { outcome: 'x'.repeat(5001) }));
  });

  it('cerrar un negocio: el vendedor lo pierde con un motivo de la lista y cancela sus follow-ups', async () => {
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'leads/luis-1'), { stage: 'lost', lostCode: 'price', lostReason: 'Muy caro', nextFollowUpAt: null });
    batch.update(doc(fs, 'followups/f-luis'), { status: 'cancelled' });
    await assertSucceeds(batch.commit());
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-1'), { lostCode: 'aburrido' }));
    // Spam o promoción es un motivo más de la lista.
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1'), { lostCode: 'spam', lostReason: '' }));
    // «Ya lo tiene» (contestó, pero ya tiene el producto o el servicio).
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1'), { lostCode: 'hasIt', lostReason: '' }));
  });

  it('el historial solo admite tipos conocidos y textos acotados', async () => {
    await assertFails(setDoc(doc(db(LUIS), 'leads/luis-1/activities/a2'), { type: 'hack', body: 'x', createdBy: LUIS }));
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-1/activities/a1'), { body: 'x'.repeat(5001) }));
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1/activities/a1'), { body: 'corregido' }));
  });

  it('el nombre y la foto propios tienen tipo y tamaño', async () => {
    const ref = doc(db(LUIS), `members/${LUIS}`);
    await assertSucceeds(updateDoc(ref, { displayName: 'Luis G.' }));
    await assertFails(updateDoc(ref, { displayName: 'x'.repeat(201) }));
    await assertFails(updateDoc(ref, { photoURL: 42 }));
  });
});

describe('Campos personalizados (meta/fields y custom)', () => {
  const fields = [{ id: 'fpoliza', label: 'Nº de póliza', type: 'text', target: 'sale', options: [], required: true, services: [], alertDays: null, showInList: true, archived: false }];
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}`, `valor ${i}`]));

  it('todos leen la definición; solo un admin la cambia', async () => {
    await seed({ 'meta/fields': { fields } });
    await assertSucceeds(getDoc(doc(db(LUIS), 'meta/fields')));
    await assertFails(setDoc(doc(db(LUIS), 'meta/fields'), { fields: [] }));
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/fields'), { fields, updatedAt: serverTimestamp(), updatedBy: ANA }));
    await assertFails(setDoc(doc(db(ANA), 'meta/fields'), { fields, otro: 1 }));
    await assertFails(setDoc(doc(db(ANA), 'meta/fields'), { fields: 'no es lista' }));
    await assertFails(setDoc(doc(db(ANA), 'meta/fields'), { fields: Array.from({ length: 41 }, () => fields[0]) }));
  });

  it('el contacto guarda sus valores en un mapa', async () => {
    const ref = doc(db(LUIS), 'contacts/c2');
    await assertSucceeds(updateDoc(ref, { custom: { fidioma: 'Español', fnac: '1981-06-09', fvip: true } }));
    await assertSucceeds(updateDoc(ref, { custom: many(40) }));
    await assertFails(updateDoc(ref, { custom: many(41) }));
    await assertFails(updateDoc(ref, { custom: 'Español' }));
  });

  it('la venta guarda sus valores, también ganada y con cuatro servicios', async () => {
    await seed({ 'services/tour': { name: 'Tour', description: '', price: 180, unit: 'persona', active: true } });
    const tourLine = { serviceId: 'tour', serviceName: 'Tour', quantity: 1, unitPrice: 180, ack: null };
    const extras = [tourLine, tourLine, tourLine];
    // El caso más caro de las reglas de leads: venta con cuatro servicios y sus campos.
    await assertSucceeds(
      setDoc(doc(db(LUIS), 'leads/n'), lead(LUIS, { stage: 'won', extras, value: 2060 + 3 * 185.4, custom: many(40) })),
    );
    await assertFails(setDoc(doc(db(LUIS), 'leads/n2'), lead(LUIS, { custom: ['PG-1'] })));
    await seed({ 'leads/luis-won': lead(LUIS, { stage: 'won' }) });
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-won'), { custom: { fpoliza: 'PG-4418', frenueva: '2027-03-14' } }));
    // Editar una venta de cuatro servicios con sus campos sigue cabiendo en el tope de cálculo.
    await seed({ 'leads/luis-big': lead(LUIS, { stage: 'won', extras, value: 2060 + 3 * 185.4, custom: many(40) }) });
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-big'), { custom: many(40), notes: 'renovada' }));
  });
});

describe('Venta ganada: solo un admin la reabre o la borra', () => {
  beforeEach(async () => {
    await seed({ 'leads/luis-won': lead(LUIS, { stage: 'won' }) });
  });

  it('un vendedor no la devuelve a otra etapa ni la borra', async () => {
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-won'), { stage: 'negotiation', wonAt: null }));
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-won'), { stage: 'lost' }));
    await assertFails(deleteDoc(doc(db(LUIS), 'leads/luis-won')));
    // Sí puede ganar un lead suyo y seguir editando la venta.
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-1'), { stage: 'won' }));
    await assertSucceeds(updateDoc(doc(db(LUIS), 'leads/luis-won'), { notes: 'pagado' }));
  });

  it('un admin la reabre y la borra', async () => {
    await assertSucceeds(updateDoc(doc(db(ANA), 'leads/luis-won'), { stage: 'negotiation', wonAt: null }));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'leads/luis-won')));
  });
});

describe('Última entrada y salida (sessions)', () => {
  const now = serverTimestamp;

  it('cada miembro anota su entrada y su salida con la hora del servidor', async () => {
    const ref = doc(db(LUIS), `sessions/${LUIS}`);
    await assertSucceeds(setDoc(ref, { signInAt: now() }, { merge: true }));
    await assertSucceeds(setDoc(ref, { signOutAt: now(), signOutReason: 'manual' }, { merge: true }));
    await assertSucceeds(setDoc(ref, { signOutAt: now(), signOutReason: 'idle' }, { merge: true }));
    await assertSucceeds(setDoc(ref, { signInAt: now() }, { merge: true }));
  });

  it('nadie anota ni cambia la de otro, ni siquiera un admin', async () => {
    await assertFails(setDoc(doc(db(LUIS), `sessions/${PEDRO}`), { signInAt: now() }, { merge: true }));
    await assertFails(setDoc(doc(db(ANA), `sessions/${LUIS}`), { signOutAt: now(), signOutReason: 'manual' }, { merge: true }));
    await seed({ [`sessions/${PEDRO}`]: { signInAt: Timestamp.now() } });
    await assertFails(deleteDoc(doc(db(ANA), `sessions/${PEDRO}`)));
    await assertFails(deleteDoc(doc(db(PEDRO), `sessions/${PEDRO}`)));
  });

  it('no se puede inventar la fecha, el motivo ni otros campos', async () => {
    const ref = doc(db(LUIS), `sessions/${LUIS}`);
    const ayer = Timestamp.fromMillis(Date.now() - 86_400_000);
    await assertFails(setDoc(ref, { signInAt: ayer }, { merge: true }));
    await assertFails(setDoc(ref, { signOutAt: ayer, signOutReason: 'manual' }, { merge: true }));
    await assertFails(setDoc(ref, { signOutAt: now(), signOutReason: 'otro' }, { merge: true }));
    await assertFails(setDoc(ref, { signOutAt: now() }, { merge: true }));
    await assertFails(setDoc(ref, { signInAt: now(), ip: '1.2.3.4' }, { merge: true }));
  });

  it('quien no es miembro activo no anota nada', async () => {
    await assertFails(setDoc(doc(db(INES), `sessions/${INES}`), { signInAt: now() }, { merge: true }));
    await assertFails(setDoc(doc(db(STRANGER), `sessions/${STRANGER}`), { signInAt: now() }, { merge: true }));
  });

  it('solo un admin lo lee', async () => {
    await seed({ [`sessions/${LUIS}`]: { signInAt: Timestamp.now() } });
    await assertSucceeds(getDoc(doc(db(ANA), `sessions/${LUIS}`)));
    await assertSucceeds(getDocs(collection(db(ANA), 'sessions')));
    await assertFails(getDoc(doc(db(LUIS), `sessions/${LUIS}`)));
    await assertFails(getDoc(doc(db(PEDRO), `sessions/${LUIS}`)));
    await assertFails(getDocs(collection(db(PEDRO), 'sessions')));
  });
});

describe('Empresa (meta/company)', () => {
  const company = (extra: Record<string, unknown> = {}) => ({
    legalName: 'Viajes SA LLC',
    tradeName: 'Viajes SA',
    taxId: '12-3456789',
    address1: '1 Main St',
    address2: '',
    city: 'Miami',
    state: 'FL',
    zip: '33101',
    phone: '',
    email: '',
    website: '',
    logo: '',
    fiscalYearStart: 1,
    taxRate: 7,
    invoicePrefix: 'INV-',
    ...extra,
  });

  it('todo el equipo la lee; solo un admin la escribe', async () => {
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/company'), company()));
    await assertSucceeds(getDoc(doc(db(LUIS), 'meta/company')));
    await assertFails(getDoc(doc(db(STRANGER), 'meta/company')));
    await assertFails(setDoc(doc(db(LUIS), 'meta/company'), company()));
  });

  it('el impuesto y el mes fiscal tienen límites; no admite otros campos', async () => {
    await assertFails(setDoc(doc(db(ANA), 'meta/company'), company({ taxRate: 45 })));
    await assertFails(setDoc(doc(db(ANA), 'meta/company'), company({ fiscalYearStart: 13 })));
    await assertFails(setDoc(doc(db(ANA), 'meta/company'), company({ logo: 'x'.repeat(200_001) })));
    await assertFails(setDoc(doc(db(ANA), 'meta/company'), company({ extra: 1 })));
  });
});

describe('Facturas', () => {
  // Venta ganada de luis: 2060 de subtotal, impuesto 7 % = 144.2.
  const invoice = (n: number, extra: Record<string, unknown> = {}) => ({
    number: n,
    prefix: 'INV-',
    leadId: 'luis-won',
    contactId: 'c1',
    assigneeId: LUIS,
    billTo: { name: 'Cliente', company: 'Empresa', email: '', phone: '', address: '' },
    issuer: { legalName: 'Viajes SA LLC', tradeName: '', taxId: '', address: '', phone: '', email: '', website: '' },
    lines: [{ name: 'Sitio web', quantity: 2, unit: 'unidad', unitPrice: 1030, amount: 2060, taxable: true }],
    subtotal: 2060,
    taxable: 2060,
    taxRate: 7,
    tax: 144.2,
    total: 2204.2,
    currency: 'USD',
    notes: '',
    dueAt: null,
    status: 'issued',
    issuedAt: serverTimestamp(),
    issuedBy: LUIS,
    issuedByName: 'luis',
    ...extra,
  });

  function issue(uid: string, n: number, extra: Record<string, unknown> = {}, leadId = 'luis-won', next = n + 1) {
    const fs = db(uid);
    const batch = writeBatch(fs);
    batch.set(doc(fs, 'invoices', String(n)), invoice(n, { issuedBy: uid, leadId, ...extra }));
    batch.set(doc(fs, 'meta/invoiceSeq'), { next });
    batch.update(doc(fs, 'leads', leadId), { invoiceId: String(n) });
    return batch.commit();
  }

  beforeEach(async () => {
    await seed({
      'meta/company': { legalName: 'Viajes SA LLC', taxRate: 7 },
      'leads/luis-won': lead(LUIS, { stage: 'won' }),
      'leads/pedro-won': lead(PEDRO, { stage: 'won', contactId: 'c2' }),
    });
  });

  it('el vendedor factura su venta ganada con el número siguiente y el impuesto aparte', async () => {
    await assertSucceeds(issue(LUIS, 1));
    await assertSucceeds(getDoc(doc(db(LUIS), 'invoices/1')));
    await assertFails(getDoc(doc(db(PEDRO), 'invoices/1')));
  });

  it('el admin también factura, y puede fijar el número de arranque', async () => {
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/invoiceSeq'), { next: 1001 }));
    await assertFails(setDoc(doc(db(LUIS), 'meta/invoiceSeq'), { next: 2000 }));
    await assertFails(issue(LUIS, 1));
    await assertSucceeds(issue(ANA, 1001, { assigneeId: LUIS }));
  });

  it('no se salta ni se repite un número, ni se factura dos veces la misma venta', async () => {
    await assertFails(issue(LUIS, 2));
    await assertFails(issue(LUIS, 1, {}, 'luis-won', 3));
    await assertSucceeds(issue(LUIS, 1));
    await assertFails(issue(LUIS, 2));
  });

  it('solo ventas ganadas propias, con el subtotal de la venta y el impuesto de la empresa', async () => {
    await assertFails(issue(LUIS, 1, { leadId: 'pedro-won', assigneeId: PEDRO, contactId: 'c2' }, 'pedro-won'));
    await seed({ 'leads/luis-open': lead(LUIS) });
    await assertFails(issue(LUIS, 1, { leadId: 'luis-open' }, 'luis-open'));
    await assertFails(issue(LUIS, 1, { subtotal: 1000, taxable: 1000, tax: 70, total: 1070 }));
    await assertFails(issue(LUIS, 1, { taxRate: 0, tax: 0, total: 2060 }));
    await assertFails(issue(LUIS, 1, { tax: 100, total: 2160 }));
  });

  it('un servicio sin impuesto baja la base imponible', async () => {
    await assertSucceeds(issue(LUIS, 1, { taxable: 0, tax: 0, total: 2060 }));
  });

  it('el admin baja el contador solo a un número libre', async () => {
    await assertSucceeds(issue(LUIS, 1));
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/invoiceSeq'), { next: 10 }));
    await assertFails(setDoc(doc(db(ANA), 'meta/invoiceSeq'), { next: 1 }));
    await assertFails(setDoc(doc(db(ANA), 'meta/invoiceSeq'), { next: 0 }));
    await assertSucceeds(setDoc(doc(db(ANA), 'meta/invoiceSeq'), { next: 2 }));
  });

  it('no se edita ni se borra vigente; solo un admin la anula, y luego la puede borrar', async () => {
    await assertSucceeds(issue(LUIS, 1));
    await assertFails(updateDoc(doc(db(LUIS), 'invoices/1'), { total: 1 }));
    await assertFails(deleteDoc(doc(db(ANA), 'invoices/1')));
    await assertFails(updateDoc(doc(db(LUIS), 'leads/luis-won'), { invoiceId: null }));
    // Con factura vigente la venta no se reabre ni se borra.
    await assertFails(updateDoc(doc(db(ANA), 'leads/luis-won'), { stage: 'negotiation' }));
    await assertFails(deleteDoc(doc(db(ANA), 'leads/luis-won')));

    const voidIt = (uid: string) => {
      const fs = db(uid);
      const batch = writeBatch(fs);
      batch.update(doc(fs, 'invoices/1'), { status: 'void', voidReason: 'Error en datos', voidedAt: serverTimestamp(), voidedBy: uid });
      batch.update(doc(fs, 'leads/luis-won'), { invoiceId: null });
      return batch.commit();
    };
    await assertFails(voidIt(LUIS));
    await assertSucceeds(voidIt(ANA));
    // Anulada, la venta se vuelve a facturar con el número siguiente.
    await assertSucceeds(issue(LUIS, 2));
    // La anulada la borra solo un admin; la vigente, nadie.
    await assertFails(deleteDoc(doc(db(LUIS), 'invoices/1')));
    await assertFails(deleteDoc(doc(db(ANA), 'invoices/2')));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'invoices/1')));
  });

  // Factura 1 de luis: total 2204.2.
  function pay(
    uid: string,
    amount: number,
    paid: number,
    id = `p${Math.round(paid * 100)}`,
    extra: Record<string, unknown> = {},
  ) {
    const fs = db(uid);
    const batch = writeBatch(fs);
    batch.set(doc(fs, 'invoices/1/payments', id), {
      amount,
      method: 'zelle',
      paidAt: Timestamp.now(),
      note: '',
      createdBy: uid,
      createdByName: uid,
      createdAt: serverTimestamp(),
      ...extra,
    });
    batch.update(doc(fs, 'invoices/1'), { paid, lastPaymentId: id });
    return batch.commit();
  }
  function undo(uid: string, id: string, paid: number, reason = 'Monto equivocado') {
    const fs = db(uid);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'invoices/1/payments', id), {
      undone: true,
      undoReason: reason,
      undoneAt: serverTimestamp(),
      undoneBy: uid,
    });
    batch.update(doc(fs, 'invoices/1'), { paid, lastPaymentId: id });
    return batch.commit();
  }

  it('el responsable registra abonos hasta el total; lo pagado sube con cada pago', async () => {
    await assertSucceeds(issue(LUIS, 1));
    await assertSucceeds(pay(LUIS, 1000, 1000));
    await assertSucceeds(getDocs(collection(db(LUIS), 'invoices/1/payments')));
    await assertFails(getDocs(collection(db(PEDRO), 'invoices/1/payments')));
    // Más que el saldo, o lo pagado de la factura sin cuadrar con el pago.
    await assertFails(pay(LUIS, 1300, 2300));
    await assertFails(pay(LUIS, 100, 1500));
    await assertFails(pay(LUIS, 0, 1000));
    await assertFails(pay(LUIS, 100, 1100, 'px', { method: 'bitcoin' }));
    // Lo pagado no se toca sin un pago en el mismo lote.
    await assertFails(
      updateDoc(doc(db(LUIS), 'invoices/1'), { paid: 2204.2, lastPaymentId: 'p100000' }),
    );
    await assertFails(updateDoc(doc(db(LUIS), 'invoices/1'), { paid: 2204.2 }));
    // Otro vendedor no paga una factura ajena; el admin sí. Completa el total.
    await assertFails(pay(PEDRO, 100, 1100));
    await assertSucceeds(pay(ANA, 1204.2, 2204.2));
    await assertFails(pay(ANA, 1, 2205.2));
  });

  it('un pago no se edita ni se borra; solo un admin lo deshace y el saldo vuelve', async () => {
    await assertSucceeds(issue(LUIS, 1));
    await assertSucceeds(pay(LUIS, 500, 500, 'a'));
    await assertFails(updateDoc(doc(db(LUIS), 'invoices/1/payments/a'), { amount: 50 }));
    await assertFails(deleteDoc(doc(db(ANA), 'invoices/1/payments/a')));
    await assertFails(undo(LUIS, 'a', 0));
    await assertFails(undo(ANA, 'a', 100));
    await assertFails(undo(ANA, 'a', 0, ''));
    await assertSucceeds(undo(ANA, 'a', 0));
    // No se deshace dos veces.
    await assertFails(undo(ANA, 'a', 0));
  });

  it('una factura con pagos vigentes no se anula; deshechos, sí', async () => {
    await assertSucceeds(issue(LUIS, 1));
    await assertSucceeds(pay(LUIS, 500, 500, 'a'));
    const voidIt = () => {
      const fs = db(ANA);
      const batch = writeBatch(fs);
      batch.update(doc(fs, 'invoices/1'), {
        status: 'void',
        voidReason: 'Error',
        voidedAt: serverTimestamp(),
        voidedBy: ANA,
      });
      batch.update(doc(fs, 'leads/luis-won'), { invoiceId: null });
      return batch.commit();
    };
    await assertFails(voidIt());
    await assertSucceeds(undo(ANA, 'a', 0));
    await assertSucceeds(voidIt());
    // Anulada, no admite pagos.
    await assertFails(pay(ANA, 100, 100, 'b'));
    // Al borrar la factura anulada, sus pagos se van con ella (solo el admin).
    await assertFails(deleteDoc(doc(db(LUIS), 'invoices/1/payments/a')));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'invoices/1/payments/a')));
  });

  it('los pagos de una factura vigente no se borran', async () => {
    await assertSucceeds(issue(LUIS, 1));
    await assertSucceeds(pay(LUIS, 500, 500, 'a'));
    await assertFails(deleteDoc(doc(db(ANA), 'invoices/1/payments/a')));
  });
});

describe('Registro de borrados', () => {
  const entry = (by: string, extra: Record<string, unknown> = {}) => ({
    kind: 'lead',
    refId: 'luis-1',
    label: 'Cliente · Sitio web',
    detail: '1 nota',
    snapshot: { stage: 'new', value: 2060 },
    by,
    byName: by,
    at: serverTimestamp(),
    ...extra,
  });

  it('el admin deja la entrada en el mismo lote que el borrado', async () => {
    const fs = db(ANA);
    const batch = writeBatch(fs);
    batch.delete(doc(fs, 'leads/luis-1'));
    batch.set(doc(collection(fs, 'deletions')), entry(ANA));
    await assertSucceeds(batch.commit());
  });

  it('un vendedor anota sus borrados pero no lee el registro', async () => {
    await assertSucceeds(setDoc(doc(db(LUIS), 'deletions/z'), entry(LUIS)));
    await assertFails(setDoc(doc(db(LUIS), 'deletions/w'), entry(ANA)));
    await assertFails(setDoc(doc(db(STRANGER), 'deletions/w'), entry(STRANGER)));
    await seed({ 'deletions/x': { ...entry(ANA), at: Timestamp.now() } });
    await assertFails(getDoc(doc(db(LUIS), 'deletions/x')));
    await assertSucceeds(getDoc(doc(db(ANA), 'deletions/x')));
  });

  it('nadie lo edita ni lo borra, y no se inventa autor, fecha ni tipo', async () => {
    await seed({ 'deletions/x': { ...entry(ANA), at: Timestamp.now() } });
    await assertFails(updateDoc(doc(db(ANA), 'deletions/x'), { label: 'otra cosa' }));
    await assertFails(deleteDoc(doc(db(ANA), 'deletions/x')));
    await assertFails(setDoc(doc(db(ANA), 'deletions/y'), entry(LUIS)));
    await assertFails(setDoc(doc(db(ANA), 'deletions/y'), entry(ANA, { at: Timestamp.now() })));
    await assertFails(setDoc(doc(db(ANA), 'deletions/y'), entry(ANA, { kind: 'otro' })));
  });
});

describe('Sitios web (claves de entrada de leads)', () => {
  const key = (by: string, extra: Record<string, unknown> = {}) => ({
    name: 'Web Acme',
    domain: 'acme.com',
    assigneeId: LUIS,
    active: true,
    secretHash: 'a'.repeat(64),
    createdBy: by,
    createdAt: serverTimestamp(),
    ...extra,
  });

  it('solo el admin crea una clave, con hash y responsable del equipo', async () => {
    await assertSucceeds(setDoc(doc(db(ANA), 'intakeKeys/k1'), key(ANA)));
    await assertSucceeds(setDoc(doc(db(ANA), 'intakeKeys/k2'), key(ANA, { assigneeId: '' })));
    await assertFails(setDoc(doc(db(LUIS), 'intakeKeys/k3'), key(LUIS)));
    await assertFails(setDoc(doc(db(ANA), 'intakeKeys/k3'), key(ANA, { secretHash: 'secreto-en-claro' })));
    await assertFails(setDoc(doc(db(ANA), 'intakeKeys/k3'), key(ANA, { assigneeId: STRANGER })));
    await assertFails(setDoc(doc(db(ANA), 'intakeKeys/k3'), key(ANA, { secret: 'x' })));
    await assertFails(setDoc(doc(db(ANA), 'intakeKeys/k3'), key(ANA, { active: false })));
  });

  it('el admin la edita o desactiva, no cambia el hash y solo borra una desactivada; el vendedor no la ve', async () => {
    await seed({ 'intakeKeys/k1': { ...key(ANA), createdAt: Timestamp.now() } });
    await assertFails(deleteDoc(doc(db(ANA), 'intakeKeys/k1')));
    await assertSucceeds(updateDoc(doc(db(ANA), 'intakeKeys/k1'), { active: false, name: 'Web', updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(ANA), 'intakeKeys/k1'), { secretHash: 'b'.repeat(64) }));
    await assertFails(updateDoc(doc(db(ANA), 'intakeKeys/k1'), { receivedCount: 0 }));
    // Avisos por email: al responsable (sí/no) y hasta 5 correos más.
    await assertSucceeds(updateDoc(doc(db(ANA), 'intakeKeys/k1'), { notifyAssignee: false, notifyEmails: ['rafa@acme.com'], updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(ANA), 'intakeKeys/k1'), { notifyAssignee: 'no' }));
    await assertFails(updateDoc(doc(db(ANA), 'intakeKeys/k1'), { notifyEmails: 'rafa@acme.com' }));
    await assertFails(updateDoc(doc(db(ANA), 'intakeKeys/k1'), { notifyEmails: ['1@a.co', '2@a.co', '3@a.co', '4@a.co', '5@a.co', '6@a.co'] }));
    await assertFails(updateDoc(doc(db(LUIS), 'intakeKeys/k1'), { notifyEmails: ['luis@acme.com'] }));
    await assertFails(getDoc(doc(db(LUIS), 'intakeKeys/k1')));
    await assertFails(updateDoc(doc(db(LUIS), 'intakeKeys/k1'), { active: false }));
  });

  it('el super-admin crea y gestiona las claves de una empresa desde /platform, sin tocar el hash', async () => {
    await assertSucceeds(setDoc(doc(db(RAFA), 'intakeKeys/p1'), key(RAFA, { assigneeId: '' })));
    await assertSucceeds(getDocs(collection(db(RAFA), 'intakeKeys')));
    await assertSucceeds(updateDoc(doc(db(RAFA), 'intakeKeys/p1'), { active: false, assigneeId: LUIS, updatedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db(RAFA), 'intakeKeys/p1'), { secretHash: 'b'.repeat(64) }));
    await assertFails(setDoc(doc(db(RAFA), 'intakeKeys/p2'), key(RAFA, { assigneeId: STRANGER })));
    // Borrar: solo desactivado, admin o super-admin, con su entrada en el Registro.
    await assertSucceeds(updateDoc(doc(db(RAFA), 'intakeKeys/p1'), { active: true, updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db(RAFA), 'intakeKeys/p1')));
    await assertSucceeds(updateDoc(doc(db(RAFA), 'intakeKeys/p1'), { active: false, updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(db(LUIS), 'intakeKeys/p1')));
    const log = { kind: 'site', refId: 'p1', label: 'Web', detail: '', snapshot: {}, by: RAFA, byName: 'Rafa', at: serverTimestamp() };
    await assertSucceeds(setDoc(doc(db(RAFA), 'deletions/s1'), log));
    await assertSucceeds(deleteDoc(doc(db(RAFA), 'intakeKeys/p1')));
    await assertSucceeds(setDoc(doc(db(ANA), 'intakeKeys/p3'), key(ANA, { assigneeId: '' })));
    await assertSucceeds(updateDoc(doc(db(ANA), 'intakeKeys/p3'), { active: false, updatedAt: serverTimestamp() }));
    await assertSucceeds(setDoc(doc(db(ANA), 'deletions/s3'), { ...log, refId: 'p3', by: ANA }));
    await assertSucceeds(deleteDoc(doc(db(ANA), 'intakeKeys/p3')));
    // Y los ve de todas las empresas a la vez; un admin, no.
    await assertSucceeds(getDocs(collectionGroup(db(RAFA), 'intakeKeys')));
    await assertFails(getDocs(collectionGroup(db(ANA), 'intakeKeys')));
    await assertFails(setDoc(doc(db(RAFA), 'intakeKeys/p3'), key(ANA)));
    await assertFails(getDoc(doc(db(RAFA), 'intake/k1_s1')));
  });

  it('las entradas recibidas solo las lee el admin y nadie las escribe desde la app', async () => {
    await seed({ 'intake/k1_s1': { name: 'María', status: 'processed', leadId: 'luis-1' } });
    await assertSucceeds(getDoc(doc(db(ANA), 'intake/k1_s1')));
    await assertFails(getDoc(doc(db(LUIS), 'intake/k1_s1')));
    await assertFails(setDoc(doc(db(ANA), 'intake/k1_s2'), { name: 'Falso' }));
    await assertFails(setDoc(rawDoc(env.unauthenticatedContext().firestore() as unknown as Firestore, `${TENANT}/intake/x`), { name: 'Spam' }));
    await assertFails(getDoc(rawDoc(db(BERTA), `${TENANT}/intake/k1_s1`)));
  });
});

describe('Aislamiento entre empresas', () => {
  it('un miembro de una empresa no lee ni escribe en otra', async () => {
    await assertFails(getDoc(rawDoc(db(ANA), `${OTHER}/contacts/b1`)));
    await assertFails(getDocs(rawCollection(db(ANA), `${OTHER}/contacts`)));
    await assertFails(setDoc(rawDoc(db(ANA), `${OTHER}/contacts/x`), contact(ANA)));
    await assertFails(getDoc(doc(db(BERTA), 'contacts/c1')));
    await assertSucceeds(getDoc(rawDoc(db(BERTA), `${OTHER}/contacts/b1`)));
  });

  it('un admin de una empresa no invita ni cambia roles en otra', async () => {
    const invite = { email: 'nuevo@ejemplo.com', role: 'admin', invitedBy: ANA };
    await assertFails(setDoc(rawDoc(db(ANA), `${OTHER}/invites/nuevo@ejemplo.com`), invite));
    await assertFails(updateDoc(rawDoc(db(ANA), `${OTHER}/members/${BERTA}`), { active: false }));
    await assertFails(setDoc(rawDoc(db(ANA), `${OTHER}/members/${ANA}`), member(ANA, 'admin')));
  });

  it('una invitación de una empresa no da de alta en otra', async () => {
    await seedRaw({ [`${OTHER}/invites/${emailOf(STRANGER)}`]: { email: emailOf(STRANGER), role: 'member', invitedBy: BERTA } });
    await assertFails(setDoc(doc(db(STRANGER), `members/${STRANGER}`), member(STRANGER, 'member')));
    await assertSucceeds(setDoc(rawDoc(db(STRANGER), `${OTHER}/members/${STRANGER}`), member(STRANGER, 'member')));
  });

  it('las búsquedas en todas las empresas solo devuelven lo propio', async () => {
    await seedRaw({ [`${OTHER}/members/${LUIS}`]: member(LUIS, 'admin') });
    await assertSucceeds(getDocs(query(collectionGroup(db(LUIS), 'members'), where('uid', '==', LUIS))));
    await assertFails(getDocs(query(collectionGroup(db(LUIS), 'members'), where('uid', '==', ANA))));
    await assertFails(getDocs(collectionGroup(db(LUIS), 'members')));
    await seedRaw({ [`${OTHER}/invites/${emailOf(STRANGER)}`]: { email: emailOf(STRANGER), role: 'member', invitedBy: BERTA } });
    await assertSucceeds(
      getDocs(query(collectionGroup(db(STRANGER), 'invites'), where('email', '==', emailOf(STRANGER)))),
    );
    await assertFails(getDocs(query(collectionGroup(db(STRANGER), 'invites'), where('email', '==', emailOf(LUIS)))));
  });

  it('la misma persona tiene un rol distinto en cada empresa', async () => {
    await seedRaw({ [`${OTHER}/members/${LUIS}`]: member(LUIS, 'admin') });
    await assertSucceeds(updateDoc(rawDoc(db(LUIS), `${OTHER}/members/${BERTA}`), { role: 'member' }));
    await assertFails(updateDoc(doc(db(LUIS), `members/${PEDRO}`), { role: 'admin' }));
  });

  it('los datos fuera de una empresa (raíz antigua) no se leen ni se escriben', async () => {
    await assertFails(getDoc(rawDoc(db(ANA), 'contacts/c1')));
    await assertFails(setDoc(rawDoc(db(ANA), 'contacts/x'), contact(ANA)));
    await assertFails(setDoc(rawDoc(db(ANA), `members/${ANA}`), member(ANA, 'admin')));
  });
});

describe('Empresa suspendida', () => {
  it('nadie de la empresa lee ni escribe, pero ve su empresa y su ficha', async () => {
    await seedRaw({ [TENANT]: { name: 'Acme', active: false } });
    await assertFails(getDoc(doc(db(ANA), 'contacts/c1')));
    await assertFails(setDoc(doc(db(LUIS), 'contacts/x'), contact(LUIS)));
    await assertFails(updateDoc(doc(db(ANA), `members/${LUIS}`), { role: 'admin' }));
    await assertSucceeds(getDoc(rawDoc(db(LUIS), TENANT)));
    await assertSucceeds(getDoc(doc(db(LUIS), `members/${LUIS}`)));
    // La otra empresa sigue como siempre.
    await assertSucceeds(getDoc(rawDoc(db(BERTA), `${OTHER}/contacts/b1`)));
  });
});

describe('Super-admin de la plataforma', () => {
  it('ve las empresas, su equipo y sus negocios, pero no el resto de sus datos', async () => {
    await seed({ [`sessions/${LUIS}`]: { signInAt: Timestamp.now() } });
    await assertSucceeds(getDoc(rawDoc(db(RAFA), TENANT)));
    await assertSucceeds(getDocs(collection(db(RAFA), 'members')));
    await assertSucceeds(getDocs(collection(db(RAFA), 'leads')));
    await assertSucceeds(getDoc(doc(db(RAFA), 'leads/luis-1')));
    await assertSucceeds(getDoc(doc(db(RAFA), `sessions/${LUIS}`)));
    await assertFails(getDoc(doc(db(RAFA), 'contacts/c1')));
    await assertFails(getDocs(collection(db(RAFA), 'followups')));
    await assertFails(getDocs(collection(db(RAFA), 'leads/luis-1/activities')));
    await assertFails(getDoc(doc(db(RAFA), 'meta/company')));
    await assertFails(getDoc(rawDoc(db(ANA), OTHER)));
  });

  it('lista equipos, invitaciones, entradas y negocios de todas las empresas a la vez', async () => {
    await seedRaw({ [`${OTHER}/leads/b-1`]: lead(BERTA) });
    for (const group of ['members', 'invites', 'sessions', 'leads']) {
      await assertSucceeds(getDocs(collectionGroup(db(RAFA), group)));
    }
    // Nadie más: ni un admin de una empresa.
    await assertFails(getDocs(collectionGroup(db(ANA), 'leads')));
    await assertFails(getDocs(collectionGroup(db(ANA), 'sessions')));
    await assertFails(getDocs(collectionGroup(db(ANA), 'invites')));
  });

  it('no escribe en los negocios de una empresa', async () => {
    await assertFails(updateDoc(doc(db(RAFA), 'leads/luis-1'), { notes: 'x' }));
    await assertFails(deleteDoc(doc(db(RAFA), 'leads/luis-1')));
  });

  it('cambia el rol y el acceso de un miembro, nada más y nunca el suyo', async () => {
    await assertSucceeds(updateDoc(doc(db(RAFA), `members/${LUIS}`), { role: 'admin' }));
    await assertSucceeds(updateDoc(doc(db(RAFA), `members/${PEDRO}`), { active: false }));
    await assertFails(updateDoc(doc(db(RAFA), `members/${ANA}`), { role: 'owner' }));
    await assertFails(updateDoc(doc(db(RAFA), `members/${ANA}`), { displayName: 'Otra' }));
    await seed({ [`members/${RAFA}`]: member(RAFA, 'member') });
    await assertFails(updateDoc(doc(db(RAFA), `members/${RAFA}`), { role: 'admin' }));
  });

  it('invita al primer admin y suspende o reactiva la empresa', async () => {
    const invite = { email: 'jefa@ejemplo.com', role: 'admin', invitedBy: RAFA };
    await assertSucceeds(setDoc(doc(db(RAFA), 'invites/jefa@ejemplo.com'), invite));
    await assertSucceeds(updateDoc(rawDoc(db(RAFA), TENANT), { active: false, updatedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(rawDoc(db(RAFA), TENANT), { active: true, name: 'Acme Inc.' }));
    await assertFails(updateDoc(rawDoc(db(ANA), TENANT), { active: false }));
    await assertFails(updateDoc(rawDoc(db(RAFA), TENANT), { createdBy: ANA }));
    await assertFails(deleteDoc(rawDoc(db(RAFA), TENANT)));
  });

  it('el super-admin entra como admin en cualquier empresa activa, sin invitación', async () => {
    const me = { uid: RAFA, email: emailOf(RAFA), displayName: 'Rafa', photoURL: null, role: 'admin', active: true, createdAt: serverTimestamp(), platform: true };
    await assertFails(getDocs(collection(db(RAFA), 'contacts')));
    // Sin la marca `platform`, o como vendedor, no.
    await assertFails(setDoc(doc(db(RAFA), `members/${RAFA}`), { ...me, platform: false }));
    await assertFails(setDoc(doc(db(RAFA), `members/${RAFA}`), { ...me, role: 'member' }));
    await assertSucceeds(setDoc(doc(db(RAFA), `members/${RAFA}`), me));
    await assertSucceeds(getDocs(collection(db(RAFA), 'contacts')));
    // Quien no es super-admin no se cuela así.
    await assertFails(setDoc(doc(db(STRANGER), `members/${STRANGER}`), { ...me, uid: STRANGER, email: emailOf(STRANGER) }));
    // Si el admin de la empresa le quita el acceso, lo recupera (pero no se cambia otra cosa).
    await assertSucceeds(updateDoc(doc(db(ANA), `members/${RAFA}`), { active: false }));
    await assertFails(updateDoc(doc(db(RAFA), `members/${RAFA}`), { active: true, displayName: 'Otro' }));
    await assertSucceeds(updateDoc(doc(db(RAFA), `members/${RAFA}`), { active: true, role: 'admin', platform: true }));
    // En una empresa suspendida, no entra.
    await seedRaw({ [OTHER]: { name: 'Beta', active: false } });
    await assertFails(setDoc(rawDoc(db(RAFA), `${OTHER}/members/${RAFA}`), me));
  });

  it('nadie se pone la marca de super-admin desde la app', async () => {
    await assertFails(setDoc(rawDoc(db(ANA), `platformAdmins/${ANA}`), { email: emailOf(ANA) }));
    await assertSucceeds(getDoc(rawDoc(db(RAFA), `platformAdmins/${RAFA}`)));
    await assertFails(getDoc(rawDoc(db(ANA), `platformAdmins/${RAFA}`)));
  });

  it('el super-admin marca sus avisos como vistos (solo esa hora, la del servidor)', async () => {
    await assertSucceeds(updateDoc(rawDoc(db(RAFA), `platformAdmins/${RAFA}`), { inboxSeenAt: serverTimestamp() }));
    // Ni otra hora, ni otro campo, ni la marca de otro.
    await assertFails(updateDoc(rawDoc(db(RAFA), `platformAdmins/${RAFA}`), { inboxSeenAt: new Date(2030, 0, 1) }));
    await assertFails(updateDoc(rawDoc(db(RAFA), `platformAdmins/${RAFA}`), { inboxSeenAt: serverTimestamp(), email: 'x@y.z' }));
    await assertFails(updateDoc(rawDoc(db(ANA), `platformAdmins/${RAFA}`), { inboxSeenAt: serverTimestamp() }));
    await assertFails(deleteDoc(rawDoc(db(RAFA), `platformAdmins/${RAFA}`)));
  });
});

describe('Solicitudes de acceso (login)', () => {
  const req = { name: 'Ana', company: 'Alba', email: 'ana@alba.com', status: 'new', count: 1 };

  it('solo las lee el super-admin; nadie las crea ni las borra desde la app', async () => {
    await seedRaw({ 'accessRequests/r1': req });
    await assertSucceeds(getDoc(rawDoc(db(RAFA), 'accessRequests/r1')));
    await assertSucceeds(getDocs(rawCollection(db(RAFA), 'accessRequests')));
    await assertFails(getDoc(rawDoc(db(ANA), 'accessRequests/r1')));
    await assertFails(setDoc(rawDoc(db(RAFA), 'accessRequests/r2'), req));
    await assertFails(setDoc(rawDoc(db(STRANGER), 'accessRequests/r2'), req));
    await assertFails(deleteDoc(rawDoc(db(RAFA), 'accessRequests/r1')));
    await assertFails(getDoc(rawDoc(db(RAFA), 'platformMeta/accessRequests')));
  });

  it('el super-admin la marca atendida (con su uid y la hora del servidor) y la reabre', async () => {
    await seedRaw({ 'accessRequests/r1': req });
    const ref = rawDoc(db(RAFA), 'accessRequests/r1');
    await assertFails(updateDoc(ref, { status: 'done', handledAt: new Date(2030, 0, 1), handledBy: RAFA }));
    await assertFails(updateDoc(ref, { status: 'done', handledAt: serverTimestamp(), handledBy: ANA }));
    await assertFails(updateDoc(ref, { status: 'done', handledAt: serverTimestamp(), handledBy: RAFA, email: 'x@y.z' }));
    await assertFails(updateDoc(rawDoc(db(ANA), 'accessRequests/r1'), { status: 'done', handledAt: serverTimestamp(), handledBy: ANA }));
    await assertSucceeds(updateDoc(ref, { status: 'done', handledAt: serverTimestamp(), handledBy: RAFA }));
    await assertFails(updateDoc(ref, { status: 'new' }));
    await assertSucceeds(updateDoc(ref, { status: 'new', handledAt: deleteField(), handledBy: deleteField() }));
  });
});

describe('Empresa de ventas de la plataforma (platformMeta/sales)', () => {
  const sales = () => ({ tenantId: 'acme', keyId: 'k1', updatedAt: serverTimestamp(), updatedBy: RAFA });

  it('solo el super-admin la elige, con un sitio que exista, y la quita', async () => {
    await seedRaw({ [`${TENANT}/intakeKeys/k1`]: { name: 'Landing', active: true } });
    const ref = rawDoc(db(RAFA), 'platformMeta/sales');
    await assertFails(setDoc(rawDoc(db(ANA), 'platformMeta/sales'), { ...sales(), updatedBy: ANA }));
    await assertFails(setDoc(ref, { ...sales(), keyId: 'nada' }));
    await assertFails(setDoc(ref, { ...sales(), updatedBy: ANA }));
    await assertFails(setDoc(ref, { ...sales(), extra: 1 }));
    await assertSucceeds(setDoc(ref, sales()));
    await assertSucceeds(getDoc(ref));
    await assertFails(getDoc(rawDoc(db(ANA), 'platformMeta/sales')));
    await assertFails(deleteDoc(rawDoc(db(ANA), 'platformMeta/sales')));
    await assertSucceeds(deleteDoc(ref));
    // El contador de las solicitudes sigue sin leerse.
    await assertFails(getDoc(rawDoc(db(RAFA), 'platformMeta/accessRequests')));
  });
});

describe('Registro de las colas del listado (prospecting)', () => {
  const entry = (by: string, extra: Record<string, unknown> = {}) => ({
    contactId: 'c3',
    name: 'Panadería Sol',
    action: 'no-answer',
    by,
    at: serverTimestamp(),
    ...extra,
  });

  beforeEach(async () => {
    await seed({ 'contacts/c3': { ...contact(LUIS), toCall: true, callAttempts: 0 } });
  });

  it('el vendedor anota su "no contesta" en el mismo lote que el contacto', async () => {
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'contacts/c3'), { callAttempts: 1, lastCallAt: serverTimestamp() });
    batch.set(doc(collection(fs, 'prospecting')), entry(LUIS));
    await assertSucceeds(batch.commit());
  });

  it('"no me sirve" y "completado" también; nada más, ni de otro contacto inexistente', async () => {
    await assertSucceeds(setDoc(doc(db(LUIS), 'prospecting/a'), entry(LUIS, { action: 'discarded' })));
    await assertSucceeds(setDoc(doc(db(LUIS), 'prospecting/b'), entry(LUIS, { action: 'completed' })));
    await assertFails(setDoc(doc(db(LUIS), 'prospecting/c'), entry(LUIS, { action: 'won' })));
    await assertFails(setDoc(doc(db(LUIS), 'prospecting/d'), entry(LUIS, { contactId: 'nadie' })));
    await assertFails(setDoc(doc(db(LUIS), 'prospecting/e'), entry(LUIS, { extra: 1 })));
  });

  it('nadie anota a nombre de otro ni con otra hora, y quien no es del equipo no anota', async () => {
    await assertFails(setDoc(doc(db(LUIS), 'prospecting/a'), entry(PEDRO)));
    await assertFails(setDoc(doc(db(LUIS), 'prospecting/a'), entry(LUIS, { at: Timestamp.now() })));
    await assertFails(setDoc(doc(db(STRANGER), 'prospecting/a'), entry(STRANGER)));
    await assertFails(setDoc(doc(db(INES), 'prospecting/a'), entry(INES)));
  });

  it('el vendedor lee solo lo suyo; el admin, todo', async () => {
    await seed({
      'prospecting/l': { ...entry(LUIS), at: Timestamp.now() },
      'prospecting/p': { ...entry(PEDRO), at: Timestamp.now() },
    });
    await assertSucceeds(getDoc(doc(db(LUIS), 'prospecting/l')));
    await assertFails(getDoc(doc(db(LUIS), 'prospecting/p')));
    await assertSucceeds(getDocs(query(collection(db(LUIS), 'prospecting'), where('by', '==', LUIS))));
    await assertFails(getDocs(query(collection(db(LUIS), 'prospecting'))));
    await assertSucceeds(getDocs(query(collection(db(ANA), 'prospecting'))));
  });

  it('nadie lo edita ni lo borra', async () => {
    await seed({ 'prospecting/l': { ...entry(LUIS), at: Timestamp.now() } });
    await assertFails(updateDoc(doc(db(LUIS), 'prospecting/l'), { action: 'discarded' }));
    await assertFails(deleteDoc(doc(db(LUIS), 'prospecting/l')));
    await assertFails(deleteDoc(doc(db(ANA), 'prospecting/l')));
  });
});

describe('Agenda: «No contestó», Posponer y Descartar', () => {
  const due = Timestamp.fromDate(new Date('2026-11-01T10:00:00Z'));
  const later = Timestamp.fromDate(new Date('2026-11-01T12:00:00Z'));
  const log = (by: string, extra: Record<string, unknown> = {}) => ({
    action: 'snoozed',
    followupId: 'f-luis',
    leadId: 'luis-1',
    name: 'Cliente · Empresa',
    channel: 'call',
    body: '',
    from: due,
    to: later,
    by,
    at: serverTimestamp(),
    ...extra,
  });

  it('«No contestó»: el vendedor cierra su llamada con el resultado, la anota y programa el siguiente intento; y lo deshace', async () => {
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'followups/f-luis'), {
      status: 'done', outcome: 'No contestó (intento 1).', result: 'no-answer', completedAt: serverTimestamp(), completedBy: LUIS,
    });
    batch.set(doc(fs, 'leads/luis-1/activities/na'), { type: 'call', body: 'No contestó (intento 1).', result: 'no-answer', createdBy: LUIS, createdAt: serverTimestamp() });
    batch.set(doc(fs, 'followups/f-next'), { ...followUp('luis-1', LUIS), dueAt: later, attempt: 1, createdAt: serverTimestamp() });
    batch.update(doc(fs, 'leads/luis-1'), { nextFollowUpAt: later, updatedAt: serverTimestamp() });
    await assertSucceeds(batch.commit());

    const undo = writeBatch(fs);
    undo.update(doc(fs, 'followups/f-luis'), {
      status: 'pending', dueAt: due, outcome: deleteField(), result: deleteField(), completedAt: deleteField(), completedBy: deleteField(),
    });
    undo.delete(doc(fs, 'leads/luis-1/activities/na'));
    undo.delete(doc(fs, 'followups/f-next'));
    undo.update(doc(fs, 'leads/luis-1'), { nextFollowUpAt: due, updatedAt: serverTimestamp() });
    await assertSucceeds(undo.commit());
  });

  it('«No le interesa»: el vendedor anota su llamada y pierde el negocio en el mismo lote; y lo deshace', async () => {
    await seed({ 'followups/f-otra': { ...followUp('luis-1', LUIS), dueAt: later } });
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'followups/f-luis'), { status: 'done', outcome: 'Ya tiene el producto', completedAt: serverTimestamp(), completedBy: LUIS });
    batch.set(doc(fs, 'leads/luis-1/activities/call'), { type: 'call', body: 'Ya tiene el producto', createdBy: LUIS, createdAt: serverTimestamp() });
    batch.update(doc(fs, 'contacts/c1'), { [`openBy.${LUIS}`]: increment(-1) });
    batch.update(doc(fs, 'leads/luis-1'), {
      stage: 'lost', lostCode: 'hasIt', lostReason: 'Ya tiene el producto', wonAt: null, lostAt: serverTimestamp(),
      nextFollowUpAt: null, lastContactAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    batch.update(doc(fs, 'followups/f-otra'), { status: 'cancelled' });
    batch.set(doc(fs, 'leads/luis-1/activities/stage'), { type: 'stage', from: 'new', to: 'lost', body: 'Ya lo tiene', createdBy: LUIS, createdAt: serverTimestamp() });
    await assertSucceeds(batch.commit());

    const undo = writeBatch(fs);
    undo.update(doc(fs, 'contacts/c1'), { [`openBy.${LUIS}`]: increment(1) });
    undo.update(doc(fs, 'leads/luis-1'), {
      stage: 'new', lostReason: '', lostCode: null, wonAt: null, lostAt: null, nextFollowUpAt: due, lastContactAt: null, updatedAt: serverTimestamp(),
    });
    for (const id of ['f-luis', 'f-otra']) {
      undo.update(doc(fs, `followups/${id}`), {
        status: 'pending', dueAt: due, outcome: deleteField(), result: deleteField(), completedAt: deleteField(), completedBy: deleteField(),
      });
    }
    undo.delete(doc(fs, 'leads/luis-1/activities/call'));
    undo.delete(doc(fs, 'leads/luis-1/activities/stage'));
    await assertSucceeds(undo.commit());
  });

  it('Posponer y Descartar dejan su entrada en el mismo lote', async () => {
    const fs = db(LUIS);
    const batch = writeBatch(fs);
    batch.update(doc(fs, 'followups/f-luis'), { dueAt: later });
    batch.update(doc(fs, 'leads/luis-1'), { nextFollowUpAt: later, updatedAt: serverTimestamp() });
    batch.set(doc(fs, 'agendaLog/s1'), log(LUIS));
    await assertSucceeds(batch.commit());
    await assertSucceeds(setDoc(doc(fs, 'agendaLog/d1'), log(LUIS, { action: 'discarded', to: null })));
  });

  it('nada más que eso: ni otra acción, ni campos de más, ni de otro, ni de un negocio ajeno o un follow-up inexistente', async () => {
    const fs = db(LUIS);
    await assertFails(setDoc(doc(fs, 'agendaLog/a'), log(LUIS, { action: 'done' })));
    await assertFails(setDoc(doc(fs, 'agendaLog/b'), log(LUIS, { extra: 1 })));
    await assertFails(setDoc(doc(fs, 'agendaLog/c'), log(PEDRO)));
    await assertFails(setDoc(doc(fs, 'agendaLog/d'), log(LUIS, { at: Timestamp.now() })));
    await assertFails(setDoc(doc(fs, 'agendaLog/e'), log(LUIS, { leadId: 'pedro-1', followupId: 'f-pedro' })));
    await assertFails(setDoc(doc(fs, 'agendaLog/f'), log(LUIS, { followupId: 'nada' })));
    await assertFails(setDoc(doc(db(STRANGER), 'agendaLog/g'), log(STRANGER)));
  });

  it('lo registrado en la ficha sin tarea: en el mismo lote que el historial, sin follow-up y con un tipo válido', async () => {
    const fs = db(LUIS);
    const logged = (extra: Record<string, unknown> = {}) =>
      log(LUIS, { action: 'logged', followupId: '', channel: 'note', body: 'Prefiere por la tarde', from: serverTimestamp(), to: null, ...extra });
    const batch = writeBatch(fs);
    batch.set(doc(fs, 'leads/luis-1/activities/n1'), { type: 'note', body: 'Prefiere por la tarde', createdBy: LUIS, createdAt: serverTimestamp() });
    batch.set(doc(fs, 'agendaLog/l1'), logged());
    await assertSucceeds(batch.commit());
    await assertSucceeds(setDoc(doc(fs, 'agendaLog/l2'), logged({ channel: 'whatsapp' })));
    await assertFails(setDoc(doc(fs, 'agendaLog/l3'), logged({ channel: 'task' })));
    await assertFails(setDoc(doc(fs, 'agendaLog/l4'), logged({ followupId: 'f-luis' })));
    await assertFails(setDoc(doc(fs, 'agendaLog/l5'), logged({ body: 'x'.repeat(301) })));
    await assertFails(setDoc(doc(fs, 'agendaLog/l6'), logged({ leadId: 'pedro-1' })));
    await assertFails(setDoc(doc(fs, 'agendaLog/l7'), log(LUIS, { channel: 'note' })));
  });

  it('no se edita; su autor la borra al deshacer (10 min), nadie más y nunca después', async () => {
    await seed({
      'agendaLog/reciente': { ...log(LUIS), at: Timestamp.now() },
      'agendaLog/vieja': { ...log(LUIS), at: Timestamp.fromDate(new Date(Date.now() - 11 * 60_000)) },
    });
    await assertFails(updateDoc(doc(db(LUIS), 'agendaLog/reciente'), { to: due }));
    await assertFails(deleteDoc(doc(db(ANA), 'agendaLog/reciente')));
    await assertFails(deleteDoc(doc(db(LUIS), 'agendaLog/vieja')));
    await assertSucceeds(deleteDoc(doc(db(LUIS), 'agendaLog/reciente')));
  });

  it('el vendedor lee solo lo suyo; el admin, todo', async () => {
    await seed({
      'agendaLog/l': { ...log(LUIS), at: Timestamp.now() },
      'agendaLog/p': { ...log(PEDRO, { leadId: 'pedro-1', followupId: 'f-pedro' }), at: Timestamp.now() },
    });
    await assertSucceeds(getDocs(query(collection(db(LUIS), 'agendaLog'), where('by', '==', LUIS))));
    await assertFails(getDoc(doc(db(LUIS), 'agendaLog/p')));
    await assertSucceeds(getDocs(query(collection(db(ANA), 'agendaLog'))));
  });
});
