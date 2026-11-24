// Ce que le portrait d'un individu prend de lui (tâche 2b.9, ADR 0024, § 2) : les tons de la
// carte, rangés dans l'ordre des ancres de Portrait64, et la configuration de ses données.
import atlasModule from 'virtual:portrait-atlas';
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../core/data';
import { atlasFromBoxes } from '../gen/portrait64/atlas';
import { composePortrait, probePortrait } from '../gen/portrait64/compose';
import { geneRoles } from '../core/data/people';
import { ageClass, greyLevel } from '../core/life';
import type { PersonView } from '../core/protocol';
import { GREY_LEVELS, SKIN_TONES } from '../core/visual';
import { parseColor } from './bake';
import { fabricTones, hairTones, skinPaletteOf, skinTones } from './looks';
import {
  anchorsOfRamp,
  LEADER_RANK,
  portraitLook,
  portraitPalettes,
  type PortraitContent,
} from './portraitLooks';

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

/** La clarté CIE L* d'une couleur (composantes de 0 à 255, blanc D65). */
function lightness(rgb: readonly number[]): number {
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r = 0, g = 0, b = 0] = rgb;
  const y = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  return 116 * (y > 0.008856 ? Math.cbrt(y) : 7.787 * y + 16 / 116) - 16;
}
const hexLightness = (hex: string) => lightness(parseColor(hex));

/** La chroma CIE C*ab d'une couleur #rrggbb (blanc D65) : 0 pour un gris neutre. */
function chroma(hex: string): number {
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r = 0, g = 0, b = 0] = parseColor(hex).map(linear);
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return Math.hypot(500 * (x - y), 200 * (y - z));
}

/** L'atlas des portraits du jeu, déplié de son module. */
function gameAtlas() {
  const bytes = Uint8Array.from(atob(atlasModule.pixels), (char) => char.charCodeAt(0));
  return atlasFromBoxes(atlasModule.meta, atlasModule.boxes, bytes);
}

/** La clarté de chaque pixel visible des groupes donnés d'un portrait. */
function groupLightness(
  config: Parameters<typeof probePortrait>[1],
  palettes: Parameters<typeof probePortrait>[2],
  groups: readonly string[],
  roles: (role: number) => boolean = () => true,
): number[] {
  const atlas = gameAtlas();
  const probe = probePortrait(atlas, config, palettes, { freckles: false });
  const image = composePortrait(atlas, config, palettes, { freckles: false });
  const codes = new Set(groups.map((group) => probe.names.indexOf(group) + 1).filter((c) => c > 0));
  const out: number[] = [];
  probe.groups.forEach((group, i) => {
    if (group === 0 || !codes.has(group) || !roles(probe.roles[i] ?? 0)) return;
    out.push(lightness([image[i * 4] ?? 0, image[i * 4 + 1] ?? 0, image[i * 4 + 2] ?? 0]));
  });
  return out;
}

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

  it('prend les cheveux de l’allèle à son cran de gris : la lumière seule grise d’abord', () => {
    // Défaut 17 du perfectionnement : au premier cran, la carte grise lumière et base, le
    // portrait la lumière seule (greying.portrait), sans quoi ses mille pixels de cheveux se
    // zébraient de gris clair sur l'ombre de l'allèle ; le roux la prend du gris moyen, le plus
    // sombre qui reste plus clair que sa base (défaut 8 du second tour).
    const red = appearance.hair.red;
    const grey = appearance.greyRamps.grey;
    const white = appearance.greyRamps.white;
    const expected = [
      [red[0], red[1], red[2]],
      [grey[1], red[1], red[2]],
      [grey[0], grey[1], grey[2]],
      [white[0], white[1], white[2]],
    ];
    for (const [level, tones] of expected.entries()) {
      const view = person({ grey: level }, { hair: 'red' });
      expect(look(view).palettes.hair, `cran ${String(level)}`).toEqual(tones.map(parseColor));
      expect(look(view).palettes.hair).toEqual(
        (hairTones(appearance, 'red', level, true) ?? missing()).slice(0, 3).map(parseColor),
      );
      expect(look(view).tones).toMatchObject({ hair: 'red', grey: level });
    }
    // La carte garde son grisonnement.
    expect(hairTones(appearance, 'red', 1)?.slice(0, 3)).toEqual([grey[0], grey[1], red[2]]);
  });

  it('grisonne le portrait par degrés, sans zébrer les cheveux au premier cran (défaut 17)', () => {
    // Une femme aux cheveux longs de chaque allèle qui s'éclaircit en grisonnant : au premier cran,
    // au plus la moitié du chemin du cran 0 au cran 2 en pixels clairs (luminance de 120 au moins),
    // et pas plus de sauts de clarté entre voisins (plus de 90) qu'aux crans 0 et 2. Le gris de la
    // carte sur la lumière et la base, contre l'ombre de l'allèle, zébrait la chevelure.
    const bytes = Uint8Array.from(atob(atlasModule.pixels), (char) => char.charCodeAt(0));
    const atlas = atlasFromBoxes(atlasModule.meta, atlasModule.boxes, bytes);
    let checked = 0;
    for (const allele of Object.keys(appearance.hair)) {
      const counts = [0, 1, 2].map((level) => {
        const { config, palettes } = look(person({ grey: level, age: 50 }, { hair: allele }));
        const long = { ...config, hairstyle: 'long', accessories: [] };
        const probe = probePortrait(atlas, long, palettes, { freckles: false });
        const image = composePortrait(atlas, long, palettes, { freckles: false });
        const hair = new Set(
          ['hair_front', 'hair_back'].map((group) => probe.names.indexOf(group) + 1),
        );
        const isHair = (i: number) =>
          (probe.groups[i] ?? 0) !== 0 && hair.has(probe.groups[i] ?? 0);
        const lum = (i: number) =>
          0.299 * (image[i * 4] ?? 0) +
          0.587 * (image[i * 4 + 1] ?? 0) +
          0.114 * (image[i * 4 + 2] ?? 0);
        let light = 0;
        let jumps = 0;
        for (let i = 0; i < probe.groups.length; i++) {
          if (!isHair(i)) continue;
          if (lum(i) >= 120) light++;
          if (i % 64 < 63 && isHair(i + 1) && Math.abs(lum(i + 1) - lum(i)) > 90) jumps++;
        }
        return { light, jumps };
      });
      const [none, first, second] = counts;
      // Des cheveux déjà clairs (blonds) foncent en grisonnant : rien à mesurer.
      if (second.light <= none.light) continue;
      const what = `${allele} : ${JSON.stringify(counts)}`;
      expect(first.light, what).toBeLessThanOrEqual((none.light + second.light) / 2);
      expect(first.jumps, what).toBeLessThanOrEqual(Math.max(none.jumps, second.jumps));
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(3);
  });

  it('grisonne au premier cran la lumière seule, du gris le plus sombre plus clair que la base (défaut 8 du tour 2)', () => {
    // Le gris le plus clair sur la lumière des cheveux noirs ou bruns faisait monter leurs reflets
    // (rôles mis à l'échelle de la lumière) jusqu'au blanc : le premier cran se lisait comme une
    // mèche blanche. Chaque allèle prend le gris le plus sombre qui reste plus clair que sa base ;
    // à aucun cran la lumière n'est plus sombre que la base, ce qui inverserait le relief (le blond
    // et le roux sous un gris uniforme).
    const step = appearance.greying[0] ?? missing();
    for (const [allele, ramp] of Object.entries(appearance.hair)) {
      // La rampe du portrait pour l'allèle : la sienne s'il en a une (défaut 6 du tour 3).
      const greys = appearance.greyRamps[step.portraitRamps?.[allele] ?? step.ramp] ?? missing();
      const base = hexLightness(ramp[1]);
      const lighter = greys.filter((tone) => hexLightness(tone) > base);
      const darkest = lighter.reduce((best, tone) =>
        hexLightness(tone) < hexLightness(best) ? tone : best,
      );
      const first = hairTones(appearance, allele, 1, true) ?? missing();
      expect(first.slice(0, 3), allele).toEqual([darkest, ramp[1], ramp[2]]);
      for (let level = 0; level < GREY_LEVELS; level++) {
        const tones = hairTones(appearance, allele, level, true) ?? missing();
        expect(hexLightness(tones[0] ?? ''), `${allele}, cran ${String(level)}`).toBeGreaterThan(
          hexLightness(tones[1] ?? ''),
        );
      }
    }
  });

  it('grise au premier cran les cheveux sombres d’un gris, non d’un kaki (défaut 6 du tour 3)', () => {
    // Le gris le plus sombre de l'auteur (#756c57, teinte 91°, chroma 13), posé seul en lumière sur
    // le brun et le noir, se lisait kaki ou olive dans les mèches, les barbes et les moustaches.
    // Chaque allèle plus sombre que ce gris prend au premier cran une lumière de chroma CIELAB 8 au
    // plus, plus claire que sa base et loin du blanc (L* sous 85).
    const step = appearance.greying[0] ?? missing();
    const greys = appearance.greyRamps[step.ramp] ?? missing();
    const darkestGrey = Math.min(...greys.map(hexLightness));
    const dark = Object.entries(appearance.hair).filter(
      ([, ramp]) => hexLightness(ramp[1]) < darkestGrey,
    );
    expect(dark.map(([allele]) => allele).sort()).toEqual(['black', 'brown']);
    for (const [allele, ramp] of dark) {
      const light = (hairTones(appearance, allele, 1, true) ?? missing())[0] ?? missing();
      expect(chroma(light), allele).toBeLessThanOrEqual(8);
      expect(hexLightness(light), allele).toBeGreaterThan(hexLightness(ramp[1]));
      expect(hexLightness(light), allele).toBeLessThan(85);
    }
  });

  it('ne blanchit pas au premier cran les reflets des cheveux sombres (défaut 8 du tour 2)', () => {
    // Un homme aux cheveux courts et une femme aux cheveux longs, de chaque allèle plus sombre que
    // le gris le plus sombre : au premier cran, pas plus de pixels de cheveux presque blancs (L*
    // de 85 au moins) qu'au cran 0. Il y en avait autant qu'au deuxième cran (40 sur 463 chez
    // l'homme aux cheveux noirs).
    const step = appearance.greying[0] ?? missing();
    const greys = appearance.greyRamps[step.ramp] ?? missing();
    const darkestGrey = Math.min(...greys.map(hexLightness));
    const dark = Object.entries(appearance.hair)
      .filter(([, ramp]) => hexLightness(ramp[1]) < darkestGrey)
      .map(([allele]) => allele);
    expect(dark.length).toBeGreaterThanOrEqual(2);
    for (const allele of dark) {
      for (const [sex, hairstyle] of [
        [1, 'court'],
        [0, 'long'],
      ] as const) {
        const white = [0, 1].map((level) => {
          const { config, palettes } = look(
            person({ grey: level, age: 50, sex }, { hair: allele }),
          );
          const shown = { ...config, hairstyle, beard: 'aucune', accessories: [] };
          return groupLightness(shown, palettes, ['hair_front', 'hair_back']).filter(
            (value) => value >= 85,
          ).length;
        });
        expect(white[1], `${allele} ${hairstyle}`).toBeLessThanOrEqual(white[0] ?? 0);
      }
    }
  });

  it('teint le duvet « court » du bébé de ses cheveux, non de sa peau (défaut 4 du tour 2)', () => {
    // Les tables du bébé mêlaient 52 % de peau aux tons des cheveux de leur duvet : le noir se
    // lisait gris sur peau claire, comme les cheveux d'un vieillard. Pour chaque teint et chaque
    // allèle dont les cheveux se distinguent de la peau (10 de L* au moins entre la base de la
    // peau et la même couleur en « herisse »), le duvet est plus près des cheveux que de la peau.
    const { config } = look(person({ age: 1 }));
    const mean = (values: readonly number[]) =>
      values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
    const hairRoles = (role: number) => role >= 130 && role <= 141;
    const fabric = appearance.fabrics[0]?.id ?? missing();
    const eyes = Object.keys(appearance.eyes)[0] ?? missing();
    let checked = 0;
    for (const palette of appearance.skinPalettes) {
      for (const allele of Object.keys(appearance.hair)) {
        const tones = { skin: palette.id, hair: allele, grey: 0, fabric, eyes };
        const palettes = portraitPalettes(appearance, tones) ?? missing();
        const of = (hairstyle: string) =>
          mean(
            groupLightness(
              { ...config, hairstyle, accessories: [] },
              palettes,
              ['hair_front'],
              hairRoles,
            ),
          );
        const [duvet, hair] = [of('court'), of('herisse')];
        const skin = lightness(palettes.skin[0] ?? [0, 0, 0]);
        if (Math.abs(hair - skin) < 10) continue;
        checked++;
        expect(
          Math.abs(duvet - hair),
          `${palette.id} ${allele} : duvet ${duvet.toFixed(1)}, cheveux ${hair.toFixed(1)}, peau ${skin.toFixed(1)}`,
        ).toBeLessThan(Math.abs(duvet - skin));
      }
    }
    expect(checked).toBeGreaterThanOrEqual(18);
  }, 60_000);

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
