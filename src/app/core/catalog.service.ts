import { dealLines, staleLines } from './deal-lines';
import { Service, computed, effect, inject, signal } from '@angular/core';
import {
  DocumentData,
  addDoc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { AuthService } from './auth.service';
import { DeletionsService } from './deletions.service';
import { FIRESTORE } from './firebase';
import { TenantService } from './tenant.service';
import { DEFAULT_TIER_RATES, Lead, PricingMode, SaleTier, ServiceItem, ServiceItemDraft, TierRates, isClosed } from './models';
import { teamQuery } from './team-query';

function mapService(id: string, d: DocumentData): ServiceItem {
  return {
    id,
    kind: d['kind'] === 'product' || d['kind'] === 'material' ? d['kind'] : 'service',
    name: d['name'] ?? '',
    description: d['description'] ?? '',
    price: Number(d['price'] ?? 0),
    unit: d['unit'] ?? '',
    active: d['active'] !== false,
    taxable: d['taxable'] !== false,
  };
}

/**
 * Catálogo (servicios, productos y materiales) y porcentajes de cada categoría de venta.
 * Todo el equipo lo lee; solo un admin lo cambia (lo garantizan las reglas).
 */
@Service()
export class CatalogService {
  private readonly db = inject(FIRESTORE);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly deletions = inject(DeletionsService);
  private readonly live = teamQuery(() => query(this.tenant.col('services'), orderBy('name')), mapService);

  readonly services = this.live.data;
  readonly loading = this.live.loading;
  readonly error = this.live.error;
  readonly active = computed(() => this.services().filter((s) => s.active));
  readonly byId = computed(() => new Map(this.services().map((s) => [s.id, s])));

  private readonly _rates = signal<TierRates>(DEFAULT_TIER_RATES);
  /** Porcentaje por categoría; los valores por defecto mientras no exista `meta/pricing`. */
  readonly rates = this._rates.asReadonly();

  private readonly _mode = signal<PricingMode>('tiers');
  /** Cómo vende la empresa: con categorías (por defecto) o al precio final del catálogo. */
  readonly mode = this._mode.asReadonly();
  readonly finalPrices = computed(() => this._mode() === 'final');
  /** Categoría con la que empieza una venta nueva. */
  readonly defaultTier = computed<SaleTier>(() => (this.finalPrices() ? 'none' : 'bronze'));

  constructor() {
    effect((onCleanup) => {
      if (this.auth.status() !== 'member') return;
      const stop = onSnapshot(
        this.tenant.doc('meta', 'pricing'),
        (snap) => {
          const d = snap.data() ?? {};
          this._rates.set({
            bronze: num(d['bronze'], DEFAULT_TIER_RATES.bronze),
            silver: num(d['silver'], DEFAULT_TIER_RATES.silver),
            gold: num(d['gold'], DEFAULT_TIER_RATES.gold),
          });
          this._mode.set(d['mode'] === 'final' ? 'final' : 'tiers');
        },
        (err) => console.error(err),
      );
      onCleanup(stop);
    });
  }

  /** El precio oficial cambió desde que se cotizó este lead abierto y aún no se decidió qué hacer. */
  hasPriceChange(lead: Lead): boolean {
    if (!lead.serviceId || isClosed(lead.stage)) return false;
    return staleLines(dealLines(lead), this.byId()).length > 0;
  }

  /** Porcentaje vigente de una categoría; a precio final no se suma nada. */
  rate(tier: SaleTier): number {
    return tier === 'none' ? 0 : this.rates()[tier];
  }

  async create(draft: ServiceItemDraft): Promise<string> {
    const ref = await addDoc(this.tenant.col('services'), {
      ...clean(draft),
      createdBy: this.auth.uid(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  }

  update(id: string, patch: Partial<ServiceItemDraft>): Promise<void> {
    return updateDoc(this.tenant.doc('services', id), { ...clean(patch), updatedAt: serverTimestamp() });
  }

  /**
   * Solo admin: borra el servicio del catálogo. Los negocios guardan su nombre y precio, así que
   * lo vendido no cambia; quien llama comprueba antes que ningún negocio abierto lo use.
   */
  remove(service: ServiceItem): Promise<void> {
    const batch = writeBatch(this.db);
    batch.delete(this.tenant.doc('services', service.id));
    this.deletions.record(batch, { kind: 'service', refId: service.id, label: service.name, snapshot: service });
    return batch.commit();
  }

  /** Solo admin: guarda el modo de precios y los porcentajes (los porcentajes se conservan a precio final). */
  saveRates(rates: TierRates, mode: PricingMode = this._mode()): Promise<void> {
    return setDoc(this.tenant.doc('meta', 'pricing'), { ...rates, mode, updatedAt: serverTimestamp() });
  }
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clean<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) out[k] = typeof v === 'string' ? v.trim() : v;
  return out as T;
}
