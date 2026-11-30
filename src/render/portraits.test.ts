// Les portraits des individus (tâche 2b.9, ADR 0024, § 3) : le moteur chargé à la demande, qui
// réessaie après un échec, le cache borné des derniers portraits, sa clé tirée de la configuration,
// et l'empreinte de tous les portraits d'une partie de référence.
import { describe, expect, it } from 'vitest';
import { Fingerprint } from '../core/hash';
import type { PersonView } from '../core/protocol';
import { emptyLayers, WORLD_SIZES } from '../core/world';
import { step } from '../sim/day';
import { createState } from '../sim/state';
import { testData, testParams } from '../sim/testing';
import { personView } from '../sim/views';
import type { PortraitEngine } from './portraitEngine';
import { portraitLook, type PortraitContent } from './portraitLooks';
import {
  PORTRAIT_BYTES,
  PORTRAIT_CACHE_SIZE,
  PortraitStore,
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

/** Un moteur factice : la clé et l'image d'une configuration, et le compte des compositions. */
function fakeEngine() {
  let composed = 0;
  const engine: PortraitEngine = {
    atlas: undefined as never,
    key: (config) => `${config.hairstyle}:${String(config.seed)}`,
    compose: () => {
      composed++;
      return new Uint8ClampedArray(PORTRAIT_BYTES);
    },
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
  it('se charge une fois, et réessaie à la demande qui suit un échec (facultatif 2)', async () => {
    const { engine } = fakeEngine();
    let calls = 0;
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
    expect(store.status).toBe('loading');
    expect(store.portraitOf(view, content)).toEqual({ status: 'loading' });
    await expect(first).rejects.toThrow('bloc introuvable');
    await Promise.resolve();
    expect(store.status).toBe('failed');
    expect(store.portraitOf(view, content)).toEqual({ status: 'failed' });
    expect(store.stats()).toMatchObject({ status: 'failed', failures: 1 });
    // La fiche suivante redemande le moteur : il vient, et le portrait avec lui.
    await store.request();
    expect(calls).toBe(2);
    expect(store.status).toBe('ready');
    expect(store.portraitOf(view, content).status).toBe('ready');
    await store.request();
    expect(calls).toBe(2);
    expect(store.stats().loadMs).toBeGreaterThanOrEqual(0);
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
      hash: '8a973c8a',
    });
  }, 60_000);
});
