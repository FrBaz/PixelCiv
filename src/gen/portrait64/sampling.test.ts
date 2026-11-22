import { describe, expect, it } from 'vitest';
import portrait64Raw from '../../../data/portrait64.json?raw';
import { Portrait64Schema, type Portrait64Rig } from '../../core/data/portrait64';
import { atlasFromLayers } from './atlas';
import { packRgb, PIXELS, SIZE } from './canvas';
import { interpolate, inverse, jaw, lerp, nearest, warp } from './sampling';

const {
  source: _source,
  layers: _layers,
  ...meta
} = Portrait64Schema.parse(JSON.parse(portrait64Raw));
const atlas = atlasFromLayers(meta, []);

describe('interpolations de Portrait64', () => {
  it('_interpolate : affine par morceaux, prolongée d’une pente 1 aux bouts', () => {
    expect(interpolate(-2, [0, 10], [5, 25])).toBe(3);
    expect(interpolate(5, [0, 10], [5, 25])).toBe(15);
    expect(interpolate(12, [0, 10], [5, 25])).toBe(27);
    expect(interpolate(15, [0, 10, 20], [0, 4, 24])).toBe(14);
  });

  it('_inverse : l’antécédent par la même interpolation', () => {
    const source = [0, 23, 35, 52, 63];
    const target = [0, 27.5, 38, 49, 63];
    for (const value of [-3, 0, 10, 27.5, 30, 45, 63, 70]) {
      expect(interpolate(inverse(value, source, target), source, target)).toBeCloseTo(value, 9);
    }
  });

  it('_lerp : segments bornés, prolongés par ceux du bout', () => {
    expect(lerp(-5, [0, 10, 20], [0, 100, 120])).toBe(-50);
    expect(lerp(25, [0, 10, 20], [0, 100, 120])).toBe(130);
    expect(lerp(15, [0, 10, 20], [0, 100, 120])).toBe(110);
  });

  it('arrondit comme int(math.floor(v + .5)) : au demi supérieur, même négatif', () => {
    expect([2.5, -2.5, 3.49, -0.5].map(nearest)).toEqual([3, -2, 3, 0]);
  });
});

describe('placement des calques (composer.warp)', () => {
  /** Un calque dont chaque pixel dit sa colonne et sa rangée. */
  const grid = Uint8Array.from({ length: PIXELS }, (_, i) => ((i % SIZE) + (i >> 6)) % 251);

  it('laisse un calque tel quel sous l’identité', () => {
    expect(Array.from(warp(grid, [0, SIZE - 1], [0, SIZE - 1]))).toEqual(Array.from(grid));
  });

  it('décale les rangées et resserre les colonnes autour du milieu des yeux', () => {
    const shifted = warp(grid, [0, 48, 63], [4, 52, 63]);
    // La rangée 52 prend la rangée 48 de la source.
    expect(shifted[52 * SIZE + 10]).toBe(grid[48 * SIZE + 10]);
    // Resserrer [4, 60] en [8, 56] : la colonne 8 prend la 4, le milieu reste.
    const squeezed = warp(grid, [0, 63], [0, 63], { from: [4, 60], to: [8, 56] });
    expect(squeezed[20 * SIZE + 8]).toBe(grid[20 * SIZE + 4]);
    expect(squeezed[20 * SIZE + 32]).toBe(grid[20 * SIZE + 32]);
    expect(squeezed[20 * SIZE + 56]).toBe(grid[20 * SIZE + 60]);
  });
});

describe('mâchoire (composer._jaw)', () => {
  const rig: Portrait64Rig = meta.rigs.adult;
  /** Une tête pleine, rangées 10 à 50, colonnes 20 à 44. */
  const head = new Uint32Array(PIXELS);
  for (let y = 10; y <= 50; y++)
    for (let x = 20; x <= 44; x++) head[y * SIZE + x] = packRgb(x, y, 1);
  const width = (image: Uint32Array, y: number) => {
    let count = 0;
    for (let x = 0; x < SIZE; x++) if ((image[y * SIZE + x] ?? 0) !== 0) count++;
    return count;
  };

  it('laisse la mâchoire du défaut du gabarit', () => {
    expect(jaw(head, atlas, rig, rig.defaults.jaw)).toBe(head);
  });

  it('élargit chaque rangée de deux fois son décalage, et garde la bande centrale', () => {
    const { start, chin, deltas } = rig.jaw;
    const square = deltas.carre;
    const out = jaw(head, atlas, rig, 'carre');
    for (let y = start; y <= chin; y++) {
      expect(width(out, y), String(y)).toBe(25 + 2 * (square[y - start] ?? 0));
      // La bande de ±jawCore autour du milieu garde ses pixels.
      expect(out[y * SIZE + 32]).toBe(head[y * SIZE + 32]);
    }
    // Hors des rangées de la mâchoire, rien ne bouge.
    expect(out.subarray(0, start * SIZE)).toEqual(head.subarray(0, start * SIZE));
    expect(() => jaw(head, atlas, rig, 'inconnue')).toThrow(/mâchoire sans décalages/);
  });
});
