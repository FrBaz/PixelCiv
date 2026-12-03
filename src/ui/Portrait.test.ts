// Portrait d'un individu dans sa fiche (tâches 2.8 et 2b.9 ; REN-07, ADR 0024) : les pixels de
// Portrait64, agrandis à un facteur entier sur le fond des portraits ; le fond seul tant que le
// moteur manque, ou pour un individu que les données ne décrivent pas ; chaque gène lu par son
// rôle, quels que soient son nom et son rang.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../core/data';
import { PORTRAIT64_SIZE } from '../core/data/portrait64';
import { ageClass, greyLevel } from '../core/life';
import type { PersonView } from '../core/protocol';
import { parseColor } from '../render/bake';
import { PortraitStore, type PortraitResult } from '../render/portraits';
import { portraitImage } from './Portrait';
import type { SheetContent } from './Sheet';

const data = loadGameData();
const content: SheetContent = {
  species: data.species.entries,
  genetics: data.genetics,
  appearance: data.appearance,
  portraits: data.portraits,
};
const human = data.species.entries[0] ?? missing();
const backdrop = parseColor(data.appearance.backdrop);

function missing(): never {
  throw new Error('donnée absente');
}

/** La fiche d'un homme de `age` ans, aux derniers allèles de chaque locus, au teint moyen. */
function person(age: number): PersonView {
  return {
    id: 1,
    name: 'Tiko',
    sex: 1,
    age,
    stage: ageClass(human, age),
    alive: true,
    birth: 0,
    species: human.id,
    culture: 3,
    ancestry: [],
    genome: [1, 2, 3, 4],
    loci: data.genetics.loci.map((locus) => ({
      locus: locus.id,
      allele: locus.alleles.at(-1)?.id ?? '',
    })),
    traits: data.genetics.traits.map((entry, index) => ({
      trait: entry.id,
      value: 0.2 + index * 0.1,
    })),
    height: 170,
    gregariousness: 0.5,
    grey: greyLevel(human, age),
    nutrition: 1,
    pregnant: false,
    children: [],
    siblings: [],
    leads: false,
  };
}

/** Le portrait d'une fiche, le moteur chargé. */
async function ready(view: PersonView, sheet: SheetContent = content) {
  const store = new PortraitStore();
  await store.request();
  const result = store.portraitOf(view, sheet);
  if (result.status !== 'ready') throw new Error(`portrait : ${result.status}`);
  return result.pixels;
}

describe('portrait dans la fiche (REN-07, ADR 0024)', () => {
  it('dessine chaque pixel du portrait en un carré entier, et le fond où il est transparent', async () => {
    const pixels = await ready(person(50));
    let transparent = 0;
    for (const factor of [1, 2, 3, 5]) {
      const side = PORTRAIT64_SIZE * factor;
      const image = portraitImage({ status: 'ready', pixels }, factor, side, backdrop);
      expect(image).toHaveLength(side * side * 4);
      for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
          const source = (Math.floor(y / factor) * PORTRAIT64_SIZE + Math.floor(x / factor)) * 4;
          const opaque = pixels[source + 3] === 255;
          const at = (y * side + x) * 4;
          const expected = opaque ? Array.from(pixels.subarray(source, source + 3)) : backdrop;
          if (!opaque && factor === 1) transparent++;
          expect([image[at], image[at + 1], image[at + 2], image[at + 3]]).toEqual([
            ...expected,
            255,
          ]);
        }
      }
    }
    // Un portrait de Portrait64 laisse voir le fond autour de la tête.
    expect(transparent).toBeGreaterThan(0);
  });

  it('ne montre que le fond tant que le moteur manque, ou pour qui les données ne décrivent pas', () => {
    const results: PortraitResult[] = [
      { status: 'idle' },
      { status: 'loading' },
      { status: 'failed' },
      { status: 'unknown' },
    ];
    for (const result of results) {
      const image = portraitImage(result, 2, PORTRAIT64_SIZE * 2, backdrop);
      for (let at = 0; at < image.length; at += 4) {
        expect([image[at], image[at + 1], image[at + 2], image[at + 3]]).toEqual([
          ...backdrop,
          255,
        ]);
      }
    }
  });

  it('lit chaque gène par son rôle, quels que soient son nom et son rang (D-6)', async () => {
    const view = person(50);
    const expected = Array.from(await ready(view));
    // Les locus et les traits renommés, et rangés à l'envers : la fiche les nomme de même.
    const rename = (id: string) => `${id}-x`;
    const genetics = {
      ...data.genetics,
      loci: [...data.genetics.loci].reverse().map((locus) => ({ ...locus, id: rename(locus.id) })),
      traits: [...data.genetics.traits]
        .reverse()
        .map((entry) => ({ ...entry, id: rename(entry.id) })),
    };
    const renamed: PersonView = {
      ...view,
      loci: view.loci.map((entry) => ({ ...entry, locus: rename(entry.locus) })).reverse(),
      traits: view.traits.map((entry) => ({ ...entry, trait: rename(entry.trait) })).reverse(),
    };
    expect(Array.from(await ready(renamed, { ...content, genetics }))).toEqual(expected);
  });

  it('dessine un mort à l’âge et au cran de gris de sa mort', async () => {
    const living = person(70);
    const dead: PersonView = { ...living, alive: false, death: 900, cause: 'age' };
    expect(Array.from(await ready(dead))).toEqual(Array.from(await ready(living)));
    expect(
      Array.from(await ready({ ...dead, age: 30, stage: ageClass(human, 30), grey: 0 })),
    ).not.toEqual(Array.from(await ready(living)));
  });
});
