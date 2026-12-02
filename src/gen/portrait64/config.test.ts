// La configuration de Portrait64 d'un individu (tâche 2b.9, ADR 0024) : déduite de ses gènes, de
// son âge, de sa culture et de son rang, selon data/portraits.json, toujours la même pour les
// mêmes entrées, et admise par le compositeur pour toutes les entrées que permettent les données.
import atlasModule from 'virtual:portrait-atlas';
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../../core/data';
import type { Portraits } from '../../core/data/portraits';
import { ageClass } from '../../core/life';
import { AGE_CLASSES, type AgeClass } from '../../core/visual';
import { atlasFromBoxes } from './atlas';
import { chooseRig, composePortrait, validateConfig } from './compose';
import { genomeSeed, portraitConfig, weighted, type PortraitSubject } from './config';
import { parseColor } from './recipes';
import type { Portrait64Palettes } from './types';

const data = loadGameData();
const portraits = data.portraits;
const human = data.species.entries[0] ?? missing();
const ages = human.ages;
const bytes = Uint8Array.from(atob(atlasModule.pixels), (char) => char.charCodeAt(0));
const atlas = atlasFromBoxes(atlasModule.meta, atlasModule.boxes, bytes);

function missing(): never {
  throw new Error('donnée absente');
}

/** Un âge de chaque classe d'âge de l'espèce. */
const AGE_OF: Readonly<Record<AgeClass, number>> = { baby: 1, child: 8, adult: 30, elder: 70 };

/** Un individu : un homme de 30 ans aux premiers allèles, sauf ce que `change` remplace. */
function subject(change: Partial<PortraitSubject> = {}): PortraitSubject {
  return {
    sex: 1,
    age: 30,
    stage: 'adult',
    genome: [0x12345678, 0x9abcdef0, 7, 42],
    genes: { eyes: 'brown', hair: 'black', face: 'oval', nose: 'straight' },
    outfit: 'tunic',
    skin: 'medium',
    ranks: [],
    ...change,
  };
}

/** `count` génomes distincts. */
const genomes = (count: number) =>
  Array.from({ length: count }, (_, index) => [index, (index * 0x9e3779b9) >>> 0, 0xc0ffee, 3]);

/** Des palettes quelconques, de l'ordre des ancres de Portrait64, pour composer. */
const palettes: Portrait64Palettes = {
  skin: ['#c98768', '#a9654e', '#854636', '#e4a987'].map(parseColor),
  hair: ['#2a211f', '#1d1716', '#111010'].map(parseColor),
  cloth: ['#d5c7aa', '#a99a82', '#746a60', '#f3e8cd'].map(parseColor),
  eye: { iris: parseColor('#a47743'), dark: parseColor('#50352a') },
};

describe('configuration du portrait d’un individu (ADR 0024)', () => {
  it('donne la même configuration au même individu, et à deux individus aux mêmes entrées', () => {
    const one = subject();
    expect(portraitConfig(one, portraits, ages)).toEqual(portraitConfig(one, portraits, ages));
    const twin = subject({ genome: [...one.genome], genes: { ...one.genes }, ranks: [] });
    expect(portraitConfig(twin, portraits, ages)).toEqual(portraitConfig(one, portraits, ages));
    // La graine des flux est le génome, mot pour mot.
    expect(genomeSeed([0, 255, 0xffffffff])).toBe('0.ff.ffffffff');
  });

  it('tire du génome chaque trait sans gène, selon ses poids, et chacune de ses options', () => {
    for (const sex of [0, 1]) {
      const seen = new Map<string, Set<string>>();
      for (const genome of genomes(400)) {
        const config = portraitConfig(subject({ sex, genome }), portraits, ages);
        for (const field of Object.keys(portraits.drawn)) {
          const value = (config as unknown as Record<string, string>)[field] ?? '';
          seen.set(field, (seen.get(field) ?? new Set()).add(value));
        }
      }
      for (const [field, bySex] of Object.entries(portraits.drawn)) {
        const weights = sex === 0 ? bySex.female : bySex.male;
        expect([...(seen.get(field) ?? [])].sort()).toEqual(Object.keys(weights).sort());
      }
    }
    // Le tirage suit l'ordre et les poids des données.
    const entries = [
      ['a', 1],
      ['b', 3],
    ] as const;
    expect([0, 0.24, 0.25, 0.99].map((u) => weighted(entries, u))).toEqual(['a', 'a', 'b', 'b']);
  });

  it('donne à chaque classe d’âge et à chaque sexe le gabarit de ses données, l’aînée comprise', () => {
    const rigs = AGE_CLASSES.flatMap((stage) =>
      [0, 1].map((sex) => {
        const config = portraitConfig(subject({ stage, sex, age: AGE_OF[stage] }), portraits, ages);
        return `${stage}/${String(sex)} ${chooseRig(atlas, config)}`;
      }),
    );
    // L'aînée prend le visage du vieux, sous des coiffures, des habits et des bijoux de femme
    // (interprétation soumise à l'auteur, ADR 0024, § 1).
    expect(rigs).toEqual([
      'baby/0 toddler',
      'baby/1 toddler',
      'child/0 youth',
      'child/1 youth',
      'adult/0 woman',
      'adult/1 adult',
      'elder/0 elder',
      'elder/1 elder',
    ]);
    const elder = portraitConfig(subject({ stage: 'elder', sex: 0, age: 70 }), portraits, ages);
    expect(elder.beard).toBe(portraits.none.beard);
    const hair = Object.keys(portraits.style.hairstyles.elder.female);
    expect(hair).toContain(elder.hairstyle);
    // D'autres données donnent à l'aînée le gabarit de la femme aux rides marquées, sans code.
    const woman: Portraits = structuredClone(portraits);
    const bodies = woman.bodies.elder;
    bodies.female = { age: '15+', sex: 'female', wrinkles: 'marquees' };
    const config = portraitConfig(subject({ stage: 'elder', sex: 0, age: 70 }), woman, ages);
    expect(chooseRig(atlas, config)).toBe('woman');
    expect(config.wrinkles).toBe('marquees');
  });

  it('ride les adultes dès l’âge des rides du front de l’espèce, et marque les aînés', () => {
    const at = (age: number, sex = 1) =>
      portraitConfig(subject({ age, sex, stage: ageClass(human, age) }), portraits, ages).wrinkles;
    const from = ages.wrinkles.forehead;
    for (const sex of [0, 1]) {
      expect(at(from - 1, sex)).toBe(portraits.none.wrinkles);
      expect(at(from, sex)).toBe(portraits.lightWrinkles.option);
      expect(at(ages.elder, sex)).toBe('marquees');
    }
  });

  it('ne donne de barbe qu’aux hommes, dès l’âge de la barbe de l’espèce', () => {
    const beards = (sex: number, age: number) =>
      new Set(
        genomes(200).map(
          (genome) =>
            portraitConfig(
              subject({ sex, age, genome, stage: ageClass(human, age) }),
              portraits,
              ages,
            ).beard,
        ),
      );
    expect(beards(1, ages.beard - 1)).toEqual(new Set([portraits.none.beard]));
    expect(beards(0, 40)).toEqual(new Set([portraits.none.beard]));
    expect([...beards(1, ages.beard)].sort()).toEqual(Object.keys(portraits.style.beards).sort());
  });

  it('rend la calvitie définitive : passé son âge, un chauve le reste, et seuls des hommes', () => {
    const bald = portraits.baldness.hairstyle;
    let count = 0;
    for (const genome of genomes(300)) {
      let since = Number.POSITIVE_INFINITY;
      for (let age = 15; age <= 90; age++) {
        const stage = ageClass(human, age);
        const config = portraitConfig(subject({ genome, age, stage }), portraits, ages);
        if (config.hairstyle === bald) since = Math.min(since, age);
        else expect(age).toBeLessThan(since);
        const woman = portraitConfig(subject({ genome, age, stage, sex: 0 }), portraits, ages);
        expect(woman.hairstyle).not.toBe(bald);
      }
      expect(since).toBeGreaterThanOrEqual(ages.bald);
      if (since < Number.POSITIVE_INFINITY) count++;
    }
    // La part des chauves, à 300 tirages près.
    expect(Math.abs(count / 300 - portraits.baldness.share)).toBeLessThan(0.08);
  });

  it('prend la mâchoire et le nez de l’allèle exprimé, d’après les données', () => {
    for (const [role, gene] of Object.entries(portraits.genes)) {
      for (const [allele, option] of Object.entries(gene.alleles)) {
        const genes = { ...subject().genes, [role]: allele };
        const config = portraitConfig(subject({ genes }), portraits, ages);
        expect((config as unknown as Record<string, string>)[gene.field]).toBe(option);
      }
    }
    expect(Object.keys(portraits.genes).sort()).toEqual(['face', 'nose']);
  });

  it('habille selon la tenue de la culture, et ne pare de bijoux que les classes d’âge qui en portent', () => {
    for (const outfit of data.appearance.outfits.map((entry) => entry.id)) {
      const style = { ...portraits.style, ...portraits.outfits[outfit] };
      for (const sex of [0, 1]) {
        const config = portraitConfig(subject({ outfit, sex }), portraits, ages);
        expect(config.clothing).toBe(sex === 0 ? style.clothing.female : style.clothing.male);
      }
    }
    for (const stage of AGE_CLASSES) {
      const worn = new Set(
        genomes(200).flatMap(
          (genome) =>
            portraitConfig(subject({ stage, age: AGE_OF[stage], genome, sex: 0 }), portraits, ages)
              .accessories,
        ),
      );
      if (portraits.style.jewels.stages.includes(stage)) expect(worn.size).toBeGreaterThan(0);
      else expect(worn.size).toBe(0);
    }
  });

  it('lit le rang dans sa table : le meneur porte son signe, un rang inconnu n’ajoute rien', () => {
    const leader = portraitConfig(subject({ ranks: ['leader'] }), portraits, ages);
    const plain = portraitConfig(subject(), portraits, ages);
    const sign = portraits.ranks.leader.accessories ?? [];
    expect(sign.length).toBeGreaterThan(0);
    expect(leader.accessories).toEqual([...plain.accessories, ...sign]);
    expect(portraitConfig(subject({ ranks: ['king'] }), portraits, ages)).toEqual(plain);
    // Des données de test : un titre change l'habit et ajoute ses accessoires, sans doublon.
    const titled: Portraits = {
      ...portraits,
      ranks: { chief: { accessories: ['chapeau', 'collier'], clothing: 'armure' } },
    };
    const chief = portraitConfig(subject({ ranks: ['chief'] }), titled, ages);
    expect(chief.clothing).toBe('armure');
    expect(chief.accessories).toContain('chapeau');
    expect(chief.accessories.filter((item) => item === 'collier')).toHaveLength(1);
  });

  it('donne des taches de rousseur à une part de chaque palette de peau', () => {
    for (const palette of data.appearance.skinPalettes) {
      const share = portraits.freckles[palette.id] ?? 0;
      const count = genomes(400).filter(
        (genome) => portraitConfig(subject({ skin: palette.id, genome }), portraits, ages).freckles,
      ).length;
      expect(Math.abs(count / 400 - share)).toBeLessThan(0.07);
      if (share === 0) expect(count).toBe(0);
    }
  });

  it('nomme ce que les données ne décrivent pas', () => {
    expect(() => portraitConfig(subject({ genes: { face: 'oval' } }), portraits, ages)).toThrow(
      /aucun allèle du rôle nose/,
    );
    const genes = { ...subject().genes, face: 'heart' };
    expect(() => portraitConfig(subject({ genes }), portraits, ages)).toThrow(
      /allèle du rôle face « heart » absent/,
    );
  });

  it('admet, et compose, toute configuration que permettent les données', () => {
    let composed = 0;
    for (const stage of AGE_CLASSES) {
      for (const sex of [0, 1]) {
        for (const outfit of data.appearance.outfits.map((entry) => entry.id)) {
          for (const [index, genome] of genomes(6).entries()) {
            const face = Object.keys(portraits.genes.face.alleles);
            const nose = Object.keys(portraits.genes.nose.alleles);
            const genes = {
              ...subject().genes,
              face: face[index % face.length] ?? 'oval',
              nose: nose[(index + sex) % nose.length] ?? 'straight',
            };
            const config = portraitConfig(
              subject({ stage, sex, age: AGE_OF[stage], outfit, genome, genes, ranks: ['leader'] }),
              portraits,
              ages,
            );
            expect(() => {
              validateConfig(atlas, config);
            }).not.toThrow();
            if (index < 2) {
              expect(composePortrait(atlas, config, palettes)).toHaveLength(64 * 64 * 4);
              composed++;
            }
          }
        }
      }
    }
    expect(composed).toBe(AGE_CLASSES.length * 2 * data.appearance.outfits.length * 2);
  });
});
