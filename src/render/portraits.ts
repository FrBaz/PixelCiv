/**
 * Les portraits des individus (tâche 2b.9, ADR 0024, § 3 ; REN-07, NF-01) : sur le fil principal,
 * le moteur de Portrait64 (son atlas et son compositeur, src/render/portraitEngine.ts), chargé par
 * un import() dynamique, et le cache des derniers portraits.
 *
 * - Chargement : au repos, une fois le monde affiché (preloadWhenIdle, requis 5 de la critique),
 *   ou à la première fiche qui le demande. Puis la chauffe (relecture 2b.9, problème 5) : les
 *   portraits du moteur (engine.warmUp), un par tâche de repos, composés et jetés, pour que le
 *   premier portrait d'une fiche ne paie pas le code froid. Hors ligne (navigator.onLine faux), rien ne se demande :
 *   le préchargement attend le retour du réseau, et la fiche suivante redemande. Un échec, lui, est
 *   acquis pour la session (relecture 2b.9, problème 1) : le navigateur garde l'échec d'un module
 *   dans sa table des modules, et redemander le même URL haché échoue aussitôt, sans requête ; un
 *   bloc disparu après un déploiement ne reviendrait pas davantage. La fiche montre le fond, et le
 *   panneau de débogage dit l'échec et qu'il faut recharger la page.
 * - Cache : la clé est la configuration canonique (portraitKey, du compositeur, qui sait seul si
 *   la graine compte) et les couleurs des palettes, jamais l'individu ; deux individus pareils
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

/**
 * L'état du moteur : pas encore demandé, en attente du réseau, en chargement, prêt, ou en échec
 * pour toute la session.
 */
export type PortraitStatus = 'idle' | 'offline' | 'loading' | 'ready' | 'failed';

/** Le portrait d'un individu : ses pixels, l'état du moteur s'il ne les a pas, ou inconnu des données. */
export type PortraitResult =
  | { readonly status: 'ready'; readonly pixels: Uint8ClampedArray<ArrayBuffer> }
  | { readonly status: Exclude<PortraitStatus, 'ready'> }
  | { readonly status: 'unknown' };

/** Ce que montre le panneau de débogage. */
export interface PortraitStats {
  readonly status: PortraitStatus;
  readonly cached: number;
  readonly bytes: number;
  /** Portraits composés, et trouvés dans le cache, depuis le début. */
  readonly composed: number;
  readonly hits: number;
  /** Durée du chargement (import, puis dépliage de l'atlas), et du dernier portrait composé. */
  readonly loadMs: number | undefined;
  readonly lastMs: number | undefined;
  /** Portraits de la chauffe composés, et leur durée totale. */
  readonly warmed: number;
  readonly warmMs: number;
}

/** Ce que rend l'import() du moteur. */
export interface PortraitEngineModule {
  createPortraitEngine(): PortraitEngine;
}

/**
 * La clé d'un portrait : sa configuration canonique, puis ses palettes, tirées de leurs couleurs
 * mêmes et non d'une liste d'identifiants tenue à la main (relecture 2b.9, problème 2) : une
 * palette oubliée ferait partager en silence le même portrait à deux teints, deux tissus.
 */
function keyOf(engine: PortraitEngine, look: PortraitLook): string {
  return `${engine.key(look.config)}|${JSON.stringify(look.palettes)}`;
}

/** Le moteur des portraits, chargé à la demande, et son cache. */
export class PortraitStore {
  private engine: PortraitEngine | undefined;
  private pending: Promise<void> | undefined;
  /** L'échec du chargement, acquis pour la session. */
  private failure: unknown;
  private failed = false;
  private readonly cache = new Map<string, Uint8ClampedArray<ArrayBuffer>>();
  private composed = 0;
  private hits = 0;
  private loadMs: number | undefined;
  private lastMs: number | undefined;
  private warmed = 0;
  private warmMs = 0;

  private readonly load: () => Promise<PortraitEngineModule>;
  readonly capacity: number;
  private readonly now: () => number;
  private readonly online: () => boolean;
  private readonly idle: (task: () => void) => void;

  constructor(
    load: () => Promise<PortraitEngineModule> = () => import('./portraitEngine'),
    capacity = PORTRAIT_CACHE_SIZE,
    now: () => number = () => performance.now(),
    online: () => boolean = isOnline,
    idle: (task: () => void) => void = whenIdle,
  ) {
    this.load = load;
    this.capacity = capacity;
    this.now = now;
    this.online = online;
    this.idle = idle;
  }

  get status(): PortraitStatus {
    if (this.engine !== undefined) return 'ready';
    if (this.pending !== undefined) return 'loading';
    if (this.failed) return 'failed';
    return this.online() ? 'idle' : 'offline';
  }

  /**
   * Charge le moteur, s'il n'est ni chargé ni en chargement. La promesse échoue avec le
   * chargement, et tout appel suivant avec le même échec, sans rien redemander : le navigateur
   * rendrait le même. Hors ligne, elle échoue sans rien demander ni compter : une demande
   * ultérieure, le réseau revenu, chargera le moteur.
   */
  request(): Promise<void> {
    if (this.engine !== undefined) return Promise.resolve();
    if (this.failed) return Promise.reject(toError(this.failure));
    if (this.pending !== undefined) return this.pending;
    if (!this.online()) return Promise.reject(new Error('hors ligne'));
    const start = this.now();
    const pending = Promise.resolve()
      .then(() => this.load())
      .then((module) => {
        const engine = module.createPortraitEngine();
        this.engine = engine;
        this.loadMs = this.now() - start;
        this.warm(engine, 0);
      });
    this.pending = pending;
    pending.then(
      () => {
        this.pending = undefined;
      },
      (error: unknown) => {
        this.failure = error;
        this.failed = true;
        this.pending = undefined;
      },
    );
    return pending;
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
      cached: this.cache.size,
      bytes: this.cache.size * PORTRAIT_BYTES,
      composed: this.composed,
      hits: this.hits,
      loadMs: this.loadMs,
      lastMs: this.lastMs,
      warmed: this.warmed,
      warmMs: this.warmMs,
    };
  }

  /**
   * La chauffe, à partir du portrait `index` du moteur : chacun dans sa tâche de repos, composé
   * puis jeté, sans toucher au cache ni aux comptes des fiches. Une fiche ouverte entre deux
   * tâches compose son portrait aussitôt.
   */
  private warm(engine: PortraitEngine, index: number): void {
    const item = engine.warmUp.at(index);
    if (item === undefined) return;
    this.idle(() => {
      const start = this.now();
      try {
        engine.compose(item.config, item.palettes);
      } catch {
        // Une chauffe qui échoue ne chauffe pas : rien d'autre à faire.
      }
      this.warmMs += this.now() - start;
      this.warmed++;
      this.warm(engine, index + 1);
    });
  }
}

/** Les portraits du jeu, que la fiche et le panneau de débogage partagent. */
export const portraits = new PortraitStore();

/**
 * Le réseau, tel que le navigateur le voit : faux seulement s'il se sait hors ligne (Node, sans
 * navigator.onLine, est en ligne).
 */
function isOnline(): boolean {
  return typeof navigator === 'undefined' || (navigator.onLine as boolean | undefined) !== false;
}

/**
 * Une tâche au repos : requestIdleCallback, cinq secondes au plus, ou une seconde sans lui. Une
 * chauffe tient dans une tâche, qui peut déborder la période de repos : elle ne se coupe pas.
 */
function whenIdle(task: () => void): void {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(task, { timeout: 5000 });
  else setTimeout(task, 1000);
}

function toError(failure: unknown): Error {
  return failure instanceof Error ? failure : new Error(String(failure));
}

/**
 * Charge le moteur au repos, une fois le monde affiché (requis 5 de la critique) : la première
 * fiche ne paie plus que sa composition. Hors ligne, le préchargement attend le retour du réseau
 * (l'événement online) : un échec serait acquis pour la session.
 */
export function preloadWhenIdle(store: PortraitStore = portraits): void {
  const run = () => {
    if (store.status === 'offline' && typeof addEventListener === 'function') {
      addEventListener('online', schedule, { once: true });
      return;
    }
    store.request().catch(() => undefined);
  };
  function schedule() {
    whenIdle(run);
  }
  schedule();
}
