import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { inMinutes, presetDate } from '../core/dates';
import { WhenPicker } from './when-picker';

@Component({
  imports: [WhenPicker],
  template: `<app-when-picker [(value)]="when" />`,
})
class Host {
  readonly when = signal(presetDate('in3', new Date()));
}

describe('selector de fecha de la próxima acción', () => {
  const checked = (el: HTMLElement) =>
    [...el.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.textContent?.trim());

  it('marca el atajo que corresponde a la fecha recibida', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    expect(checked(fixture.nativeElement)).toEqual(['En 3 días']);
  });

  it('sigue a la fecha cuando el padre la cambia (al reabrir la captura)', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    fixture.componentInstance.when.set(presetDate('tomorrow', new Date()));
    await fixture.whenStable();
    expect(checked(fixture.nativeElement)).toEqual(['Mañana']);
  });

  it('una fecha que no es de ningún atajo queda en "Otra fecha"', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const d = presetDate('tomorrow', new Date());
    d.setHours(15, 30);
    fixture.componentInstance.when.set(d);
    await fixture.whenStable();
    expect(checked(fixture.nativeElement)).toEqual(['Otra fecha']);
    expect(fixture.nativeElement.querySelector('input[type="datetime-local"]')).not.toBeNull();
  });

  it('«En 2 horas» guarda ahora + 2 h y dice el día y la hora debajo', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    [...el.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.trim() === 'En 2 horas')!.click();
    await fixture.whenStable();
    const at = fixture.componentInstance.when();
    expect(Math.abs(at.getTime() - inMinutes(120, new Date()).getTime())).toBeLessThanOrEqual(5 * 60_000);
    expect(checked(el)).toEqual(['En 2 horas']);
    expect(el.querySelector('p')?.textContent).toContain(' a las ');
  });
});
