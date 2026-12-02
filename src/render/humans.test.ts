import { describe, expect, it } from 'vitest';
import { loadGameData } from '../core/data';
import { BODY_KINDS, LOOK_BITS } from '../core/data/humans';
import { geneRoles } from '../core/data/people';
import { ACT_NONE, ACT_RUN, ACT_STRIKE } from '../core/protocol';
import { AGE_CODE, GREY_LEVELS } from '../core/visual';
import { KEPT, RECOLOR, roleParts } from '../gen/humans';
import {
  ANIMATION,
  animationFrame,
  ATLAS_ROLES,
  BODY_FEMALE,
  BODY_MALE,
  bodyKind,
  bodyOf,
  cadenceFrame,
  firstMotif,
  humanAtlas,
  humanPalette,
  LEVEL_ROWS,
  lookCode,
  lookParts,
  MOTIF_COUNT,
  POSE_FRAMES,
  poseOf,
  poseTable,
  recolorHuman,
  variantOf,
  type HumanLook,
} from './humans';
import {
  bannerFabric,
  cultureOutfit,
  fabricTones,
  hairTones,
  skinPaletteOf,
  wornFabric,
} from './looks';

const data = loadGameData();
const { appearance } = data;
const hairIds = (data.genetics.loci[geneRoles(data.genetics).loci.hair]?.alleles ?? []).map(
  (allele) => allele.id,
);
const atlas = humanAtlas;
const hex = (color: readonly number[] | undefined) =>
  color === undefined
    ? undefined
    : `#${color.map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Empreinte FNV-1a de 32 bits. */
function fnv(bytes: Iterable<number>, hash = 0x811c9dc5): number {
  for (const byte of bytes) hash = Math.imul(hash ^ (byte & 255), 0x01000193) >>> 0;
  return hash;
}

/** Motifs de l'atlas d'une sorte de corps et d'un niveau. */
function motifsOf(kind: (typeof BODY_KINDS)[number], level: number): number[] {
  const out: number[] = [];
  atlas.bodies.forEach((_, body) => {
    if (bodyKind(body) !== kind) return;
    for (let variant = 0; variant < 3; variant++) {
      atlas.animations.forEach((animation, a) => {
        const first = firstMotif(body, level, variant, a);
        if (first >= 0) for (let f = 0; f < animation.frames; f++) out.push(first + f);
      });
    }
  });
  return out;
}

describe('palettes des humains (ADR 0016, § 3)', () => {
  it('range l’apparence sur les bits que bornent les données, sans perte', () => {
    expect(appearance.skinPalettes.length).toBeLessThanOrEqual(2 ** LOOK_BITS.skin);
    expect(appearance.outfits.length).toBeLessThanOrEqual(2 ** LOOK_BITS.outfit);
    expect(hairIds.length).toBeLessThanOrEqual(2 ** LOOK_BITS.hair);
    expect(GREY_LEVELS).toBe(2 ** LOOK_BITS.grey);
    for (const look of [
      { skin: 0, hair: 0, grey: 0, outfit: 0, body: 'female' },
      { skin: 7, hair: 15, grey: 3, outfit: 15, body: 'baby' },
      { skin: 5, hair: 2, grey: 1, outfit: 7, body: 'child' },
    ] satisfies HumanLook[]) {
      expect(lookParts(lookCode(look))).toEqual(look);
    }
    expect(lookCode({ skin: 7, hair: 15, grey: 3, outfit: 15, body: 'baby' })).toBeLessThan(
      2 ** 15,
    );
  });

  it('ne donne à chaque rôle de l’atlas qu’une couleur des planches ou des données, de son rang', () => {
    // Les tons permis, par rang : les palettes de peau, les tissus, les cheveux et leurs gris.
    const ramps = [
      ...appearance.skinPalettes.map((palette) => palette.tones),
      ...appearance.fabrics.map((fabric) => fabric.tones),
      ...Object.values(appearance.hair).map(([a, b, c]) => [a, b, c, c]),
      ...Object.values(appearance.greyRamps).map(([a, b, c]) => [a, b, c, c]),
    ];
    const allowed = [0, 1, 2, 3].map((rank) => new Set(ramps.map((ramp) => ramp[rank])));
    // Les rôles que montrent les motifs de chaque sorte de corps, à tous les niveaux.
    const rolesOf = (kind: (typeof BODY_KINDS)[number]) => {
      const found = new Set<number>();
      LEVEL_ROWS.forEach((_, level) => {
        for (const motif of motifsOf(kind, level)) {
          const [x = 0, y = 0, width = 1, height = 1] = atlas.motifs.slice(
            motif * 6,
            motif * 6 + 4,
          );
          for (let row = 0; row < height; row++) {
            for (let column = 0; column < width; column++) {
              found.add(ATLAS_ROLES[(y + row) * atlas.width + x + column] ?? 0);
            }
          }
        }
      });
      return found;
    };
    const roleSets = Object.fromEntries(BODY_KINDS.map((kind) => [kind, rolesOf(kind)]));
    let checked = 0;
    for (let skin = 0; skin < appearance.skinPalettes.length; skin++) {
      for (let hair = 0; hair < hairIds.length; hair++) {
        for (let grey = 0; grey < GREY_LEVELS; grey++) {
          for (let outfit = 0; outfit < appearance.outfits.length; outfit++) {
            for (const body of BODY_KINDS) {
              const palette = humanPalette(appearance, hairIds, { skin, hair, grey, outfit, body });
              for (const role of roleSets[body] ?? []) {
                if (role === 0) continue;
                const color = hex(palette[role]);
                if (role < RECOLOR) {
                  expect(color).toBe(atlas.kept[role - KEPT]);
                  continue;
                }
                checked++;
                const { rank } = roleParts(role);
                if (!allowed[rank]?.has(color ?? '')) {
                  throw new Error(
                    `${String(role)} : ${String(color)} hors des tons de rang ${String(rank)}`,
                  );
                }
              }
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100_000);
  });

  it('prend au crâne les cheveux de l’allèle, gris puis blancs aux derniers crans', () => {
    const scalp = atlas.hairRegion;
    expect(atlas.regions[scalp]).toBe('scalp');
    const role = (rank: number) => RECOLOR + scalp * 8 + rank;
    for (let hair = 0; hair < hairIds.length; hair++) {
      const tones = [0, 1, 2, 3].map((grey) =>
        humanPalette(appearance, hairIds, { skin: 2, hair, grey, outfit: 0, body: 'male' }),
      );
      const ramp = appearance.hair[hairIds[hair] ?? ''] ?? [];
      expect(hex(tones[0][role(1)])).toBe(ramp[1]);
      expect(hex(tones[0][role(3)])).toBe(ramp[2]);
      // Premier cran : la lumière et la base passent au gris, l'ombre garde la couleur.
      expect(hex(tones[1][role(1)])).toBe(appearance.greyRamps.grey[1]);
      expect(hex(tones[1][role(2)])).toBe(ramp[2]);
      expect(hex(tones[2][role(2)])).toBe(appearance.greyRamps.grey[2]);
      expect(hex(tones[3][role(0)])).toBe(appearance.greyRamps.white[0]);
      expect(hairTones(appearance, hairIds[hair] ?? '', 3)?.[1]).toBe(
        appearance.greyRamps.white[1],
      );
    }
  });

  it('remplace sur une peau le tissu qui ne s’en détache pas par son tissu de rechange', () => {
    const dark = appearance.skinPalettes.findIndex((palette) => palette.id === 'dark');
    const leather = appearance.fabrics.find((fabric) => fabric.id === 'leather');
    const spare = appearance.fabrics.find((fabric) => fabric.id === leather?.onSkin?.dark);
    expect(spare).toBeDefined();
    expect(fabricTones(appearance, 'leather', dark)).toEqual(spare?.tones);
    expect(fabricTones(appearance, 'leather', 0)).toEqual(leather?.tones);
  });

  it('remplace aux cheveux gris le tissu dont ils ne se détacheraient pas (défaut 18)', () => {
    // Le gris et le blanc de l'auteur sont presque le lin : à partir du cran 2, le lin prend son
    // rechange des cheveux gris (onGrey), puis le rechange de ce tissu sur la peau.
    const linen = appearance.fabrics.find((fabric) => fabric.id === 'linen');
    const rule = linen?.onGrey;
    expect(rule).toBeDefined();
    const medium = appearance.skinPalettes.findIndex((palette) => palette.id === 'medium');
    const dark = appearance.skinPalettes.findIndex((palette) => palette.id === 'dark');
    expect(wornFabric(appearance, 'linen', dark, 0)).toBe('linen');
    expect(wornFabric(appearance, 'linen', dark, 1)).toBe('linen');
    expect(wornFabric(appearance, 'linen', dark, 2)).toBe(rule?.fabric);
    // Le cuir porté en lin sur une peau moyenne : aux cheveux gris, le rechange du lin, puis le
    // sien sur cette peau.
    const spare = appearance.fabrics.find((fabric) => fabric.id === rule?.fabric);
    const expected = spare?.onSkin?.medium ?? rule?.fabric;
    expect(wornFabric(appearance, 'leather', medium, 3)).toBe(expected);
    expect(fabricTones(appearance, 'leather', medium, 3)).toEqual(
      appearance.fabrics.find((fabric) => fabric.id === expected)?.tones,
    );
  });

  it('remplace pour des cheveux le tissu dont ils ne se détacheraient pas (défaut 4 du tour 4)', () => {
    // Les cheveux bruns se fondaient dans le cuir du pagne : le cuir a un rechange pour eux
    // (onHair), à son tour remplacé sur la peau, puis aux cheveux gris. Les autres allèles et les
    // peaux où le cuir a déjà son rechange n'y changent rien ; la carte, la fiche et la bannière
    // portent le même tissu.
    const index = (id: string) => appearance.skinPalettes.findIndex((palette) => palette.id === id);
    const leather = appearance.fabrics.find((fabric) => fabric.id === 'leather');
    const spare = leather?.onHair?.brown;
    expect(spare).toBe('linen');
    const linen = appearance.fabrics.find((fabric) => fabric.id === spare);
    for (const skin of ['xlight', 'light', 'xdark']) {
      const expected = linen?.onSkin?.[skin] ?? 'linen';
      expect(wornFabric(appearance, 'leather', index(skin), 0, 'brown'), skin).toBe(expected);
      expect(wornFabric(appearance, 'leather', index(skin), 0, 'black'), skin).toBe('leather');
      expect(wornFabric(appearance, 'leather', index(skin), 0), skin).toBe('leather');
      expect(fabricTones(appearance, 'leather', index(skin), 0, 'brown')).toEqual(
        appearance.fabrics.find((fabric) => fabric.id === expected)?.tones,
      );
    }
    expect(wornFabric(appearance, 'leather', index('medium'), 0, 'brown')).toBe('linen');
    // Tant que les cheveux montrent un ton de leur allèle : au cran 1, non aux crans 2 et 3, où
    // le grisonnement les prend tous (le gris se détache du cuir).
    expect(wornFabric(appearance, 'leather', index('light'), 1, 'brown')).toBe(
      linen?.onSkin?.light,
    );
    expect(wornFabric(appearance, 'leather', index('light'), 2, 'brown')).toBe('leather');
    expect(wornFabric(appearance, 'leather', index('light'), 3, 'brown')).toBe('leather');
    expect(wornFabric(appearance, 'leather', index('dark'), 3, 'brown')).toBe(
      wornFabric(appearance, 'linen', index('dark'), 3),
    );
    // La bannière d'un groupe en pagne, surtout bruns sur peau claire : le rechange du lin ; surtout
    // noirs : le cuir.
    const loincloth = appearance.cultureOutfits.indexOf('loincloth') + 1;
    const light = appearance.skinPalettes[index('light')]?.upTo ?? 0;
    const brown = [
      { skin: light, hair: 'brown' },
      { skin: light, hair: 'brown' },
      { skin: light, hair: 'black' },
    ];
    expect(bannerFabric(appearance, loincloth, brown)).toBe(linen?.onSkin?.light);
    expect(
      bannerFabric(appearance, loincloth, [
        { skin: light, hair: 'black' },
        { skin: light, hair: 'black' },
        { skin: light, hair: 'brown' },
      ]),
    ).toBe('leather');
    // Le pagne de la carte et le tissu du portrait, aux cheveux bruns sur peau claire.
    const palette = humanPalette(appearance, hairIds, {
      skin: index('light'),
      hair: hairIds.indexOf('brown'),
      grey: 0,
      outfit: appearance.outfits.findIndex((outfit) => outfit.id === 'loincloth'),
      body: 'male',
    });
    const navy = appearance.fabrics.find((fabric) => fabric.id === linen?.onSkin?.light)?.tones;
    const shown = new Set(palette.map((color) => hex(color)));
    expect(navy?.every((tone) => shown.has(tone))).toBe(true);
    expect(leather?.tones.some((tone) => shown.has(tone))).toBe(false);
  });

  it('donne à la bannière d’un groupe le tissu que porte le plus grand nombre de ses membres, rechange compris', () => {
    const tunic = appearance.cultureOutfits.indexOf('tunic') + 1;
    const loincloth = appearance.cultureOutfits.indexOf('loincloth') + 1;
    // Un code de teint de chaque palette de peau : le dernier qu'elle prend.
    const skin = (id: string) =>
      appearance.skinPalettes.find((palette) => palette.id === id)?.upTo ?? -1;
    // Des membres sans cheveux connus : seul le teint compte.
    const members = (...skins: number[]) => skins.map((code) => ({ skin: code }));
    const linen = appearance.fabrics.find((fabric) => fabric.id === 'linen');
    const leather = appearance.fabrics.find((fabric) => fabric.id === 'leather');
    expect(linen?.onSkin?.light).toBeDefined();
    expect(linen?.onSkin?.xlight).toBe(linen?.onSkin?.light);
    expect(leather?.onSkin?.medium).toBeDefined();
    // Une tunique de lin portée surtout par des peaux claires : le lin y prend son rechange.
    expect(
      bannerFabric(appearance, tunic, members(skin('light'), skin('light'), skin('medium'))),
    ).toBe(linen?.onSkin?.light);
    // Surtout par des peaux medium : le lin reste le lin. Le pagne de cuir y prend le lin.
    const mostlyMedium = members(skin('medium'), skin('light'), skin('medium'));
    expect(bannerFabric(appearance, tunic, mostlyMedium)).toBe('linen');
    expect(bannerFabric(appearance, loincloth, mostlyMedium)).toBe(leather?.onSkin?.medium);
    // Le tissu le plus porté, et non celui de la palette la plus nombreuse : deux peaux très
    // claires (marine) contre une medium et une olive (lin), le lin l'emporte.
    expect(
      bannerFabric(
        appearance,
        tunic,
        members(skin('xlight'), skin('xlight'), skin('medium'), skin('olive')),
      ),
    ).toBe('linen');
    // Sans membre, et à égalité, le tissu de la culture.
    expect(bannerFabric(appearance, tunic, [])).toBe('linen');
    expect(bannerFabric(appearance, tunic, members(skin('light'), skin('medium')))).toBe('linen');
    // Un seul membre : le tissu de la pièce que porte la femme, sur sa peau, rechange compris.
    for (let palette = 0; palette < appearance.skinPalettes.length; palette++) {
      const code = appearance.skinPalettes[palette]?.upTo ?? 0;
      expect(skinPaletteOf(appearance, code)).toBe(palette);
      for (let culture = 1; culture <= appearance.cultureOutfits.length; culture++) {
        const piece = appearance.outfits[cultureOutfit(appearance, culture)]?.female[0];
        const worn = appearance.fabrics.find(
          (fabric) => fabric.id === bannerFabric(appearance, culture, members(code)),
        );
        expect(worn?.tones).toEqual(fabricTones(appearance, piece.fabric, palette));
      }
    }
  });

  it('garde l’empreinte des planches habillées, à chaque niveau, adultes, enfants et nourrisson', () => {
    // Une apparence par tenue : teint medium, cheveux châtains, sans gris. Toute retouche d'une
    // grille, d'une réduction, d'une tenue ou d'une palette change ces empreintes.
    const medium = appearance.skinPalettes.findIndex((palette) => palette.id === 'medium');
    const brown = hairIds.indexOf('brown');
    const prints: Record<string, string> = {};
    appearance.outfits.forEach((outfit, index) => {
      for (const body of BODY_KINDS) {
        const palette = humanPalette(appearance, hairIds, {
          skin: medium,
          hair: brown,
          grey: 0,
          outfit: index,
          body,
        });
        const levels = LEVEL_ROWS.map((_, level) => {
          let hash = 0x811c9dc5;
          for (const motif of motifsOf(body, level)) hash = fnv(recolorHuman(motif, palette), hash);
          return hash.toString(16).padStart(8, '0');
        });
        prints[`${outfit.id} ${body}`] = levels.join(' ');
      }
    });
    expect(prints).toEqual({
      'dyed baby': '7547a84e 7ccfb17d 631fdd2c 96d6c451 6619a821',
      'dyed child': 'a6dfb813 a52abda0 92ce3336 615e5a5c 5a341efc',
      'dyed female': 'b84ab164 765c0c86 04385ef0 13b478e2 e723827b',
      'dyed male': 'b3a9b361 38e190f3 f235f850 e013373c 7317d210',
      'furs baby': 'e3e9c9cd 47aa69d8 0fa6f9ec c23d1cf5 7f6b0921',
      'furs child': 'dba02f2a e87f7f21 8a3119e1 fe4a246d 3be7a0c1',
      'furs female': '09b7d9fe 8818da23 457e4015 b099e24a c74ced43',
      'furs male': '6850a1a1 10af310b 515e749d bfc968c7 8b768fb4',
      'loincloth baby': '3c407d7c c53ab689 648e00aa d028d266 8005aa72',
      'loincloth child': '226ef0c8 8fb7e872 3a8ab190 add20050 04416cfc',
      'loincloth female': 'a0d968d1 7c7701a0 1e04ce1e 1185fdc9 d1912eef',
      'loincloth male': '9e51c9e9 af1b1752 d52577a5 0cdf1a67 9ca71188',
      'mantle baby': 'adea5b55 18551634 f3818afd 00042f49 1af40d85',
      'mantle child': '9eb9347b 49c01eae f1ef1a4f c6ed3473 6510e61c',
      'mantle female': '999df6b6 f81fc134 4c7b0567 37abb7dd af2719ca',
      'mantle male': '53cc7a10 dd6d3758 5e6965bc bc8b5c28 4e07656f',
      'robe baby': 'b8105cc4 e08cc69f 7b68ad44 f264cb0d 5187e4ad',
      'robe child': '8caf71bd adff5ae1 77c706ea 1e66a8b4 af794cf5',
      'robe female': 'f49389c7 3dd3ce1b d91d69d9 8cb84387 14572b8e',
      'robe male': 'a21a0e0e 51d7c224 68b7c950 ca59d8d7 2dd7c6cd',
      'sash baby': '40dea247 a972a9f6 67f611cb 1060b3fd ec0aeb61',
      'sash child': '9bbded75 5f2526c9 85bcd253 675f1565 9307541d',
      'sash female': '059d061b 150c5f5d e1fca95f 81069e5a a47ca43b',
      'sash male': 'c9075d2e 586a477f ec567e5c f8b052ee 592f19bf',
      'tunic baby': '4e720799 845ea041 59e95cdd 1c218881 d2090ead',
      'tunic child': '934b0a3b eb774b0d 8d96d366 bba7ea6e d7fb0314',
      'tunic female': '2690b57f 2390f97c 07e7429a 407c7079 66d55dda',
      'tunic male': '2e23b759 c785aa2c 355eb0e9 dd1b2034 87193063',
      'wrap baby': 'e6c47f4c 8fb756fe 9275b262 7b9ae642 cf1a9682',
      'wrap child': 'dfcd3dac ca2fff8f 25bc3aa8 d926b8c7 206022a4',
      'wrap female': '6120e1dc f9b82813 7c9a4853 f6ab7e58 8f02c58e',
      'wrap male': '591df8c4 a89b5301 639e3464 53c336d6 7681eedb',
    });
  });
});

describe('corps, variantes et animations (ADR 0016, § 5, § 6)', () => {
  it('prend le corps de son sexe pour l’adulte et l’aîné, la taille d’enfant la plus proche, le nourrisson', () => {
    expect(bodyOf(0, AGE_CODE.adult, 1)).toBe(BODY_FEMALE);
    expect(bodyOf(1, AGE_CODE.elder, 1)).toBe(BODY_MALE);
    const children = atlas.kinds.flatMap((kind, index) => (kind === 'child' ? [index] : []));
    expect(children).toHaveLength(3);
    expect(bodyOf(0, AGE_CODE.child, 0.55)).toBe(children[0]);
    expect(bodyOf(1, AGE_CODE.child, 0.9)).toBe(children[2]);
    expect(bodyKind(bodyOf(0, AGE_CODE.baby, 0.3))).toBe('baby');
  });

  it('choisit la variante d’un adulte la plus proche de sa stature, au niveau de la vue', () => {
    for (let level = 1; level < LEVEL_ROWS.length; level++) {
      expect(variantOf(BODY_MALE, level, 1)).toBe(1);
      expect(variantOf(BODY_MALE, level, 0.85)).toBe(0);
      expect(variantOf(BODY_FEMALE, level, 1.15)).toBe(2);
    }
    expect(variantOf(BODY_MALE, 0, 1.2)).toBe(0);
    const child = atlas.kinds.indexOf('child');
    expect(variantOf(child, 2, 1.2)).toBe(0);
  });

  it('donne à chaque stature d’adulte l’arrondi borné de sa hauteur à chaque niveau, croissant avec elle', () => {
    // Toutes les statures d'adulte, en 1/128 de case, de 82 à 110 : à chaque niveau, la variante
    // est l'écart arrondi de sa hauteur à celle de la référence, borné aux variantes rangées, et
    // ne décroît jamais quand la stature croît. D'un niveau à l'autre, elle peut changer d'un cran
    // (92 : moyen à ×1,5, grand à ×4) : c'est l'arrondi de chaque résolution (ADR 0016, § 7).
    const reference = data.species.entries.at(0)?.display.stature;
    expect(reference).toBeDefined();
    let changes = 0;
    for (const body of [BODY_FEMALE, BODY_MALE]) {
      for (let level = 1; level < LEVEL_ROWS.length; level++) {
        const info = atlas.levels[level];
        let previous = -1;
        for (let stature = 82; stature <= 110; stature++) {
          const ratio = stature / 128 / (reference ?? 1);
          const variant = variantOf(body, level, ratio);
          const offsets = info.variants;
          const wanted = Math.round(ratio * info.rows) - info.rows;
          const bounded = Math.min(Math.max(wanted, offsets[0] ?? 0), offsets.at(-1) ?? 0);
          expect(offsets[variant], `${String(stature)}, niveau ${String(level)}`).toBe(bounded);
          expect(variant).toBeGreaterThanOrEqual(previous);
          previous = variant;
          if (level > 1 && variant !== variantOf(body, 1, ratio)) changes++;
        }
      }
    }
    // Des statures changent de variante d'un niveau à l'autre : le test les couvre.
    expect(changes).toBeGreaterThan(0);
  });

  it('tire l’image d’une animation de l’horloge de la marche : pure, déphasée, figée quand l’horloge l’est', () => {
    const walk = ANIMATION.walk ?? -1;
    const idle = ANIMATION.idle ?? -1;
    // La marche : huit images en deux pas.
    const frames = Array.from({ length: 8 }, (_, i) => animationFrame(walk, i * 105, 420, 0));
    expect(frames).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(animationFrame(walk, 840, 420, 0)).toBe(0);
    // Même horloge, même phase : même image, autant de fois qu'on la demande.
    expect(animationFrame(walk, 1234, 420, 0.3)).toBe(animationFrame(walk, 1234, 420, 0.3));
    expect(animationFrame(walk, 0, 420, 0.5)).toBe(4);
    // Le repos : une image toutes les 260 ms, quelle que soit la vitesse.
    expect(animationFrame(idle, 520, 200, 0)).toBe(animationFrame(idle, 520, 420, 0));
    // Une animation sans boucle s'arrête sur sa dernière image.
    const death = { frames: 10, frameMs: 120, loop: false };
    expect(cadenceFrame(death, 120 * 25, 420, 0)).toBe(9);
    expect(cadenceFrame(death, -50, 420, 0)).toBe(0);
  });

  it('range un motif par image, chaque animation de chaque corps à chaque niveau', () => {
    // Le nourrisson n'a que les animations des gestes de sa mère (data/humans.json, young).
    const young = new Map(data.humans.animations.map((a) => [a.id, a.young as readonly string[]]));
    for (let body = 0; body < atlas.bodies.length; body++) {
      const kind = bodyKind(body);
      LEVEL_ROWS.forEach((_, level) => {
        atlas.animations.forEach((animation, a) => {
          const ranged =
            kind === 'female' || kind === 'male' || young.get(animation.id)?.includes(kind);
          if (ranged) expect(firstMotif(body, level, 0, a)).toBeGreaterThanOrEqual(0);
          else expect(firstMotif(body, level, 0, a)).toBe(-1);
        });
      });
    }
    expect(MOTIF_COUNT).toBe(atlas.motifs.length / 6);
    expect(cultureOutfit(appearance, 1)).toBe(0);
    expect(cultureOutfit(appearance, appearance.cultureOutfits.length + 1)).toBe(0);
    expect(skinPaletteOf(appearance, 15)).toBe(appearance.skinPalettes.length - 1);
  });
});

describe('poses des activités (ADR 0022, § 1, § 2)', () => {
  const file = data.activities;
  const table = poseTable(file);
  const rank = (id: string) => file.activities.findIndex((activity) => activity.id === id);
  const at = (act: number, moving: boolean, clockMs: number, phase = 0) =>
    poseOf(table, act, moving, clockMs, 420, phase);
  /** Une pose lue : son animation et le rang de son image dans la planche. */
  const named = (pose: number) => {
    const animation = atlas.animations.at(Math.floor(pose / POSE_FRAMES));
    return `${animation?.id ?? '?'} ${String(animation?.ranks[pose % POSE_FRAMES] ?? -1)}`;
  };
  const periodOf = (id: string) => table.period[table.gesture[rank(id)] ?? -1] ?? 0;
  const walk = ANIMATION.walk ?? -1;
  const run = ANIMATION.run ?? -1;
  const idle = ANIMATION.idle ?? -1;

  it('marche sur une étape, et court si l’octet le dit, quelle que soit l’activité', () => {
    for (let act = 0; act < file.activities.length; act++) {
      for (const clock of [0, 105, 777, 4321]) {
        const walking = walk * POSE_FRAMES + animationFrame(walk, clock, 420, 0.4);
        const running = run * POSE_FRAMES + animationFrame(run, clock, 420, 0.4);
        expect(at(act, true, clock, 0.4)).toBe(walking);
        expect(at(act | ACT_RUN, true, clock, 0.4)).toBe(running);
        expect(at(act | ACT_RUN | ACT_STRIKE, true, clock, 0.4)).toBe(running);
      }
    }
    expect(at(ACT_NONE, true, 210)).toBe(walk * POSE_FRAMES + animationFrame(walk, 210, 420, 0));
  });

  it('montre à l’arrêt chaque geste aux instants voulus de son cycle, sur les images de la planche', () => {
    // Les périodes du tableau de l'ADR 0022 (§ 2), en millisecondes.
    expect(
      ['rest', 'gather', 'hunt', 'fish', 'water', 'play', 'follow'].map((id) => periodOf(id)),
    ).toEqual([1300, 3860, 3500, 2700, 1040, 3060, 1300]);
    const cycle = (id: string, times: number[]) =>
      times.map((clock) => named(at(rank(id), false, clock)));
    // La cueillette : à genoux (la mort, 2-3-4-3, à 320 ms), deux fois, puis debout.
    expect(cycle('gather', [0, 320, 640, 960, 1280, 2559, 2560, 2820, 3859, 3860])).toEqual([
      'death 2',
      'death 3',
      'death 4',
      'death 3',
      'death 2',
      'death 3',
      'idle 0',
      'idle 1',
      'idle 4',
      'death 2',
    ]);
    // La chasse, à l'affût : debout, puis le bras levé (le lancer, 1-2-3), tenu, et rabaissé.
    expect(cycle('hunt', [0, 1299, 1300, 1560, 1820, 2979, 2980, 3240, 3500])).toEqual([
      'idle 0',
      'idle 4',
      'throw 1',
      'throw 2',
      'throw 3',
      'throw 3',
      'throw 2',
      'throw 1',
      'idle 0',
    ]);
    // La pêche : à genoux 1,8 s, puis le lancer entier ; l'eau : à genoux, 2 et 3.
    expect(cycle('fish', [0, 1799, 1800, 2550, 2699])).toEqual([
      'death 3',
      'death 3',
      'throw 0',
      'throw 5',
      'throw 5',
    ]);
    expect(cycle('water', [0, 519, 520, 1039, 1040])).toEqual([
      'death 2',
      'death 2',
      'death 3',
      'death 3',
      'death 2',
    ]);
    // Le jeu : saut, chute, saut, chute, à 110 ms, puis le repos.
    expect(cycle('play', [0, 330, 440, 880, 1320, 1759, 1760, 3059])).toEqual([
      'jump 0',
      'jump 3',
      'fall 0',
      'jump 0',
      'fall 0',
      'fall 3',
      'idle 0',
      'idle 4',
    ]);
  });

  it('montre au repos et au suivi du groupe l’image du repos de 2b.5, à toute horloge et toute phase', () => {
    for (const id of ['rest', 'follow']) {
      for (const phase of [0, 0.13, 0.5, 0.99]) {
        for (let clock = -1000; clock < 6000; clock += 37) {
          expect(at(rank(id), false, clock, phase)).toBe(
            idle * POSE_FRAMES + animationFrame(idle, clock, 420, phase),
          );
        }
      }
    }
  });

  it('frappe le jour du coup, avec ou sans la charge du lendemain, puis revient à l’affût', () => {
    const hunt = rank('hunt');
    // L'étape d'arrêt du coup : le lancer entier, à 150 ms, une fois par cycle ; de même quand
    // elle porte la course de la charge qui partira le lendemain (relecture de 2b.8, problème 2).
    for (const act of [hunt | ACT_STRIKE, hunt | ACT_STRIKE | ACT_RUN]) {
      expect(
        [0, 150, 300, 450, 600, 750, 900].map((clock) => named(at(act, false, clock))),
      ).toEqual(['throw 0', 'throw 1', 'throw 2', 'throw 3', 'throw 4', 'throw 5', 'throw 0']);
    }
    // En chemin, la charge court ; au bout de la charge (la course, sans le coup), l'affût.
    expect(Math.floor(at(hunt | ACT_STRIKE | ACT_RUN, true, 0) / POSE_FRAMES)).toBe(
      Math.floor(at(hunt | ACT_RUN, true, 0) / POSE_FRAMES),
    );
    for (const clock of [0, 1500, 2100, 3300]) {
      expect(at(hunt | ACT_RUN, false, clock)).toBe(at(hunt, false, clock));
    }
    // Une activité sans geste du coup garde le sien.
    expect(at(rank('gather') | ACT_STRIKE, false, 700)).toBe(at(rank('gather'), false, 700));
  });

  it('décale le cycle par la phase, et donne la même image à la même horloge, figée en pause', () => {
    for (let act = 0; act < file.activities.length; act++) {
      const period = table.period[table.gesture[act] ?? -1] ?? 0;
      for (const clock of [0, 333, 2500, 99_999]) {
        expect(at(act, false, clock, 0.3)).toBe(at(act, false, clock + 0.3 * period, 0));
        // En pause, l'horloge ne bouge pas : mille fois la même image.
        const pose = at(act, false, clock, 0.7);
        for (let again = 0; again < 1000; again++) expect(at(act, false, clock, 0.7)).toBe(pose);
      }
    }
    // Deux individus de phases différentes ne font pas le même geste au même instant.
    const phases = Array.from({ length: 20 }, (_, i) => i / 20);
    expect(new Set(phases.map((phase) => at(rank('gather'), false, 1000, phase))).size).toBe(8);
  });

  it('prend le repos sans activité, pour une activité inconnue ou dont le geste manque à l’atlas', () => {
    for (const act of [ACT_NONE, ACT_NONE | ACT_STRIKE, 14]) {
      for (const clock of [0, 400, 1234]) {
        expect(at(act, false, clock, 0.2)).toBe(
          idle * POSE_FRAMES + animationFrame(idle, clock, 420, 0.2),
        );
      }
    }
    // Un geste fait d'une animation que l'atlas ne range pas : le repos.
    const absent = poseTable({
      ...file,
      gestures: file.gestures.map((gesture) =>
        gesture.id === 'gather'
          ? { ...gesture, segments: [{ animation: 'swim', repeat: 1 }] }
          : gesture,
      ),
    });
    expect(poseOf(absent, rank('gather'), false, 500, 420, 0)).toBe(
      idle * POSE_FRAMES + animationFrame(idle, 500, 420, 0),
    );
    expect(poseOf(absent, rank('fish'), false, 500, 420, 0)).toBe(at(rank('fish'), false, 500));
  });
});
