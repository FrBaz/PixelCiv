import { describe, expect, it } from 'vitest';
import portrait64Raw from '../../../data/portrait64.json?raw';
import { Portrait64Schema, type Recipe } from '../../core/data/portrait64';
import { atlasFromLayers } from './atlas';
import { alphaOf, unpackRgb } from './canvas';
import { anchorsOf, colorTable, evaluateRecipe, irisColors, parseColor } from './recipes';
import type { Portrait64Meta, Portrait64Palettes, Rgb } from './types';

const {
  source: _source,
  layers: _layers,
  ...meta
} = Portrait64Schema.parse(JSON.parse(portrait64Raw));
const atlas = atlasFromLayers(meta, []);

/** Les palettes de l'auteur pour la peau claire, les cheveux châtains, la forêt et les yeux verts. */
const palettes: Portrait64Palettes = {
  skin: ['#f2c3a5', '#dfa080', '#c97960', '#ffe0ca'].map(parseColor),
  hair: ['#74402d', '#55291f', '#381a17'].map(parseColor),
  cloth: ['#647752', '#42543b', '#293a30', '#8d9d70'].map(parseColor),
  eye: { iris: parseColor('#6e8153'), dark: parseColor('#354733') },
};
const anchors = anchorsOf(atlas, palettes);
const rgbOf = (lut: Uint32Array, role: number): Rgb => unpackRgb(lut[role] ?? 0);

describe('recettes de Portrait64 (runtime.evaluate_recipe)', () => {
  const anchor = (slot: number): Recipe => ({ op: 'anchor', material: 'skin', slot });

  it('rend l’ancre, la couleur écrite, et le contour des données', () => {
    expect(evaluateRecipe(anchor(2), anchors)).toEqual([0xc9, 0x79, 0x60]);
    expect(evaluateRecipe({ op: 'literal', value: '#0a0b0c' }, anchors)).toEqual([10, 11, 12]);
    expect(evaluateRecipe({ op: 'anchor', material: 'outline', slot: 0 }, anchors)).toEqual(
      parseColor(meta.outline),
    );
  });

  it('arrondit au pair et borne l’échelle, arrondit au pair le mélange', () => {
    const odd = { skin: [[10, 14, 200] as Rgb], hair: [], cloth: [], outline: [[0, 5, 7] as Rgb] };
    // 10 × 0,25 = 2,5 → 2 ; 14 × 0,25 = 3,5 → 4 ; 200 × 0,25 = 50.
    expect(evaluateRecipe({ op: 'scale', factor: 0.25, value: anchor(0) }, odd as never)).toEqual([
      2, 4, 50,
    ]);
    // 200 × 1,5 = 300, borné à 255.
    expect(evaluateRecipe({ op: 'scale', factor: 1.5, value: anchor(0) }, odd as never)[2]).toBe(
      255,
    );
    // (0 + 5) / 2 = 2,5 → 2 ; (0 + 7) / 2 = 3,5 → 4.
    const mix: Recipe = {
      op: 'mix',
      amount: 0.5,
      a: { op: 'literal', value: '#000000' },
      b: { op: 'anchor', material: 'outline', slot: 0 },
    };
    expect(evaluateRecipe(mix, odd as never)).toEqual([0, 2, 4]);
  });

  it('refuse des palettes au mauvais nombre d’ancres ou aux canaux faux', () => {
    expect(() => anchorsOf(atlas, { ...palettes, skin: palettes.skin.slice(0, 3) })).toThrow(
      /palette skin : 4 ancres attendues, 3 reçues/,
    );
    expect(() => anchorsOf(atlas, { ...palettes, hair: [...palettes.hair, [0, 0, 0]] })).toThrow(
      /palette hair/,
    );
    const bad: Rgb = [256, 0, 0];
    expect(() => anchorsOf(atlas, { ...palettes, cloth: [bad, bad, bad, bad] })).toThrow(
      /couleur invalide/,
    );
    expect(() => anchorsOf(atlas, { ...palettes, eye: { iris: [1.5, 0, 0], dark: bad } })).toThrow(
      /couleur invalide/,
    );
  });
});

describe('tables de couleurs (runtime.role_table)', () => {
  it('colore chaque rôle déclaré, et lui seul', () => {
    const table = meta.tables.at(0);
    if (table === undefined) throw new Error('table 0 absente');
    const lut = colorTable(atlas, 0, palettes, anchors);
    const declared = new Set(table.roles.map(([role]) => role));
    for (let role = 0; role < 256; role++) {
      expect(alphaOf(lut[role] ?? 0), String(role)).toBe(declared.has(role) ? 255 : 0);
    }
    // Le rôle 1 est le contour, les rôles 10 à 13 les ancres de la peau.
    expect(rgbOf(lut, 1)).toEqual(parseColor(meta.outline));
    expect([10, 11, 12, 13].map((role) => rgbOf(lut, role))).toEqual(palettes.skin);
  });

  it('garde les tons d’iris écrits quand les yeux sont ceux du témoin de la table', () => {
    // Table 1 : témoin vert, iris écrit #7e8b4b, différent de l'ancre verte #6e8153.
    expect(irisColors(atlas, 1, palettes.eye)).toBeNull();
    const lut = colorTable(atlas, 1, palettes, anchors);
    expect(rgbOf(lut, 44)).toEqual(parseColor('#7e8b4b'));
  });

  it('pose l’iris des palettes, et l’iris clair à son écart écrit, pour d’autres yeux', () => {
    const blue = { iris: parseColor('#709caf'), dark: parseColor('#354f6b') };
    const lut = colorTable(atlas, 1, { ...palettes, eye: blue });
    expect(rgbOf(lut, 44)).toEqual(blue.iris);
    expect(rgbOf(lut, 45)).toEqual(blue.dark);
    // Iris clair : iris + (#939f69 − #7e8b4b), borné à 0..255.
    expect(rgbOf(lut, 46)).toEqual([0x70 + 0x93 - 0x7e, 0x9c + 0x9f - 0x8b, 0xaf + 0x69 - 0x4b]);
    const bright = { iris: [250, 250, 250] as Rgb, dark: blue.dark };
    expect(rgbOf(colorTable(atlas, 1, { ...palettes, eye: bright }), 46)).toEqual([255, 255, 255]);
    // Une table sans rôle 46 n'en reçoit pas.
    expect(alphaOf(colorTable(atlas, 5, { ...palettes, eye: blue })[46])).toBe(0);
  });

  it('mêle l’iris au reflet quand la table n’écrit pas ses tons d’iris', () => {
    const tables = meta.tables.map((table, index) =>
      index === 0 ? { ...table, irisLight: null } : table,
    );
    const bare = atlasFromLayers({ ...meta, tables } satisfies Portrait64Meta, []);
    const iris: Rgb = [0x70, 0x9c, 0xaf];
    const lut = colorTable(bare, 0, { ...palettes, eye: { iris, dark: [0, 0, 0] } });
    const [h0, h1, h2] = parseColor(meta.highlight);
    // round(iris × 0,7 + reflet × 0,3), au pair à égalité.
    const expected = [iris[0] * 0.7 + h0 * 0.3, iris[1] * 0.7 + h1 * 0.3, iris[2] * 0.7 + h2 * 0.3];
    expect(rgbOf(lut, 46)).toEqual(expected.map((value) => Math.round(value)));
  });

  it('ne garde rien d’un appel à l’autre : deux atlas, mêmes palettes, deux tables (requis 1)', () => {
    const red: Recipe = { op: 'literal', value: '#ff0000' };
    const redAtlas = atlasFromLayers({ ...meta, recipes: meta.recipes.map(() => red) }, []);
    const first = colorTable(atlas, 0, palettes);
    const second = colorTable(redAtlas, 0, palettes);
    expect(rgbOf(second, 10)).toEqual([255, 0, 0]);
    expect(Array.from(second)).not.toEqual(Array.from(first));
    expect(Array.from(colorTable(atlas, 0, palettes))).toEqual(Array.from(first));
  });
});
