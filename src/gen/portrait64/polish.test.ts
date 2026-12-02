import { describe, expect, it } from 'vitest';
import type { Portrait64Rig } from '../../core/data/portrait64';
import { packRgb, PIXELS, SIZE } from './canvas';
import { enclosedHoles, hairCleanup, HOLES, holeFill, skinInHair } from './polish';
import type { Layer, PortraitAtlas } from './types';

const SKIN = packRgb(200, 150, 120);
const HAIR = packRgb(80, 40, 30);
const CLOTH = packRgb(40, 60, 90);

/** Un calque d'une couleur sur les pixels donnés. */
function layer(group: string, colour: number, pixels: Iterable<number>): Layer {
  const image = new Uint32Array(PIXELS);
  for (const i of pixels) image[i] = colour;
  return { name: group, group, image };
}

/** Un carré plein, de (x0, y0) à (x1, y1), percé des pixels donnés. */
function square(x0: number, y0: number, x1: number, y1: number, holes: number[] = []): number[] {
  const out: number[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * SIZE + x;
      if (!holes.includes(i)) out.push(i);
    }
  }
  return out;
}

const at = (x: number, y: number) => y * SIZE + x;

const atlas = {
  groups: { skull: 'head' },
  holeFill: { face: ['head', 'ears'], hair: ['hair_front'], maxSize: 5, role: 107 },
} as unknown as PortraitAtlas;
const rig = { parts: [{ name: '20_head', group: 'head', layer: 0, table: 3 }] } as Portrait64Rig;
/** La table de couleurs : chaque rôle, la couleur de son rang ; la table 3 est celle du crâne. */
const lut = (table: number) => {
  const colours = new Uint32Array(256);
  for (let role = 1; role < 256; role++) colours[role] = packRgb(role, table, 7);
  return colours;
};

describe('perfectionnement de Portrait64 : trous des raccords', () => {
  it('trouve les trous enclos et les groupes qui les bordent, pas le fond relié au bord', () => {
    const head = layer('head', SKIN, square(10, 10, 20, 20, [at(15, 15)]));
    const hair = layer('hair_front', HAIR, square(30, 10, 34, 14, [at(32, 12)]));
    const holes = enclosedHoles([head, hair]);
    // Dans l'ordre des pixels de la toile, ligne par ligne.
    expect(holes.map(({ pixels }) => pixels)).toEqual([[at(32, 12)], [at(15, 15)]]);
    expect(holes.map(({ around }) => [...around])).toEqual([['hair_front'], ['head']]);
  });

  it('bouche du rôle des données un trou du visage, jamais un jour des cheveux ou de l’habit', () => {
    // Un trou de la tête, un trou entre la tête et une mèche, un trou que seuls les cheveux
    // bordent, un trou qui borde l'habit, et un trou trop grand.
    const big = square(14, 30, 16, 31);
    const head = layer(
      'head',
      SKIN,
      square(10, 10, 20, 34, [at(12, 12), at(18, 12), at(12, 24), ...big]),
    );
    const hair = layer('hair_front', HAIR, [
      ...square(18, 11, 19, 11),
      ...square(18, 13, 19, 13),
      ...square(19, 12, 19, 12),
      ...square(40, 10, 44, 14, [at(42, 12)]),
    ]);
    const cloth = layer('body', CLOTH, [at(12, 25)]);
    const head2 = { ...head, image: head.image.slice() };
    head2.image[at(12, 25)] = 0;
    const filled = holeFill(atlas, rig, [head2, hair, cloth], lut, () => undefined);
    expect(filled?.name).toBe(HOLES);
    const pixels: number[] = [];
    filled?.image.forEach((value, i) => {
      if (value !== 0) pixels.push(i);
    });
    // Le trou de la tête et celui du raccord de la mèche ; ni celui des cheveux, ni celui qui
    // borde l'habit, ni le grand.
    expect(pixels).toEqual([at(12, 12), at(18, 12)]);
    expect(filled?.image[at(12, 12)]).toBe(packRgb(107, 3, 7));
  });

  it('cherche les trous sans les accessoires et ne bouche jamais sur eux (défaut 1 du tour 3)', () => {
    // Un trou de deux pixels dans la tête, dont la boucle d'oreille couvre l'un et ferme l'autre.
    const head = layer('head', SKIN, square(10, 10, 20, 20, [at(15, 15), at(16, 15)]));
    const ring = layer('earrings', HAIR, [at(16, 15), at(17, 15)]);
    const ignoring = {
      ...atlas,
      holeFill: { face: ['head'], hair: [], maxSize: 5, role: 107, ignore: ['earrings'] },
    } as unknown as PortraitAtlas;
    const filled = holeFill(ignoring, rig, [head, ring], lut, () => undefined);
    // Bouché sous la boucle, non peint sur elle.
    expect(filled?.image[at(15, 15)]).toBe(packRgb(107, 3, 7));
    expect(filled?.image[at(16, 15)]).toBe(0);
    // Sans la liste, le trou que borde la boucle reste ouvert.
    const plain = { ...ignoring, holeFill: { ...ignoring.holeFill, ignore: undefined } };
    expect(holeFill(plain as PortraitAtlas, rig, [head, ring], lut, () => undefined)).toBeNull();
  });

  it('bouche le menton dans la capuche et les jours de l’habit, de l’ombre du tissu (défauts 2 et 7 du tour 3)', () => {
    const rules = {
      ...atlas,
      holeFill: {
        face: ['head'],
        hair: ['hair_front'],
        maxSize: 5,
        role: 107,
        chin: [
          { needs: [['neck'], ['head']], within: ['head', 'neck', 'body'], maxSize: 5 },
          {
            needs: [['body', 'collar'], ['head']],
            within: ['head', 'neck', 'collar', 'body'],
            maxSize: 5,
          },
        ],
        clothes: {
          needs: [['body', 'collar']],
          within: ['body', 'collar'],
          maxSize: 4,
          group: 'body',
          role: 162,
        },
      },
    } as unknown as PortraitAtlas;
    // La tête au-dessus de la capuche, un trou à leur raccord ; un jour dans la capuche ; un jour
    // trop grand ; un trou que borde aussi une mèche.
    const head = layer('head', SKIN, square(10, 10, 20, 19));
    const body = layer(
      'body',
      CLOTH,
      square(8, 20, 30, 30, [
        at(14, 20),
        ...square(24, 25, 26, 26),
        at(12, 27),
        at(27, 22),
        at(28, 22),
      ]),
    );
    const big = square(24, 25, 26, 26);
    const lock = layer('hair_front', HAIR, [at(26, 22), at(29, 22)]);
    const filled = holeFill(rules, rig, [head, body, lock], lut, (group) =>
      group === 'body' ? 9 : undefined,
    );
    expect(filled?.image[at(14, 20)]).toBe(packRgb(107, 3, 7));
    expect(filled?.image[at(12, 27)]).toBe(packRgb(162, 9, 7));
    for (const i of big) expect(filled?.image[i]).toBe(0);
    expect(filled?.image[at(27, 22)]).toBe(0);
  });

  it('bouche le raccord de la barbe où l’habit se montre, pas l’habit entre ses mèches (défaut 4 du tour 5)', () => {
    const rules = {
      ...atlas,
      holeFill: {
        face: ['head'],
        hair: [],
        maxSize: 5,
        role: 107,
        seeThrough: {
          groups: ['body'],
          needs: [['head'], ['moustache', 'beard']],
          within: ['head', 'moustache', 'beard', 'neck'],
          maxSize: 5,
        },
      },
    } as unknown as PortraitAtlas;
    // La capuche sous tout le portrait ; la tête, percée en (20, 15), la moustache à droite de ce
    // trou, le cou dessous ; une barbe percée en (40, 30), que la tête ne borde pas ; une tête
    // ouverte sur le dehors en (20, 30).
    const body = layer('body', CLOTH, square(0, 0, SIZE - 1, SIZE - 1));
    const head = layer('head', SKIN, [
      ...square(10, 10, 20, 20, [at(20, 15), at(20, 16)]),
      ...square(10, 28, 19, 32),
      at(20, 29),
      at(20, 31),
    ]);
    const moustache = layer('moustache', HAIR, [at(21, 15)]);
    const neck = layer('neck', SKIN, [at(20, 16)]);
    const beard = layer('beard', HAIR, square(38, 28, 42, 32, [at(40, 30)]));
    const layers = [body, head, moustache, neck, beard];
    const filled = holeFill(rules, rig, layers, lut, () => undefined);
    expect(filled?.image[at(20, 15)]).toBe(packRgb(107, 3, 7));
    expect(filled?.image[at(40, 30)]).toBe(0);
    expect(filled?.image[at(20, 30)]).toBe(0);
    // Sans la règle, la capuche reste au raccord.
    const plain = { ...rules, holeFill: { ...rules.holeFill, seeThrough: undefined } };
    expect(holeFill(plain as PortraitAtlas, rig, layers, lut, () => undefined)).toBeNull();
  });

  it('ne fait rien sans la règle des données : l’import fidèle rend l’image de Python', () => {
    const head = layer('head', SKIN, square(10, 10, 20, 20, [at(15, 15)]));
    const faithful = { ...atlas, holeFill: undefined } as unknown as PortraitAtlas;
    expect(holeFill(faithful, rig, [head], lut, () => undefined)).toBeNull();
  });
});

describe('perfectionnement de Portrait64 : cheveux', () => {
  const context = { sameHair: false, sameClothes: true, scanline: false, eyeRow: 30, mouthRow: 40 };
  const rule = {
    hair: ['hair_front'],
    joins: [],
    minSize: 3,
    belowEyes: { maxSize: 20 },
    foreignClothes: { maxSize: 24 },
  };

  it('ne coupe pas la mèche qui passe derrière un accessoire (défaut 1 du tour 3)', () => {
    // Une masse de cheveux, et une mèche de deux pixels que la boucle d'oreille sépare d'elle.
    const hair = layer('hair_front', HAIR, [
      ...square(10, 10, 20, 20),
      at(21, 21),
      at(22, 22),
      at(23, 23),
    ]);
    const ring = layer('earrings', SKIN, [at(21, 21)]);
    const cleaned = (ignore?: string[]) =>
      hairCleanup(
        { hairCleanup: { ...rule, ignore } } as unknown as PortraitAtlas,
        [hair, ring],
        context,
      );
    // Sans la liste, la boucle la coupe et la mèche s'efface ; avec elle, la mèche reste.
    expect(cleaned()[0]?.image[at(23, 23)]).toBe(0);
    expect(cleaned(['earrings'])[0]?.image[at(23, 23)]).toBe(HAIR);
  });

  it('rend aux cheveux le pixel d’oreille qu’ils cernent, jamais la tête (défaut 5 du tour 3)', () => {
    const DARK = packRgb(30, 20, 10);
    const head = layer('head', SKIN, square(30, 10, 40, 20));
    const ears = layer('ears', SKIN, [at(15, 15), at(0, 30)]);
    const hair = layer('hair_front', HAIR, [
      ...square(14, 14, 16, 16, [at(15, 15), at(14, 14)]),
      ...square(34, 14, 36, 16, [at(35, 15)]),
      at(0, 29),
      at(1, 29),
      at(1, 30),
      at(0, 31),
      at(1, 31),
    ]);
    hair.image[at(14, 14)] = DARK;
    const specks = { skinInHair: { groups: ['ears', 'neck'], hair: ['hair_front'] } };
    const out = skinInHair(specks as unknown as PortraitAtlas, [head, ears, hair]);
    // L'oreille cernée prend la couleur la plus fréquente de ses voisins ; la tête cernée et le
    // pixel du bord restent.
    expect(out[2]?.image[at(15, 15)]).toBe(HAIR);
    expect(out[2]?.image[at(35, 15)]).toBe(0);
    expect(out[2]?.image[at(0, 30)]).toBe(0);
    expect(skinInHair({} as PortraitAtlas, [head, ears, hair])).toEqual([head, ears, hair]);
  });
});
