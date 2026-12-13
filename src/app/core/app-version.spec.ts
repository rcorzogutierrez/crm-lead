import { TestBed } from '@angular/core/testing';
import { DOCUMENT } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppVersionService, MIN_GAP, SNOOZE, versionFingerprint } from './app-version';

const page = (hash: string) => `<!doctype html><html><head></head><body><app-root></app-root><script src="main-${hash}.js" type="module"></script></body></html>`;

describe('versionFingerprint', () => {
  it('saca el hash del script principal', () => {
    expect(versionFingerprint(page('ABC123XY'))).toBe('ABC123XY');
  });

  it('suma el hash de los estilos: un cambio solo de CSS también cuenta', () => {
    const html = '<link rel="stylesheet" href="styles-S1.css"><script src="main-M1.js" type="module"></script>';
    expect(versionFingerprint(html)).toBe('M1.S1');
    expect(versionFingerprint(html.replace('S1', 'S2'))).not.toBe(versionFingerprint(html));
  });

  it('no encuentra nada en desarrollo (main.js sin hash) ni en otros scripts', () => {
    expect(versionFingerprint('<script src="main.js" type="module"></script>')).toBeNull();
    expect(versionFingerprint('<script src="chunk-ZZZ.js"></script>')).toBeNull();
  });
});

describe('AppVersionService', () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup(loaded: string, served: string) {
    const doc = document.implementation.createHTMLDocument('x');
    doc.documentElement.innerHTML = page(loaded);
    TestBed.configureTestingModule({ providers: [{ provide: DOCUMENT, useValue: doc }] });
    const fetchMock = vi.fn(async () => new Response(page(served)));
    vi.stubGlobal('fetch', fetchMock);
    return { service: TestBed.inject(AppVersionService), fetchMock };
  }

  it('avisa cuando el hosting sirve otro script principal', async () => {
    const { service } = setup('OLD1', 'NEW2');
    await service.check(1_000_000);
    expect(service.available()).toBe(true);
  });

  it('no avisa si es la misma versión', async () => {
    const { service } = setup('SAME', 'SAME');
    await service.check(1_000_000);
    expect(service.available()).toBe(false);
  });

  it('no pregunta dos veces en menos de un minuto', async () => {
    const { service, fetchMock } = setup('SAME', 'SAME');
    await service.check(1_000_000);
    await service.check(1_000_000 + MIN_GAP - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('"Ahora no" lo calla un rato y vuelve después', async () => {
    const { service } = setup('OLD1', 'NEW2');
    const t0 = 1_000_000;
    await service.check(t0);
    service.later(t0);
    expect(service.available()).toBe(false);
    await service.check(t0 + 10 * 60_000);
    expect(service.available()).toBe(false);
    await service.check(t0 + SNOOZE);
    expect(service.available()).toBe(true);
  });
});
