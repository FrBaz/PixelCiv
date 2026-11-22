/**
 * Les portraits des individus (tâche 2b.9, ADR 0024, § 3 ; REN-07, NF-01) : sur le fil principal,
 * le moteur de Portrait64 (son atlas et son compositeur, src/render/portraitEngine.ts), chargé par
 * un import() dynamique, et le cache des derniers portraits.
 *
 * - Chargement : au repos, une fois le monde affiché (preloadWhenIdle, requis 5 de la critique),
 *   ou à la première fiche qui le demande. Un échec, comme un bloc haché disparu après un
 *   déploiement, n'est pas définitif : la fiche montre le fond, la demande suivante réessaie, et
 *   le panneau de débogage compte les échecs (facultatif 2).
 * - Cache : la clé est la configuration canonique (portraitKey, du compositeur, qui sait seul si
 *   la graine compte) et les identifiants des palettes, jamais l'individu ; deux individus pareils
 *   partagent un portrait. PORTRAIT_CACHE_SIZE portraits au plus, le moins récemment vu sort ;
 *   16 Kio chacun. La même clé rend le même objet : la fiche ne redessine pas son canevas à chaque
 *   rafraîchissement.
 * - Les tables de couleurs ne se gardent pas : le compositeur les recalcule pour chaque portrait,
 *   ce que ses temps comprennent (ADR 0023, § 2).
 *
 * Ce code lit l'heure pour ses mesures : c'est du rendu, hors de l'état (ADR 0004).
 */
import type { PersonView } from '../core/protocol';
import type { PortraitEngine } from './portraitEngine';
import { portraitLook, type PortraitContent, type PortraitLook } from './portraitLooks';

/** Portraits gardés au plus. */
export const PORTRAIT_CACHE_SIZE = 64;
/** Octets d'un portrait : 64 × 64 pixels RGBA. */
export const PORTRAIT_BYTES = 64 * 64 * 4;

/** L'état du moteur : pas encore demandé, en chargement, prêt, ou en échec jusqu'à la demande suivante. */
export type PortraitStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** Le portrait d'un individu : ses pixels, l'état du moteur s'il ne les a pas, ou inconnu des données. */
export type PortraitResult =
  | { readonly status: 'ready'; readonly pixels: Uint8ClampedArray<ArrayBuffer> }
  | { readonly status: Exclude<PortraitStatus, 'ready'> }
  | { readonly status: 'unknown' };

/** Ce que montre le panneau de débogage. */
export interface PortraitStats {
  readonly status: PortraitStatus;
  readonly failures: number;
  readonly cached: number;
  readonly bytes: number;
  /** Portraits composés, et trouvés dans le cache, depuis le début. */
  readonly composed: number;
  readonly hits: number;
  /** Durée du chargement (import, puis dépliage de l'atlas), et du dernier portrait composé. */
  readonly loadMs: number | undefined;
  readonly lastMs: number | undefined;
}

/** Ce que rend l'import() du moteur. */
export interface PortraitEngineModule {
  createPortraitEngine(): PortraitEngine;
}

/** La clé d'un portrait : sa configuration canonique, puis ses palettes. */
function keyOf(engine: PortraitEngine, look: PortraitLook): string {
  const { skin, hair, grey, fabric, eyes } = look.tones;
  return [engine.key(look.config), skin, hair, grey, fabric, eyes].join('|');
}

/** Le moteur des portraits, chargé à la demande, et son cache. */
export class PortraitStore {
  private engine: PortraitEngine | undefined;
  private pending: Promise<void> | undefined;
  private readonly cache = new Map<string, Uint8ClampedArray<ArrayBuffer>>();
  private failures = 0;
  private composed = 0;
  private hits = 0;
  private loadMs: number | undefined;
  private lastMs: number | undefined;

  private readonly load: () => Promise<PortraitEngineModule>;
  readonly capacity: number;
  private readonly now: () => number;

  constructor(
    load: () => Promise<PortraitEngineModule> = () => import('./portraitEngine'),
    capacity = PORTRAIT_CACHE_SIZE,
    now: () => number = () => performance.now(),
  ) {
    this.load = load;
    this.capacity = capacity;
    this.now = now;
  }

  get status(): PortraitStatus {
    if (this.engine !== undefined) return 'ready';
    if (this.pending !== undefined) return 'loading';
    return this.failures > 0 ? 'failed' : 'idle';
  }

  /**
   * Charge le moteur, s'il n'est ni chargé ni en chargement. La promesse échoue avec le
   * chargement ; un échec se compte, et la demande suivante réessaie.
   */
  request(): Promise<void> {
    if (this.engine !== undefined) return Promise.resolve();
    if (this.pending === undefined) {
      const start = this.now();
      const pending = Promise.resolve()
        .then(() => this.load())
        .then((module) => {
          this.engine = module.createPortraitEngine();
          this.loadMs = this.now() - start;
        });
      this.pending = pending;
      pending.then(
        () => {
          this.pending = undefined;
        },
        () => {
          this.failures++;
          this.pending = undefined;
        },
      );
    }
    return this.pending;
  }

  /**
   * Le portrait d'un individu tel que sa fiche le décrit : du cache, ou composé et gardé. Sans
   * moteur, l'état du moteur, sans rien demander : la fiche demande le chargement elle-même.
   */
  portraitOf(person: PersonView, content: PortraitContent): PortraitResult {
    const look = portraitLook(person, content);
    if (look === undefined) return { status: 'unknown' };
    const engine = this.engine;
    if (engine === undefined) {
      const status = this.status;
      return { status: status === 'ready' ? 'loading' : status };
    }
    const key = keyOf(engine, look);
    const known = this.cache.get(key);
    if (known !== undefined) {
      // Le plus récemment vu passe en dernier : le premier de la table sort le premier.
      this.cache.delete(key);
      this.cache.set(key, known);
      this.hits++;
      return { status: 'ready', pixels: known };
    }
    const start = this.now();
    let pixels: Uint8ClampedArray<ArrayBuffer>;
    try {
      pixels = engine.compose(look.config, look.palettes);
    } catch {
      // Une option que Portrait64 n'a pas : des données d'une autre version.
      return { status: 'unknown' };
    }
    this.lastMs = this.now() - start;
    this.composed++;
    this.cache.set(key, pixels);
    if (this.cache.size > this.capacity) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return { status: 'ready', pixels };
  }

  stats(): PortraitStats {
    return {
      status: this.status,
      failures: this.failures,
      cached: this.cache.size,
      bytes: this.cache.size * PORTRAIT_BYTES,
      composed: this.composed,
      hits: this.hits,
      loadMs: this.loadMs,
      lastMs: this.lastMs,
    };
  }
}

/** Les portraits du jeu, que la fiche et le panneau de débogage partagent. */
export const portraits = new PortraitStore();

/**
 * Charge le moteur au repos, une fois le monde affiché (requis 5 de la critique) : la première
 * fiche ne paie plus que sa composition. Un échec se réessaiera à la première fiche.
 */
export function preloadWhenIdle(store: PortraitStore = portraits): void {
  const run = () => {
    store.request().catch(() => undefined);
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 5000 });
  else setTimeout(run, 1000);
}
