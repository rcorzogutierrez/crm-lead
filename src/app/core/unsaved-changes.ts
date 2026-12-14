import { DestroyRef, Service, computed, inject, signal } from '@angular/core';

/**
 * Los formularios en pantalla avisan aquí si tienen algo escrito sin guardar, para que el
 * aviso de versión nueva diga que recargar lo perdería (y no lo diga cuando no hay nada).
 */
@Service()
export class UnsavedChanges {
  private readonly sources = signal<readonly (() => boolean)[]>([]);

  /** Algún formulario en pantalla tiene cambios sin guardar. */
  readonly any = computed(() => this.sources().some((dirty) => dirty()));

  /**
   * Se llama en el constructor (o en un inicializador) del componente: lo sigue hasta que el
   * componente se destruye. `dirty` debe leer signals para que `any` se recalcule solo.
   */
  watch(dirty: () => boolean): void {
    this.sources.update((list) => [...list, dirty]);
    inject(DestroyRef).onDestroy(() => this.sources.update((list) => list.filter((d) => d !== dirty)));
  }
}
