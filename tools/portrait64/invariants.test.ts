// Invariants des défauts nommés de Portrait64 (tâche 2b.9, ADR 0023, § 4 ; requis 4 de la
// critique) : sur le défaut de chaque gabarit, chacune de ses options, l'extension et les
// configurations que permet data/portraits.json (ADR 0024, § 5), chaque invariant ne manque que
// là où le dit la liste des échecs connus,
// tools/portrait64/invariants-known.json. Le portage étant fidèle, cette liste est celle des
// défauts de Portrait64 au commit cf1ab81 ; le perfectionnement doit la vider. Une correction
// qui en retire des échecs fait échouer ce test tant que la liste n'est pas refaite :
//   UPDATE_INVARIANTS=1 npx vitest run tools/portrait64/invariants.test.ts
// Un nouvel échec, lui, est une régression.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadPortraits } from '../portrait-atlas';
import {
  allowedColors,
  components,
  dataSamples,
  lensInteriors,
  measure,
  samples,
  SIZE,
  type Invariant,
} from './invariants';
import { extensionConfig, loadAtlas, loadReference, palettesOf, root } from './oracle';

const KNOWN = join(root, 'tools/portrait64/invariants-known.json');
const INVARIANTS: readonly Invariant[] = [
  'iris',
  'lunettes',
  'bords',
  'mèches',
  'fragments',
  'couleurs',
];

type Known = Record<Invariant, string[]>;

/** Ce qui est dans `a` et pas dans `b`, invariant par invariant. */
function missing(a: Known, b: Known): Partial<Known> {
  const result: Partial<Known> = {};
  for (const name of INVARIANTS) {
    const extra = a[name].filter((key) => !b[name].includes(key));
    if (extra.length > 0) result[name] = extra;
  }
  return result;
}

describe('invariants des défauts nommés de Portrait64 (requis 4)', () => {
  it('ne manquent que là où la liste des échecs connus le dit', () => {
    const atlas = loadAtlas();
    const reference = loadReference();
    // Le défaut de chaque gabarit et chacune de ses options, l'extension, et les configurations
    // que permet data/portraits.json (ADR 0024, § 5), la barbe et la calvitie aux adultes et aux
    // aînés.
    const list = samples(atlas, reference.bases, [
      ...reference.extension.map((item) => ({ rig: item.rig, config: extensionConfig(item) })),
      ...dataSamples(atlas, loadPortraits(root), reference.bases, ['adult', 'elder']),
    ]);
    expect(list.length).toBe(2993);
    const failures: Known = {
      iris: [],
      lunettes: [],
      bords: [],
      mèches: [],
      fragments: [],
      couleurs: [],
    };
    const allowed = new Map<string, Set<number>>();
    for (const { key, config } of list) {
      const palettes = palettesOf(config);
      const names = [
        config.skin,
        config.hair_color,
        config.eye_color,
        config.clothing_color,
      ].join();
      let colors = allowed.get(names);
      if (colors === undefined) {
        colors = allowedColors(atlas, palettes);
        allowed.set(names, colors);
      }
      for (const name of Object.keys(measure(atlas, config, palettes, colors)) as Invariant[]) {
        failures[name].push(key);
      }
    }
    for (const name of INVARIANTS) failures[name].sort();
    if (process.env.UPDATE_INVARIANTS === '1') {
      writeFileSync(KNOWN, `${JSON.stringify(failures, null, 2)}\n`);
    }
    const known = JSON.parse(readFileSync(KNOWN, 'utf8')) as Known;
    expect({ nouveaux: missing(failures, known), corrigés: missing(known, failures) }).toEqual({
      nouveaux: {},
      corrigés: {},
    });
  }, 120_000);

  it('trouve l’intérieur de chaque verre, et les composantes à quatre ou huit voisins', () => {
    // Deux anneaux fermés, de 5 × 5 pixels, au contour à huit voisins.
    const ring = new Set<number>();
    for (const cx of [20, 40]) {
      for (let d = -2; d <= 2; d++) {
        for (const [x, y] of [
          [cx + d, 30 - 2],
          [cx + d, 30 + 2],
          [cx - 2, 30 + d],
          [cx + 2, 30 + d],
        ] as const) {
          if (Math.abs(d) < 2 || (x !== cx - 2 && x !== cx + 2) || (y !== 28 && y !== 32)) {
            ring.add(y * SIZE + x);
          }
        }
      }
    }
    const lenses = lensInteriors((i) => ring.has(i));
    expect(lenses.map((lens) => lens.length)).toEqual([9, 9]);
    const diagonal = new Set([0, SIZE + 1]);
    expect(components(diagonal, true)).toHaveLength(1);
    expect(components(diagonal, false)).toHaveLength(2);
  });
});
