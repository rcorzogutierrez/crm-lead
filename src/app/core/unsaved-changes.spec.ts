import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { UnsavedChanges } from './unsaved-changes';

const typed = signal('');

@Component({ selector: 'app-draft', template: '' })
class Draft {
  constructor() {
    inject(UnsavedChanges).watch(() => !!typed().trim());
  }
}

describe('cambios sin guardar', () => {
  beforeEach(() => typed.set(''));

  it('sigue lo que se escribe y se olvida del formulario al cerrarlo', () => {
    const unsaved = TestBed.inject(UnsavedChanges);
    expect(unsaved.any()).toBe(false);

    const fixture = TestBed.createComponent(Draft);
    expect(unsaved.any()).toBe(false);
    typed.set('Llamar el lunes');
    expect(unsaved.any()).toBe(true);
    typed.set('   ');
    expect(unsaved.any()).toBe(false);

    typed.set('otra vez');
    fixture.destroy();
    expect(unsaved.any()).toBe(false);
  });
});
