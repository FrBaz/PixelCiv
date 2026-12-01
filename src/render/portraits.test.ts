// Les portraits des individus (tâche 2b.9, ADR 0024, § 3) : le moteur chargé à la demande, dont
// l'échec est acquis pour la session et qui attend le réseau hors ligne, chauffé au repos, le cache
// borné des derniers portraits, sa clé tirée de la configuration, et l'empreinte de tous les
// portraits d'une partie de référence.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Fingerprint } from '../core/hash';
import type { PersonView } from '../core/protocol';
import { emptyLayers, WORLD_SIZES } from '../core/world';
import { step } from '../sim/day';
import { createState } from '../sim/state';
import { testData, testParams } from '../sim/testing';
import { personView } from '../sim/views';
import { createPortraitEngine, type PortraitEngine } from './portraitEngine';
import { portraitLook, type PortraitContent, type PortraitTones } from './portraitLooks';
import {
  PORTRAIT_BYTES,
  PORTRAIT_CACHE_SIZE,
  PortraitStore,
  preloadWhenIdle,
  type PortraitEngineModule,
} from './portraits';

const content: PortraitContent = {
  species: testData.species.entries,
  genetics: testData.genetics,
  appearance: testData.appearance,
  portraits: testData.portraits,
};

/** La partie de référence de src/sim/state.test.ts : trois groupes, vingt ans dans la steppe. */
function referenceGame() {
  const world = emptyLayers(WORLD_SIZES.small);
  world.biome.fill(testData.biomes.indexOf('steppe') ?? 0);
  world.elevation.fill(120);
  const state = createState(testParams('référence'), world, testData);
  const spawn = (x: number, y: number, subspecies: string) =>
    ({ type: 'spawnGroup', x, y, species: 'human', subspecies, count: 30 }) as const;
  step(
    state,
    [spawn(10, 60, 'plains'), spawn(30, 64, 'nordic'), spawn(505, 70, 'sands')],
    testData,
  );
  for (let tick = 1; tick < 240; tick++) step(state, [], testData);
  return state;
}

/** Les fiches de tous les individus d'une partie, vivants et morts, par identifiant. */
function everyone(state: ReturnType<typeof referenceGame>): PersonView[] {
  const views: PersonView[] = [];
  for (let id = 1; id < state.people.nextId; id++) {
    const view = personView(state, testData, id);
    if (view !== undefined) views.push(view);
  }
  return views;
}

/**
 * Un moteur factice : la clé et l'image d'une configuration, le compte des compositions, et les
 * portraits de sa chauffe (`warmUp`, aucun par défaut).
 */
function fakeEngine(warmUp: PortraitEngine['warmUp'] = []) {
  let composed = 0;
  const engine: PortraitEngine = {
    atlas: undefined as never,
    key: (config) => `${config.hairstyle}:${String(config.seed)}`,
    compose: () => {
      composed++;
      return new Uint8ClampedArray(PORTRAIT_BYTES);
    },
    warmUp,
  };
  return { engine, composed: () => composed };
}

/** Une fiche quelconque d'une partie de référence, et `count` génomes de plus. */
const game = referenceGame();
const views = everyone(game);
const sample: PersonView = views.find((view) => view.alive && view.stage === 'adult') ?? views[0];
const variants = (count: number): PersonView[] =>
  Array.from({ length: count }, (_, index) => ({ ...sample, genome: [index, 7, 7, 7] }));

describe('moteur des portraits : chargé à la demande (ADR 0024, § 3)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('se charge une fois ; un échec est acquis pour la session, sans nouvelle demande', async () => {
    const { engine } = fakeEngine();
    let calls = 0;
    // Le navigateur garde l'échec d'un module : redemander le même URL échouerait aussitôt
    // (relecture 2b.9, problème 1). Le faux chargeur réussirait au deuxième appel : le store ne
    // doit pas le faire.
    const store = new PortraitStore(() => {
      calls++;
      return calls === 1
        ? Promise.reject(new Error('bloc introuvable'))
        : Promise.resolve<PortraitEngineModule>({ createPortraitEngine: () => engine });
    });
    const view = sample;
    expect(store.status).toBe('idle');
    expect(store.portraitOf(view, content)).toEqual({ status: 'idle' });
    const first = store.request();
    expect(store.request()).toBe(first);
    expect(store.status).toBe('loading');
    expect(store.portraitOf(view, content)).toEqual({ status: 'loading' });
    await expect(first).rejects.toThrow('bloc introuvable');
    await Promise.resolve();
    expect(store.status).toBe('failed');
    expect(store.portraitOf(view, content)).toEqual({ status: 'failed' });
    expect(store.stats()).toMatchObject({ status: 'failed', loadMs: undefined });
    // La fiche suivante redemande le moteur : le même échec, et rien de redemandé.
    await expect(store.request()).rejects.toThrow('bloc introuvable');
    await expect(store.request()).rejects.toThrow('bloc introuvable');
    expect(calls).toBe(1);
    expect(store.status).toBe('failed');

    const loaded = new PortraitStore(() => {
      calls++;
      return Promise.resolve<PortraitEngineModule>({ createPortraitEngine: () => engine });
    });
    await loaded.request();
    await loaded.request();
    expect(calls).toBe(2);
    expect(loaded.status).toBe('ready');
    expect(loaded.portraitOf(view, content).status).toBe('ready');
    expect(loaded.stats().loadMs).toBeGreaterThanOrEqual(0);
  });

  it('hors ligne, ne demande rien et ne compte aucun échec ; le réseau revenu, se charge', async () => {
    const { engine } = fakeEngine();
    let calls = 0;
    let online = false;
    const store = new PortraitStore(
      () => {
        calls++;
        return Promise.resolve<PortraitEngineModule>({ createPortraitEngine: () => engine });
      },
      PORTRAIT_CACHE_SIZE,
      () => 0,
      () => online,
    );
    expect(store.status).toBe('offline');
    expect(store.portraitOf(sample, content)).toEqual({ status: 'offline' });
    await expect(store.request()).rejects.toThrow('hors ligne');
    expect(calls).toBe(0);
    expect(store.status).toBe('offline');
    online = true;
    expect(store.status).toBe('idle');
    await store.request();
    expect(calls).toBe(1);
    expect(store.status).toBe('ready');
  });

  it('au repos : hors ligne, attend le retour du réseau avant de rien demander', async () => {
    let online = false;
    let calls = 0;
    const store = new PortraitStore(
      () => {
        calls++;
        return Promise.resolve<PortraitEngineModule>({
          createPortraitEngine: () => fakeEngine().engine,
        });
      },
      PORTRAIT_CACHE_SIZE,
      () => 0,
      () => online,
    );
    const idle: (() => void)[] = [];
    const listeners = new Map<string, () => void>();
    vi.stubGlobal('requestIdleCallback', (run: () => void) => idle.push(run));
    vi.stubGlobal('addEventListener', (type: string, listener: () => void) => {
      listeners.set(type, listener);
    });
    preloadWhenIdle(store);
    expect(idle).toHaveLength(1);
    idle.shift()?.();
    expect(calls).toBe(0);
    expect(store.status).toBe('offline');
    online = true;
    listeners.get('online')?.();
    expect(idle).toHaveLength(1);
    idle.shift()?.();
    expect(store.status).toBe('loading');
    await store.request();
    expect(calls).toBe(1);
    expect(store.status).toBe('ready');
  });
});

describe('chauffe du moteur au repos (relecture 2b.9, problème 5)', () => {
  it('compose chaque portrait de la chauffe, un par tâche de repos, hors du cache et des comptes', async () => {
    const look = portraitLook(sample, content);
    if (look === undefined) throw new Error('fiche sans portrait');
    const fake = fakeEngine([look, look, look]);
    const idle: (() => void)[] = [];
    let clock = 0;
    const store = new PortraitStore(
      () => Promise.resolve({ createPortraitEngine: () => fake.engine }),
      PORTRAIT_CACHE_SIZE,
      () => (clock += 5),
      () => true,
      (task) => idle.push(task),
    );
    expect(idle).toHaveLength(0);
    await store.request();
    // Rien n'est composé pendant le chargement : la chauffe attend le repos.
    expect(fake.composed()).toBe(0);
    expect(idle).toHaveLength(1);
    idle.shift()?.();
    expect(fake.composed()).toBe(1);
    expect(idle).toHaveLength(1);
    // Une fiche ouverte entre deux tâches compose son portrait aussitôt.
    expect(store.portraitOf(sample, content).status).toBe('ready');
    expect(fake.composed()).toBe(2);
    idle.shift()?.();
    idle.shift()?.();
    expect(idle).toHaveLength(0);
    expect(fake.composed()).toBe(4);
    expect(store.stats()).toMatchObject({ warmed: 3, warmMs: 15, cached: 1, composed: 1, hits: 0 });
  });

  it('le vrai moteur a sa chauffe, que le compositeur compose sans erreur', () => {
    const engine = createPortraitEngine();
    expect(engine.warmUp.length).toBeGreaterThan(0);
    for (const { config, palettes } of engine.warmUp) {
      expect(engine.compose(config, palettes)).toHaveLength(PORTRAIT_BYTES);
    }
  });
});

describe('cache des portraits (ADR 0024, § 3)', () => {
  it(`garde les ${String(PORTRAIT_CACHE_SIZE)} derniers vus : le moins récemment vu sort`, async () => {
    const fake = fakeEngine();
    const store = new PortraitStore(() =>
      Promise.resolve({ createPortraitEngine: () => fake.engine }),
    );
    await store.request();
    const people = variants(PORTRAIT_CACHE_SIZE + 1);
    const [first, second] = people;
    for (const view of people.slice(0, PORTRAIT_CACHE_SIZE)) store.portraitOf(view, content);
    expect(fake.composed()).toBe(PORTRAIT_CACHE_SIZE);
    // Le premier, revu, passe en dernier ; le 65ᵉ fait sortir le deuxième, et non lui.
    store.portraitOf(first, content);
    expect(fake.composed()).toBe(PORTRAIT_CACHE_SIZE);
    store.portraitOf(people[PORTRAIT_CACHE_SIZE], content);
    expect(store.stats()).toMatchObject({
      cached: PORTRAIT_CACHE_SIZE,
      bytes: PORTRAIT_CACHE_SIZE * PORTRAIT_BYTES,
    });
    store.portraitOf(first, content);
    expect(fake.composed()).toBe(PORTRAIT_CACHE_SIZE + 1);
    store.portraitOf(second, content);
    expect(fake.composed()).toBe(PORTRAIT_CACHE_SIZE + 2);
    expect(store.stats().cached).toBe(PORTRAIT_CACHE_SIZE);
    expect(PORTRAIT_CACHE_SIZE * PORTRAIT_BYTES).toBe(1 << 20);
  });

  it('rend le même objet à la même clé, tirée de la configuration et non de l’individu', async () => {
    const store = new PortraitStore();
    await store.request();
    const view = sample;
    const one = store.portraitOf(view, content);
    const again = store.portraitOf({ ...view }, content);
    // Un autre individu, aux mêmes entrées : même portrait, même objet.
    const twin = store.portraitOf({ ...view, id: 99_999, name: 'Autre' }, content);
    if (one.status !== 'ready' || again.status !== 'ready' || twin.status !== 'ready') {
      throw new Error('portrait absent');
    }
    expect(again.pixels).toBe(one.pixels);
    expect(twin.pixels).toBe(one.pixels);
    expect(one.pixels).toHaveLength(PORTRAIT_BYTES);
    // Un autre cran de gris, une culture dont la tenue habille d'un autre tissu : un autre
    // portrait. Une culture d'une autre tenue qui donne, rechanges compris, le même tissu porté :
    // la même configuration, le même portrait. L'individu type, aux cheveux bruns sur peau claire,
    // porte la tunique de lin et le pagne de cuir tous deux en marine (rechanges de la peau et des
    // cheveux : tâche 2b.9, défaut 4 du tour 4).
    const cultures = content.appearance.cultureOutfits.map((_, index) => index + 1);
    const worn = (culture: number) => portraitLook({ ...view, culture }, content)?.tones.fabric;
    const other = cultures.find((culture) => worn(culture) !== worn(view.culture)) ?? -1;
    const same = cultures.find(
      (culture) => culture !== view.culture && worn(culture) === worn(view.culture),
    );
    const grey = store.portraitOf({ ...view, grey: (view.grey + 1) % 4 }, content);
    const culture = store.portraitOf({ ...view, culture: other }, content);
    expect(grey.status === 'ready' && grey.pixels !== one.pixels).toBe(true);
    expect(culture.status === 'ready' && culture.pixels !== one.pixels).toBe(true);
    expect(store.stats()).toMatchObject({ composed: 3, hits: 2 });
    expect(same).toBeDefined();
    const alike = store.portraitOf({ ...view, culture: same ?? -1 }, content);
    expect(alike.status === 'ready' && alike.pixels).toBe(one.pixels);
    expect(store.stats()).toMatchObject({ composed: 3, hits: 3 });
    expect(store.portraitOf({ ...view, species: 'troll' }, content)).toEqual({ status: 'unknown' });
  });
});

describe('clé du cache : chaque palette compte (relecture 2b.9, problème 2)', () => {
  /** Des variantes de la fiche type : chaque teint, chaque allèle des cheveux et des yeux, chaque culture. */
  function variantsOf(view: PersonView): PersonView[] {
    const skinTrait = content.genetics.traits.find((trait) => trait.role === 'skin')?.id;
    const allelesOf = (role: string) =>
      content.genetics.loci.find((locus) => locus.role === role) ?? { id: '', alleles: [] };
    const withAllele = (role: string, allele: string): PersonView => {
      const locus = allelesOf(role).id;
      return {
        ...view,
        loci: view.loci.map((entry) => (entry.locus === locus ? { locus, allele } : entry)),
      };
    };
    return [
      ...Array.from({ length: 21 }, (_, step) => ({
        ...view,
        traits: view.traits.map((trait) =>
          trait.trait === skinTrait ? { ...trait, value: step / 20 } : trait,
        ),
      })),
      ...allelesOf('hair').alleles.map((allele) => withAllele('hair', allele.id)),
      ...allelesOf('eyes').alleles.map((allele) => withAllele('eyes', allele.id)),
      ...content.appearance.cultureOutfits.map((_, index) => ({ ...view, culture: index + 1 })),
    ];
  }

  it('donne deux portraits à deux individus de même configuration qui ne diffèrent que par une palette', async () => {
    // Avec le vrai moteur et un cache sans borne : deux individus de même portraitKey, dont une
    // seule palette, peau, cheveux, yeux ou tissu porté, change de couleurs, rendent deux objets
    // et deux images.
    const store = new PortraitStore(undefined, Number.POSITIVE_INFINITY);
    await store.request();
    const engine = createPortraitEngine();
    const tones: (keyof PortraitTones)[] = ['skin', 'hair', 'eyes', 'fabric'];
    const found = new Map<keyof PortraitTones, number>();
    for (const view of views.filter((one) => one.alive).slice(0, 12)) {
      const base = portraitLook(view, content);
      if (base === undefined) continue;
      const baseKey = engine.key(base.config);
      const basePixels = store.portraitOf(view, content);
      for (const variant of variantsOf(view)) {
        const look = portraitLook(variant, content);
        if (look === undefined || engine.key(look.config) !== baseKey) continue;
        const changed = tones.filter((tone) => look.tones[tone] !== base.tones[tone]);
        if (changed.length !== 1 || look.tones.grey !== base.tones.grey) continue;
        const [tone] = changed;
        const result = store.portraitOf(variant, content);
        if (basePixels.status !== 'ready' || result.status !== 'ready') throw new Error('absent');
        // Des couleurs égales sous un autre identifiant (les cheveux gris cachent l'allèle) : le
        // même portrait, le même objet.
        if (JSON.stringify(look.palettes) === JSON.stringify(base.palettes)) {
          expect(result.pixels, tone).toBe(basePixels.pixels);
          continue;
        }
        expect(result.pixels !== basePixels.pixels, tone).toBe(true);
        expect(
          result.pixels.some((value, index) => value !== basePixels.pixels[index]),
          tone,
        ).toBe(true);
        found.set(tone, (found.get(tone) ?? 0) + 1);
      }
    }
    // Chaque palette a été essayée sur plusieurs individus.
    for (const tone of tones) expect(found.get(tone) ?? 0, tone).toBeGreaterThanOrEqual(2);
  }, 60_000);
});

describe('portraits d’une partie de référence (ADR 0024, § 5)', () => {
  it('redonnent leur empreinte : chacun, vivant ou mort, de chaque classe d’âge et des deux sexes', async () => {
    const store = new PortraitStore(undefined, Number.POSITIVE_INFINITY);
    await store.request();
    const hash = new Fingerprint();
    const seen = new Set<string>();
    const rigs = new Map<string, number>();
    for (const view of views) {
      const result = store.portraitOf(view, content);
      if (result.status !== 'ready')
        throw new Error(`portrait de ${String(view.id)} : ${result.status}`);
      hash.typedArray(result.pixels);
      seen.add(`${view.stage}/${String(view.sex)}/${view.alive ? 'vivant' : 'mort'}`);
      const key = `${view.stage}/${String(view.sex)}`;
      rigs.set(key, (rigs.get(key) ?? 0) + 1);
    }
    // Chaque classe d'âge et chaque sexe, vivants comme morts.
    for (const stage of ['baby', 'child', 'adult', 'elder']) {
      for (const sex of [0, 1]) expect(rigs.get(`${stage}/${String(sex)}`)).toBeGreaterThan(0);
    }
    expect(seen.size).toBeGreaterThanOrEqual(12);
    expect(views.some((view) => view.leads)).toBe(true);
    // Change avec les calques, les données des portraits ou le compositeur : à refaire alors, au
    // registre des écarts (ADR 0023, § 4), et jamais avec la simulation seule.
    expect({ count: views.length, hash: hash.value().toString(16) }).toEqual({
      count: 134,
      hash: '48766292',
    });
  }, 60_000);
});
