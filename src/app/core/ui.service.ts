import { Service, signal } from '@angular/core';

export type DealsView = '/leads' | '/pipeline';

const DEALS_VIEW_KEY = 'crm-lead.dealsView';
/** Si la agenda de Hoy enseña también lo hecho ("1") o solo lo pendiente (sin valor). */
const AGENDA_DONE_KEY = 'crm-lead.agendaDone';

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Sin almacenamiento (navegación privada): solo dura esta sesión.
  }
}

function storedDealsView(): DealsView {
  return stored(DEALS_VIEW_KEY) === '/pipeline' ? '/pipeline' : '/leads';
}

/** Estado de interfaz compartido entre el shell y las vistas. */
@Service()
export class UiService {
  /** Panel de captura rápida de un negocio. */
  readonly captureOpen = signal(false);
  /** Contacto al que se le abre un negocio nuevo desde su ficha (null = captura normal). */
  readonly captureContactId = signal<string | null>(null);
  /** Última vista de Negocios (lista o tablero): el menú vuelve a la que se usó. */
  readonly dealsView = signal<DealsView>(storedDealsView());
  /**
   * La agenda (Día y Mes) enseña también lo hecho, o solo lo pendiente (por defecto, como las colas
   * de tareas de los CRM). Se recuerda en este navegador.
   */
  readonly agendaShowsDone = signal(stored(AGENDA_DONE_KEY) === '1');

  openCapture(contactId: string | null = null): void {
    this.captureContactId.set(contactId);
    this.captureOpen.set(true);
  }

  rememberDealsView(view: DealsView): void {
    this.dealsView.set(view);
    store(DEALS_VIEW_KEY, view);
  }

  setAgendaShowsDone(show: boolean): void {
    this.agendaShowsDone.set(show);
    store(AGENDA_DONE_KEY, show ? '1' : null);
  }
}
