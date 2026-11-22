// Ce que le portrait d'un individu prend de lui (tâche 2b.9, ADR 0024, § 2) : les tons de la
// carte, rangés dans l'ordre des ancres de Portrait64, et la configuration de ses données.
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../core/data';
import { geneRoles } from '../core/data/people';
import { ageClass, greyLevel } from '../core/life';
import type { PersonView } from '../core/protocol';
import { SKIN_TONES } from '../core/visual';
import { parseColor } from './bake';
import { fabricTones, hairTones, skinPaletteOf, skinTones } from './looks';
import { anchorsOfRamp, LEADER_RANK, portraitLook, type PortraitContent } from './portraitLooks';

const data = loadGameData();
const content: PortraitContent = {
  species: data.species.entries,
  genetics: data.genetics,
  appearance: data.appearance,
  portraits: data.portraits,
};
const { appearance, genetics } = data;
const roles = geneRoles(genetics);
const human = data.species.entries[0] ?? missing();
const skinTrait = genetics.traits[roles.traits.skin]?.id ?? missing();

function missing(): never {
  throw new Error('donnée absente');
}

/** La fiche d'une femme de `age` ans, au teint `skin` (0 à 1), aux allèles `alleles` par rôle. */
function person(
  change: Partial<PersonView> = {},
  alleles: Readonly<Record<string, string>> = {},
  skin = 0.5,
): PersonView {
  const age = change.age ?? 30;
  return {
    id: 1,
    name: 'Ama',
    sex: 0,
    age,
    stage: ageClass(human, age),
    alive: true,
    birth: 0,
    species: human.id,
    culture: 1,
    ancestry: [],
    genome: [11, 22, 33, 44],
    loci: genetics.loci.map((locus) => ({
      locus: locus.id,
      allele:
        locus.role !== undefined && Object.hasOwn(alleles, locus.role)
          ? alleles[locus.role]
          : (locus.alleles[0]?.id ?? ''),
    })),
    traits: genetics.traits.map((entry) => ({
      trait: entry.id,
      value: entry.id === skinTrait ? skin : 0.5,
    })),
    height: 165,
    gregariousness: 0.5,
    grey: greyLevel(human, age),
    nutrition: 1,
    pregnant: false,
    children: [],
    siblings: [],
    leads: false,
    ...change,
  };
}

const look = (view: PersonView) => portraitLook(view, content) ?? missing();

describe('palettes du portrait : celles de la carte (ADR 0024, § 2)', () => {
  it('prend la palette de peau du code de teint, rangée base, ombre, ombre profonde, lumière', () => {
    for (let code = 0; code < SKIN_TONES; code++) {
      const value = (code + 0.5) / SKIN_TONES;
      const { palettes, tones } = look(person({}, {}, value));
      const palette = skinPaletteOf(appearance, code);
      const ramp = skinTones(appearance, palette) ?? missing();
      expect(tones.skin).toBe(appearance.skinPalettes[palette]?.id);
      expect(palettes.skin).toEqual([ramp[1], ramp[2], ramp[3], ramp[0]].map(parseColor));
    }
    expect(anchorsOfRamp(['#000001', '#000002', '#000003', '#000004'])).toEqual([
      [0, 0, 2],
      [0, 0, 3],
      [0, 0, 4],
      [0, 0, 1],
    ]);
  });

  it('prend les cheveux de l’allèle au cran de gris de la carte : lumière et base grises d’abord', () => {
    const red = appearance.hair.red;
    const grey = appearance.greyRamps.grey;
    const white = appearance.greyRamps.white;
    const expected = [
      [red[0], red[1], red[2]],
      [grey[0], grey[1], red[2]],
      [grey[0], grey[1], grey[2]],
      [white[0], white[1], white[2]],
    ];
    for (const [level, tones] of expected.entries()) {
      const view = person({ grey: level }, { hair: 'red' });
      expect(look(view).palettes.hair, `cran ${String(level)}`).toEqual(tones.map(parseColor));
      expect(look(view).palettes.hair).toEqual(
        (hairTones(appearance, 'red', level) ?? missing()).slice(0, 3).map(parseColor),
      );
      expect(look(view).tones).toMatchObject({ hair: 'red', grey: level });
    }
  });

  it('prend le premier tissu de la tenue tel que la carte le fait porter, rechange compris', () => {
    // La première tenue habille de lin, que la peau la plus claire porte en bleu marine.
    const outfit = appearance.outfits[0] ?? missing();
    const fabric = outfit.female[0]?.fabric ?? missing();
    expect(appearance.cultureOutfits[0]).toBe(outfit.id);
    for (const [code, value] of [
      [0, 0.01],
      [9, 0.6],
    ] as const) {
      const palette = skinPaletteOf(appearance, code);
      const { palettes, tones } = look(person({ culture: 1 }, {}, value));
      expect(palettes.cloth).toEqual(
        anchorsOfRamp(fabricTones(appearance, fabric, palette) ?? missing()),
      );
      const spare = appearance.fabrics.find((entry) => entry.id === fabric)?.onSkin;
      const skin = appearance.skinPalettes[palette]?.id ?? '';
      expect(tones.fabric).toBe(spare?.[skin] ?? fabric);
    }
    expect(look(person({ culture: 1 }, {}, 0.01)).tones.fabric).not.toBe(fabric);
  });

  it('prend les yeux de l’allèle dans les palettes de l’auteur, iris puis ombre', () => {
    for (const [allele, [iris, dark]] of Object.entries(appearance.eyes)) {
      const { palettes, tones } = look(person({}, { eyes: allele }));
      expect(tones.eyes).toBe(allele);
      expect(palettes.eye).toEqual({ iris: parseColor(iris), dark: parseColor(dark) });
    }
  });

  it('donne au meneur de son groupe le signe de son rang', () => {
    const plain = look(person()).config;
    const leader = look(person({ leads: true })).config;
    const sign = data.portraits.ranks[LEADER_RANK].accessories ?? missing();
    expect(leader.accessories).toEqual([...plain.accessories, ...sign]);
  });

  it('ne dessine pas un individu que les données ne décrivent pas', () => {
    expect(portraitLook(person({ species: 'troll' }), content)).toBeUndefined();
    expect(portraitLook(person({ traits: [] }), content)).toBeUndefined();
    expect(portraitLook(person({}, { hair: 'green' }), content)).toBeUndefined();
    expect(portraitLook(person({}, { face: 'heart' }), content)).toBeUndefined();
  });
});
