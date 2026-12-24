import { deleteApp, initializeApp } from 'firebase-admin/app';
import { Firestore, getFirestore } from 'firebase-admin/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ACCESS_LIMIT, AccessRequest, REPEAT_QUIET_MS } from './access-core';
import { accessId, saveAccessRequest } from './access';

// Prueba `saveAccessRequest` contra el emulador de Firestore (`npm run test:emulator`).

let db: Firestore;
const app = initializeApp({ projectId: 'demo-crm-lead' }, 'access-test');
const req = (extra: Partial<AccessRequest> = {}): AccessRequest => ({
  name: 'Ana Pérez',
  company: 'Tienda Alba',
  email: 'ana@alba.com',
  phone: '',
  message: '',
  lang: 'es',
  from: 'login',
  ...extra,
});

beforeAll(() => {
  db = getFirestore(app);
});
afterAll(() => deleteApp(app));
beforeEach(async () => {
  await db.recursiveDelete(db.collection('accessRequests'));
  await db.recursiveDelete(db.collection('platformMeta'));
});

describe('saveAccessRequest', () => {
  it('guarda una ficha por email y avisa una vez al día', async () => {
    const t0 = Date.parse('2026-12-19T12:00:00Z');
    expect(await saveAccessRequest(db, req(), t0)).toEqual({ id: accessId('ana@alba.com'), count: 1, notify: true });
    const again = await saveAccessRequest(db, req({ message: 'Somos 3' }), t0 + 60_000);
    expect(again).toMatchObject({ count: 2, notify: false });
    const doc = (await db.collection('accessRequests').doc(again.id).get()).data()!;
    expect(doc).toMatchObject({ status: 'new', count: 2, message: 'Somos 3', email: 'ana@alba.com' });
    expect(doc['createdAt'].toMillis()).toBe(t0);
    expect((await saveAccessRequest(db, req(), t0 + 60_000 + REPEAT_QUIET_MS)).notify).toBe(true);
  });

  it('una atendida que vuelve a pedir queda pendiente y avisa', async () => {
    const t0 = Date.parse('2026-12-19T12:00:00Z');
    const { id } = await saveAccessRequest(db, req(), t0);
    await db.collection('accessRequests').doc(id).update({ status: 'done', handledAt: new Date(), handledBy: 'rafa' });
    const out = await saveAccessRequest(db, req(), t0 + 1000);
    expect(out.notify).toBe(true);
    const doc = (await db.collection('accessRequests').doc(id).get()).data()!;
    expect(doc['status']).toBe('new');
    expect(doc['handledBy']).toBeUndefined();
  });

  it(`rechaza más de ${ACCESS_LIMIT} por hora en toda la plataforma`, async () => {
    const t0 = Date.parse('2026-12-19T12:00:00Z');
    for (let i = 0; i < ACCESS_LIMIT; i++) await saveAccessRequest(db, req({ email: `p${i}@x.co` }), t0 + i);
    await expect(saveAccessRequest(db, req({ email: 'otra@x.co' }), t0 + 100)).rejects.toMatchObject({ status: 429 });
  });
});
