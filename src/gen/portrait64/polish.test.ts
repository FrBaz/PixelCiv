import { describe, expect, it } from 'vitest';
import type { Portrait64Rig } from '../../core/data/portrait64';
import { packRgb, PIXELS, SIZE } from './canvas';
import { enclosedHoles, HOLES, holeFill } from './polish';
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
    const filled = holeFill(atlas, rig, [head2, hair, cloth], lut);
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

  it('ne fait rien sans la règle des données : l’import fidèle rend l’image de Python', () => {
    const head = layer('head', SKIN, square(10, 10, 20, 20, [at(15, 15)]));
    const faithful = { ...atlas, holeFill: undefined } as unknown as PortraitAtlas;
    expect(holeFill(faithful, rig, [head], lut)).toBeNull();
  });
});
