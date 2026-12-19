import { FirebaseOptions } from 'firebase/app';

/**
 * Configuración web pública de Firebase (no es un secreto: la seguridad
 * la dan las reglas de Firestore y los dominios autorizados de Auth).
 */
/** Dominio propio de la app. Desde él, Google muestra "app.crmlead.app" al elegir la cuenta. */
export const APP_DOMAIN = 'app.crmlead.app';

/**
 * Dominio de Auth (el que sale en la ventana de Google y sirve `/__/auth/handler`): el propio cuando la app
 * se abre en app.crmlead.app (Hosting sirve ahí el manejador); en cualquier otro sitio, el de Firebase.
 */
export function authDomainFor(hostname: string | undefined): string {
  return hostname === APP_DOMAIN ? APP_DOMAIN : 'crm-lead-follow-up.firebaseapp.com';
}

export const firebaseConfig: FirebaseOptions = {
  apiKey: 'AIzaSyDvoQA1dVyLSKAC3FswfX3YgTpoP0KWXi4',
  authDomain: authDomainFor(globalThis.location?.hostname),
  projectId: 'crm-lead-follow-up',
  storageBucket: 'crm-lead-follow-up.firebasestorage.app',
  messagingSenderId: '446590405591',
  appId: '1:446590405591:web:ac80104d9fb702d4aa1992',
  measurementId: 'G-G1C7CSE4RH',
};
