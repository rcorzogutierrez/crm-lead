import { NavigationError } from '@angular/router';

/**
 * Tras publicar una versión nueva, una pestaña abierta de antes pide pantallas (chunks) que ya
 * no existen en el hosting y la navegación falla sin decir nada: el botón "no hace nada".
 * Detectarlo y recargar en la URL de destino trae la versión nueva.
 */
export function isStaleChunkError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /dynamically imported module|importing a module script failed|ChunkLoadError|Loading chunk .* failed|error loading dynamically imported/i.test(
    text,
  );
}

const RELOAD_KEY = 'crm-lead.staleReload';

/** Recarga una vez por URL y minuto: si la versión nueva tampoco carga, no entra en bucle. */
export function reloadOnStaleChunk(e: NavigationError, storage: Storage = sessionStorage, now = Date.now()): void {
  if (!isStaleChunkError(e.error)) return;
  try {
    const last = JSON.parse(storage.getItem(RELOAD_KEY) ?? 'null') as { url: string; at: number } | null;
    if (last && last.url === e.url && now - last.at < 60_000) return;
    storage.setItem(RELOAD_KEY, JSON.stringify({ url: e.url, at: now }));
  } catch {
    // sessionStorage no disponible: recargar igual (una sola vez por carga de página)
  }
  location.assign(e.url);
}
