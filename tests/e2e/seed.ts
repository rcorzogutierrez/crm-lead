import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';

// Datos de prueba que se siembran en el emulador antes de las pruebas (sin pasar por las reglas).
export const PROJECT = 'demo-crm-lead';
export const TENANT = 'e2e';
export const ADMIN = { email: 'admin@e2e.test', name: 'Ana Prueba' };
/** Servicio del catálogo: 1000 por unidad, con impuesto. Bronce (+3 %) → 1030; 7 % de impuesto → 72,10. */
export const SERVICE = { id: 'web', name: 'Sitio web', price: 1000 };
export const TAX_RATE = 7;

const FIRESTORE = { host: '127.0.0.1', port: 8080 };
const AUTH_URL = 'http://127.0.0.1:9099';

export async function seed(): Promise<void> {
  // Cuentas del emulador de Auth: empezar sin ninguna (si el emulador sigue de una corrida anterior).
  const res = await fetch(`${AUTH_URL}/emulator/v1/projects/${PROJECT}/accounts`, {
    method: 'DELETE',
  });
  if (!res.ok)
    throw new Error(
      `No se pudo limpiar el emulador de Auth (${res.status}). ¿Están los emuladores en marcha?`,
    );

  const env = await initializeTestEnvironment({ projectId: PROJECT, firestore: FIRESTORE });
  try {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore();
      const t = `tenants/${TENANT}`;
      await setDoc(doc(db, t), { name: 'Empresa E2E', active: true, createdBy: 'seed' });
      // El admin entra por invitación, como en la vida real (AuthService.ensureMembership).
      await setDoc(doc(db, `${t}/invites/${ADMIN.email}`), {
        email: ADMIN.email,
        role: 'admin',
        invitedBy: 'seed',
      });
      await setDoc(doc(db, `${t}/services/${SERVICE.id}`), {
        kind: 'service',
        name: SERVICE.name,
        description: '',
        price: SERVICE.price,
        unit: '',
        active: true,
        taxable: true,
      });
      await setDoc(doc(db, `${t}/meta/company`), {
        legalName: 'Empresa E2E LLC',
        tradeName: 'Empresa E2E',
        taxRate: TAX_RATE,
        invoicePrefix: 'E2E-',
        address1: '100 Main St',
        city: 'Miami',
        state: 'FL',
        zip: '33101',
      });
    });
  } finally {
    await env.cleanup();
  }
}
