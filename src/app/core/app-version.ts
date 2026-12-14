import { DOCUMENT, Service, inject, signal } from '@angular/core';

/**
 * Avisa de que se publicó una versión nueva mientras la app estaba abierta.
 *
 * Cada build de producción nombra su script principal y sus estilos con el hash de su contenido
 * (`main-ABC123.js`, `outputHashing: all`). La app compara los de la página cargada con los
 * del `index.html` que sirve ahora el hosting: si cambió, hay versión nueva. Sin build
 * propio ni archivo de versión que mantener. En `ng serve` (sin hash) no hace nada.
 */

/**
 * Huella de una versión: los hashes del script principal y de los estilos de un `index.html`
 * (un cambio solo de CSS también es versión nueva), o `null` sin script con hash (desarrollo).
 */
export function versionFingerprint(html: string): string | null {
  const main = /\bmain-([A-Za-z0-9]+)\.js\b/.exec(html)?.[1];
  if (!main) return null;
  const styles = /\bstyles-([A-Za-z0-9]+)\.css\b/.exec(html)?.[1];
  return styles ? `${main}.${styles}` : main;
}

/** Cada cuánto se mira con la pestaña a la vista, y el mínimo entre dos miradas seguidas. */
export const CHECK_EVERY = 5 * 60_000;
export const MIN_GAP = 60_000;
/** "Ahora no" lo calla este tiempo; después vuelve a salir si sigue habiendo versión nueva. */
export const SNOOZE = 30 * 60_000;

@Service()
export class AppVersionService {
  private readonly doc = inject(DOCUMENT);
  private readonly current = versionFingerprint(this.doc.documentElement.outerHTML);
  private readonly _available = signal(false);
  private lastCheck = 0;
  private snoozedUntil = 0;
  private timer?: ReturnType<typeof setInterval>;

  /** Hay una versión nueva publicada y el aviso no está pospuesto. */
  readonly available = this._available.asReadonly();

  /** Empieza a mirar (lo llama el componente raíz una vez). */
  start(): void {
    if (!this.current || this.timer) return;
    const win = this.doc.defaultView;
    if (!win) return;
    this.timer = setInterval(() => {
      if (this.doc.visibilityState === 'visible') void this.check();
    }, CHECK_EVERY);
    // Al volver a la pestaña o recuperar la red, mirar enseguida (sin repetir en menos de un minuto).
    this.doc.addEventListener('visibilitychange', () => {
      if (this.doc.visibilityState === 'visible') void this.check();
    });
    win.addEventListener('online', () => void this.check());
  }

  /** Pregunta al hosting por su `index.html` actual, saltándose la caché. */
  async check(now = Date.now()): Promise<void> {
    if (!this.current || now - this.lastCheck < MIN_GAP) return;
    this.lastCheck = now;
    try {
      const res = await fetch('/index.html', { cache: 'no-store', headers: { 'cache-control': 'no-cache' } });
      if (!res.ok) return;
      const latest = versionFingerprint(await res.text());
      if (latest && latest !== this.current && now >= this.snoozedUntil) this._available.set(true);
    } catch {
      // Sin red o el hosting no responde: se vuelve a intentar en la próxima mirada.
    }
  }

  /** "Actualizar": recarga la página, que ya trae la versión nueva. */
  reload(): void {
    this.doc.defaultView?.location.reload();
  }

  /** "Ahora no": oculta el aviso un rato. */
  later(now = Date.now()): void {
    this.snoozedUntil = now + SNOOZE;
    this._available.set(false);
  }
}
