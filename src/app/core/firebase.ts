import { EnvironmentProviders, InjectionToken, makeEnvironmentProviders } from '@angular/core';
import { FirebaseApp, initializeApp } from 'firebase/app';
import {
  Auth,
  GoogleAuthProvider,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
  setPersistence,
  signInWithCredential,
} from 'firebase/auth';
import {
  Firestore,
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { environment } from '../../environments/environment';
import { firebaseConfig } from './firebase.config';

export const FIREBASE_APP = new InjectionToken<FirebaseApp>('FIREBASE_APP');
export const AUTH = new InjectionToken<Auth>('FIREBASE_AUTH');
export const FIRESTORE = new InjectionToken<Firestore>('FIRESTORE');

/** ¿Hay una sesión guardada en este navegador? (`setPersistence(browserLocalPersistence)` la deja en localStorage). */
function hasStoredSession(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith('firebase:authUser:')) return true;
    }
  } catch {
    // Sin acceso a localStorage: como si no hubiera sesión (se precarga, igual que antes).
  }
  return false;
}

/** Inicializa Firebase una sola vez y expone Auth y Firestore por DI. */
export function provideFirebase(): EnvironmentProviders {
  const emulated = environment.useEmulators;
  // En el emulador usamos un proyecto "demo-" para que nada toque la nube.
  const app = initializeApp(emulated ? { ...firebaseConfig, projectId: 'demo-crm-lead' } : firebaseConfig);
  // Como getAuth, salvo por la ventana de Google (popupRedirectResolver): con ella, en teléfonos y
  // Safari, el SDK baja un iframe de apis.google.com en cada arranque y espera a que cargue antes de
  // decir quién entró. Solo hace falta para «Entrar con Google», así que se precarga únicamente si
  // no hay sesión guardada (se verá el login); con sesión, la app arranca sin esperarlo y
  // `signInWithPopup` lo pide al abrir la ventana.
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence],
    ...(hasStoredSession() ? {} : { popupRedirectResolver: browserPopupRedirectResolver }),
  });
  auth.languageCode = 'es';
  void setPersistence(auth, browserLocalPersistence);
  const db = initializeFirestore(
    app,
    emulated
      ? {}
      : {
          // Caché offline: la app sigue funcionando sin conexión y sincroniza al volver.
          localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
        },
  );
  if (emulated) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    // Solo en el emulador: login sin popup para pruebas automatizadas.
    (window as unknown as Record<string, unknown>)['__emulatorSignIn'] = (email: string, name: string) =>
      signInWithCredential(
        auth,
        GoogleAuthProvider.credential(JSON.stringify({ sub: email, email, name, email_verified: true })),
      );
  }

  return makeEnvironmentProviders([
    { provide: FIREBASE_APP, useValue: app },
    { provide: AUTH, useValue: auth },
    { provide: FIRESTORE, useValue: db },
  ]);
}
