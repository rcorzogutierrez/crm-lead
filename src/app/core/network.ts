import { DOCUMENT, Service, inject, signal } from '@angular/core';

/**
 * ¿Hay red? La app guarda una copia de los datos en el navegador (caché de Firestore): sin
 * conexión las listas siguen mostrando lo último que llegó, y en un equipo que nunca la abrió
 * pueden salir vacías. Este aviso dice que lo que se ve puede no estar al día y que lo que se
 * guarde se enviará al volver la red. Solo sabe lo que dice el navegador (`navigator.onLine`).
 */
@Service()
export class NetworkService {
  private readonly win = inject(DOCUMENT).defaultView;
  private readonly _online = signal(this.win?.navigator.onLine ?? true);

  /** El navegador dice que hay conexión. */
  readonly online = this._online.asReadonly();

  constructor() {
    this.win?.addEventListener('online', () => this._online.set(true));
    this.win?.addEventListener('offline', () => this._online.set(false));
  }
}
