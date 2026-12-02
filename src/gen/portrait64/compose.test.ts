import atlasModule from 'virtual:portrait-atlas';
import { describe, expect, it } from 'vitest';
import portrait64Raw from '../../../data/portrait64.json?raw';
import { roundHalfEven } from '../../core/dmath';
import { Portrait64Schema } from '../../core/data/portrait64';
import { atlasFromBoxes, atlasFromLayers, entryOf } from './atlas';
import { packRgb, unpackRgb } from './canvas';
import {
  chooseRig,
  composePortrait,
  effectiveSeed,
  portraitKey,
  probePortrait,
  validateConfig,
} from './compose';
import { anchorsOf, colorTable, parseColor } from './recipes';
import type { Portrait64Config, Portrait64Palettes, Rgb } from './types';

const {
  source: _source,
  layers: _layers,
  ...meta
} = Portrait64Schema.parse(JSON.parse(portrait64Raw));
const atlas = atlasFromLayers(meta, []);
const adult: Portrait64Config = meta.rigs.adult.defaults;
const adultConfig = () => adult;

/** Le mélange de Python : round(a × (1 − t) + b × t), au pair à égalité. */
const mix = (a: Rgb, b: Rgb, t: number): [number, number, number] => [
  roundHalfEven(a[0] * (1 - t) + b[0] * t),
  roundHalfEven(a[1] * (1 - t) + b[1] * t),
  roundHalfEven(a[2] * (1 - t) + b[2] * t),
];

describe('configuration de Portrait64', () => {
  it('admet le défaut de chaque gabarit', () => {
    for (const rig of Object.values(meta.rigs)) {
      expect(() => {
        validateConfig(atlas, rig.defaults);
      }).not.toThrow();
    }
  });

  it('refuse une option inconnue en nommant le champ, la valeur et les choix', () => {
    expect(() => {
      validateConfig(atlas, { ...adult, hairstyle: 'perruque' });
    }).toThrow(/hairstyle : option inconnue « perruque » \(choix : court, herisse/);
    expect(() => {
      validateConfig(atlas, { ...adult, eyes: 'brides' });
    }).toThrow(/eyes : option inconnue « brides »/);
  });

  it('refuse un accessoire inconnu ou en double, des taches et une graine mal typées', () => {
    expect(() => {
      validateConfig(atlas, { ...adult, accessories: ['couronne'] });
    }).toThrow(/accessoire inconnu « couronne »/);
    expect(() => {
      validateConfig(atlas, { ...adult, accessories: ['lunettes', 'lunettes'] });
    }).toThrow(/accessoire en double « lunettes »/);
    expect(() => {
      validateConfig(atlas, { ...adult, freckles: 1 as unknown as boolean });
    }).toThrow(/freckles : un booléen/);
    expect(() => {
      validateConfig(atlas, { ...adult, seed: 1.5 });
    }).toThrow(/seed : un entier/);
  });

  it('choisit le gabarit par la première règle des données (composer.choose_rig)', () => {
    const rig = (changes: Partial<Portrait64Config>) => chooseRig(atlas, { ...adult, ...changes });
    expect(rig({ age: '0-3', sex: 'female', wrinkles: 'marquees' })).toBe('toddler');
    expect(rig({ age: '3-15' })).toBe('youth');
    expect(rig({ sex: 'female', wrinkles: 'marquees' })).toBe('woman');
    expect(rig({ wrinkles: 'marquees' })).toBe('elder');
    expect(rig({ wrinkles: 'legeres' })).toBe('adult');
    // Les règles sont des données : en retirer une change le choix, sans code.
    const noElder = { ...atlas, select: atlas.select.filter((rule) => rule.rig !== 'elder') };
    expect(chooseRig(noElder, { ...adult, wrinkles: 'marquees' })).toBe('adult');
  });
});

describe('portraits composés depuis le module de l’atlas (virtual:portrait-atlas)', () => {
  const bytes = Uint8Array.from(atob(atlasModule.pixels), (char) => char.charCodeAt(0));
  const full = atlasFromBoxes(atlasModule.meta, atlasModule.boxes, bytes);
  /** Les palettes de l'auteur : peau claire, cheveux châtains, forêt, yeux verts. */
  const palettes: Portrait64Palettes = {
    skin: ['#f2c3a5', '#dfa080', '#c97960', '#ffe0ca'].map(parseColor),
    hair: ['#74402d', '#55291f', '#381a17'].map(parseColor),
    cloth: ['#647752', '#42543b', '#293a30', '#8d9d70'].map(parseColor),
    eye: { iris: parseColor('#709caf'), dark: parseColor('#354f6b') },
  };
  /** Le défaut de chaque gabarit, puis des variantes qui touchent chaque étape du compositeur. */
  const samples: Portrait64Config[] = Object.values(full.rigs).flatMap((rig) => {
    const base = rig.defaults;
    return [
      base,
      { ...base, hairstyle: 'long', accessories: ['chapeau', 'lunettes'] },
      { ...base, hairstyle: 'rase', clothing: 'armure', accessories: ['foulard', 'collier'] },
      { ...base, beard: 'barbe_longue', scar: 'joue', wrinkles: 'legeres', freckles: true },
      { ...base, ears: 'decollees', jaw: 'carre', eyes: 'bridés', accessories: ['cache_oeil'] },
    ];
  });

  it('rend des pixels à l’alpha binaire, aux seules couleurs que permettent les palettes', () => {
    const anchors = anchorsOf(full, palettes);
    const allowed = new Set<number>();
    full.tables.forEach((table, index) => {
      const lut = colorTable(full, index, palettes, anchors);
      for (const [role] of table.roles) {
        allowed.add(lut[role]);
        // L'ombre du bord du chapeau sur la peau.
        if (full.roles.skin.some(([low, high]) => role >= low && role <= high)) {
          const [r, g, b] = unpackRgb(lut[role]);
          const shadow = anchors.skin[full.hat.shadowSlot] ?? [0, 0, 0];
          for (const [, amount] of full.hat.shadow) {
            allowed.add(packRgb(...mix([r, g, b], shadow, amount)));
          }
        }
      }
    });
    // Le sous-peint du col : ombre de la peau, base mêlée de lumière, doublure du tissu.
    const { slots, mix: amounts } = full.underpainting;
    const skin = (slot: number) => anchors.skin[slot] ?? [0, 0, 0];
    allowed.add(packRgb(...skin(slots.shade)));
    for (const amount of amounts)
      allowed.add(packRgb(...mix(skin(slots.base), skin(slots.light), amount)));
    allowed.add(packRgb(...(anchors.cloth[slots.lining] ?? [0, 0, 0])));
    for (const config of samples) {
      const image = composePortrait(full, config, palettes);
      const strays = new Set<string>();
      for (let i = 0; i < image.length; i += 4) {
        const alpha = image[i + 3];
        expect(alpha === 0 || alpha === 255, `alpha ${String(alpha)}`).toBe(true);
        if (alpha === 0) continue;
        const pixel = packRgb(image[i] ?? 0, image[i + 1] ?? 0, image[i + 2] ?? 0);
        if (!allowed.has(pixel)) strays.add(String(i / 4));
      }
      expect([...strays], JSON.stringify(config)).toEqual([]);
    }
  });

  it('ne change que les rangées de la mâchoire quand la mâchoire change', () => {
    for (const name of ['adult', 'woman', 'youth']) {
      const rig = entryOf(full.rigs, name);
      if (rig === undefined) throw new Error(name);
      const shape = full.choices.jaw.find((option) => option !== rig.defaults.jaw) ?? '';
      const before = composePortrait(full, rig.defaults, palettes);
      const after = composePortrait(full, { ...rig.defaults, jaw: shape }, palettes);
      const rows = new Set<number>();
      for (let i = 0; i < before.length; i++)
        if (before[i] !== after[i]) rows.add(Math.floor(i / 256));
      expect(rows.size, name).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row >= rig.jaw.start && row <= rig.jaw.chin, `${name} rangée ${String(row)}`).toBe(
          true,
        );
      }
    }
  });

  it('tire au plus cinq taches par joue, dans leur zone, de deux tons, les mêmes pour une graine', () => {
    const rig = full.rigs.adult;
    const settings = full.details.freckles;
    // La zone de chaque joue : les points d'où se tirent ses taches (composer._details) ; le
    // masque de la tête efface celles qui tombent hors du visage, comme dans Python.
    const ey = Math.trunc((rig.eyes[0][1] + rig.eyes[1][1]) / 2);
    const zone = new Set<number>();
    for (const [ex] of rig.eyes) {
      for (let dx = settings.columns[0]; dx <= settings.columns[1]; dx++) {
        for (const dy of settings.rows) zone.add((ey + dy) * 64 + Math.trunc(ex) + dx);
      }
    }
    const freckles = (seed: number, options = {}) => {
      const config = { ...rig.defaults, freckles: true, seed };
      const probe = probePortrait(full, config, palettes, options);
      const details = probe.names.indexOf('details') + 1;
      const spots: number[] = [];
      for (let i = 0; i < probe.roles.length; i++) if (probe.groups[i] === details) spots.push(i);
      return { spots, roles: new Set(spots.map((i) => probe.roles[i])) };
    };
    const tones = new Set<number>();
    const sides = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const { spots, roles } = freckles(seed);
      expect(spots.every((i) => zone.has(i))).toBe(true);
      const left = spots.filter((i) => i % 64 < 32).length;
      expect(left).toBeLessThanOrEqual(settings.count);
      expect(spots.length - left).toBeLessThanOrEqual(settings.count);
      if (left > 0) sides.add(0);
      if (spots.length > left) sides.add(1);
      for (const role of roles) tones.add(role);
    }
    expect([...sides].sort()).toEqual([0, 1]);
    expect([...tones].sort()).toEqual([settings.deepRole, settings.shadeRole].sort());
    expect(freckles(42).spots).toEqual(freckles(42).spots);
    expect(freckles(42).spots).not.toEqual(freckles(43).spots);
    expect(freckles(42, { freckles: false }).spots).toEqual([]);
  });

  it('efface avec la coiffure du gabarit tous ses calques de cheveux, l’ombre de la frange comprise', () => {
    // Défaut 10 du premier tour : l'ombre de la frange du jeune (65_hair_shadow), hors des groupes
    // des cheveux, restait sous toute autre coiffure et se peignait par-dessus la mèche avant.
    const tried: string[] = [];
    for (const [name, rig] of Object.entries(full.rigs)) {
      const own = rig.parts
        .filter((part) => /hair|tuft|forehead/u.test(part.name))
        .map((part) => `_${part.name}`);
      for (const hairstyle of full.choices.hairstyle) {
        if (hairstyle === rig.defaults.hairstyle) continue;
        const probe = probePortrait(full, { ...rig.defaults, hairstyle }, palettes);
        const left = probe.layers.filter((layer) => own.some((part) => layer.name.endsWith(part)));
        expect(
          left.map((layer) => layer.name),
          `${name} ${hairstyle}`,
        ).toEqual([]);
        if (own.length > 0) tried.push(name);
      }
    }
    expect([...new Set(tried)].sort()).toEqual(['adult', 'toddler', 'woman', 'youth']);
  });

  it('sonde les mêmes pixels que le portrait, chacun avec son rôle et son groupe', () => {
    for (const config of samples) {
      const image = composePortrait(full, config, palettes);
      const probe = probePortrait(full, config, palettes);
      for (let i = 0; i < probe.roles.length; i++) {
        expect(probe.groups[i] !== 0, String(i)).toBe(image[i * 4 + 3] !== 0);
      }
    }
    const probe = probePortrait(full, samples[0] ?? adultConfig(), palettes);
    expect(probe.names).toContain('eyes');
    expect(probe.names).toContain('head');
  });

  it('nomme le trait qu’un gabarit n’a pas, et ne garde rien d’un atlas à l’autre', () => {
    const rig = full.rigs.adult;
    const { ronds: _ronds, ...eyes } = rig.features.eyes;
    const lacking = {
      ...full,
      rigs: { ...full.rigs, adult: { ...rig, features: { ...rig.features, eyes } } },
    };
    expect(() => composePortrait(lacking, { ...rig.defaults, eyes: 'ronds' }, palettes)).toThrow(
      /trait absent du gabarit adult : eyes ronds/,
    );
    // Requis 1 de la critique : deux atlas, les mêmes palettes, deux images.
    const red = {
      ...full,
      recipes: full.recipes.map(() => ({ op: 'literal', value: '#ff0000' }) as const),
    };
    const first = composePortrait(full, rig.defaults, palettes);
    expect(composePortrait(red, rig.defaults, palettes)).not.toEqual(first);
    expect(composePortrait(full, rig.defaults, palettes)).toEqual(first);
  });

  it('donne une même clé à deux configurations qui ne diffèrent que par une graine sans emploi', () => {
    // Facultatif 3 de la critique : la graine ne compte que si des taches sont tirées, c'est-à-dire
    // voulues par un gabarit qui n'en a pas de dessinées (la femme et le bébé ont les leurs).
    const tried: string[] = [];
    for (const [name, rig] of Object.entries(full.rigs)) {
      for (const freckles of [false, true]) {
        const one = { ...rig.defaults, freckles, seed: 1 };
        const two = { ...one, seed: 2 };
        const same = portraitKey(full, one) === portraitKey(full, two);
        const pixels = composePortrait(full, one, palettes);
        expect(composePortrait(full, two, palettes).every((v, i) => v === pixels[i])).toBe(same);
        expect(effectiveSeed(full, two)).toBe(same ? 0 : 2);
        if (!same) tried.push(name);
      }
    }
    expect(tried.sort()).toEqual(['adult', 'elder', 'youth']);
    // Ni l'ordre des accessoires ni un champ hors des choix ne changent la clé.
    const base = full.rigs.adult.defaults;
    const both = { ...base, accessories: ['chapeau', 'collier'] };
    const swapped = { ...base, accessories: ['collier', 'chapeau'] };
    expect(portraitKey(full, both)).toBe(portraitKey(full, swapped));
    expect(portraitKey(full, { ...base, nose: 'large' })).not.toBe(portraitKey(full, base));
  });

  it('distingue des taches voulues de leur absence, même à la graine nulle (relecture 2b.9, problème 2)', () => {
    // La femme et le bébé ont leurs taches dessinées : leur graine effective est nulle, et seul le
    // drapeau des taches sépare leurs clés. L'adulte, le vieux et le jeune les tirent : à la graine
    // 0, leur graine effective l'est aussi. Le bébé à son défaut n'en montre aucune.
    const differ: string[] = [];
    for (const [name, rig] of Object.entries(full.rigs)) {
      const plain = { ...rig.defaults, freckles: false, seed: 0 };
      const spotted = { ...plain, freckles: true };
      expect(effectiveSeed(full, spotted)).toBe(0);
      const pixels = composePortrait(full, plain, palettes);
      const same = composePortrait(full, spotted, palettes).every((v, i) => v === pixels[i]);
      // Des pixels différents, deux clés ; la clé du bébé, aux pixels égaux, les sépare aussi.
      if (!same) {
        expect(portraitKey(full, spotted), name).not.toBe(portraitKey(full, plain));
        differ.push(name);
      }
    }
    expect(differ.sort()).toEqual(['adult', 'elder', 'woman', 'youth']);
  });
});
