import { EnvironmentProviders, provideAppInitializer, signal } from '@angular/core';
import { es, I18nKey } from './es';

export type Lang = 'es' | 'en';
export type { I18nKey };

const STORAGE_KEY = 'crm-lead.lang';
/**
 * Diccionarios cargados. El español va en el bundle inicial; el inglés (~90 KB) se descarga solo
 * cuando alguien lo elige o lo tenía guardado (`loadLang`, que `provideI18n` espera al arrancar).
 */
const DICTS: Partial<Record<Lang, Record<I18nKey, string>>> = { es };
const LOADERS: Record<Lang, () => Promise<Record<I18nKey, string>>> = {
  es: () => Promise.resolve(es),
  en: () => import('./en').then((m) => m.en),
};

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'es' || saved === 'en') return saved;
  } catch {
    // Sin acceso a localStorage: idioma base.
  }
  // El producto es en español; el inglés se elige con el selector y se recuerda.
  return 'es';
}

const _lang = signal<Lang>(initialLang());

/** Idioma actual de la interfaz. Es una signal: plantillas y computed se actualizan solas al cambiarlo. */
export const lang = _lang.asReadonly();

/** Descarga el diccionario de un idioma si aún no está (una sola vez). */
export async function loadLang(value: Lang): Promise<void> {
  DICTS[value] ??= await LOADERS[value]();
}

/**
 * Cambia el idioma. El español es inmediato; el inglés espera a su diccionario la primera vez,
 * así la pantalla nunca queda a medias entre los dos.
 */
export function setLang(value: Lang): Promise<void> {
  if (DICTS[value]) {
    applyLang(value);
    return Promise.resolve();
  }
  return loadLang(value).then(() => applyLang(value));
}

function applyLang(value: Lang): void {
  _lang.set(value);
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Preferencia solo para esta sesión.
  }
  if (typeof document !== 'undefined') document.documentElement.lang = value;
}

/**
 * Traduce una clave. Los `{nombre}` del texto se sustituyen con `params`.
 * Lee la signal de idioma, así que en una plantilla se re-evalúa al cambiar de idioma.
 */
export function t(key: I18nKey, params?: Record<string, string | number>): string {
  let text = DICTS[_lang()]?.[key] ?? es[key] ?? key;
  if (params) for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
  return text;
}

/** Locale para Intl (fechas y números). */
export function intlLocale(): string {
  return _lang() === 'en' ? 'en-US' : 'es';
}

if (typeof document !== 'undefined') document.documentElement.lang = _lang();

/**
 * Al arrancar, espera al diccionario del idioma guardado (solo descarga algo si es inglés).
 * Si no se puede descargar (sin red y sin caché), sigue en español.
 */
export function provideI18n(): EnvironmentProviders {
  return provideAppInitializer(() => loadLang(_lang()).catch(() => applyLang('es')));
}
