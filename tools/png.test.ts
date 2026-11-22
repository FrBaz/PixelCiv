import { describe, expect, it } from 'vitest';
import { decodeIndexed, decodeRgba } from './png';
import { encodePng } from './png-encode';

/** Des pixels variés, dont des octets extrêmes et des alphas de 0 à 255. */
const sample = (width: number, height: number, channels: number) =>
  Array.from({ length: height }, (_, y) =>
    Array.from({ length: width * channels }, (_, i) => (53 * i + 89 * y + (i % 5) * 61) % 256),
  );

describe('décodeur PNG des outils (ADR 0015, ADR 0016)', () => {
  it('rend les octets RGBA de chaque pixel, sous chacun des cinq filtres', () => {
    const pixels = sample(7, 5, 4);
    for (const filters of [[0], [1], [2], [3], [4], [4, 3, 2, 1, 0]]) {
      const image = decodeRgba(encodePng(7, pixels, 4, filters));
      expect([image.width, image.height]).toEqual([7, 5]);
      expect(Array.from(image.rgba)).toEqual(pixels.flat());
    }
  });

  it('rend une image sans alpha avec l’alpha plein', () => {
    const pixels = sample(4, 3, 3);
    const image = decodeRgba(encodePng(4, pixels, 3, [0, 1, 4]));
    const expected = pixels.flatMap((line) =>
      Array.from({ length: 4 }, (_, x) => [...line.slice(x * 3, x * 3 + 3), 255]).flat(),
    );
    expect(Array.from(image.rgba)).toEqual(expected);
  });

  it('refuse ce qu’il ne sait pas lire : entrelacé, 16 bits, palette, filtre inconnu, pas un PNG', () => {
    const pixels = sample(2, 2, 4);
    expect(() => decodeRgba(Uint8Array.from([1, 2, 3]))).toThrow(/pas un fichier PNG/);
    expect(() => decodeRgba(encodePng(2, pixels, 4, [0], { interlace: 1 }))).toThrow(/entrelacé/);
    expect(() => decodeRgba(encodePng(2, pixels, 4, [0], { depth: 16 }))).toThrow(/8 bits/);
    expect(() => decodeRgba(encodePng(2, pixels, 4, [0], { color: 3 }))).toThrow(/RGBA/);
    expect(() => decodeRgba(encodePng(2, pixels, 4, [6]))).toThrow(/filtre PNG inconnu : 6/);
  });
});

describe('décodeur des PNG indexés et gris (calques de Portrait64, tâche 2b.9)', () => {
  /** Une palette d'aperçu de `count` couleurs, différente selon `shift`. */
  const palette = (count: number, shift: number) =>
    Array.from({ length: count * 3 }, (_, i) => (i * 37 + shift) % 256);

  it('rend l’octet de chaque pixel, indice ou gris, sous chacun des cinq filtres', () => {
    const pixels = sample(9, 6, 1);
    for (const filters of [[0], [1], [2], [3], [4], [4, 3, 2, 1, 0]]) {
      const indexed = decodeIndexed(encodePng(9, pixels, 1, filters, { palette: palette(256, 0) }));
      expect([indexed.width, indexed.height, indexed.color]).toEqual([9, 6, 3]);
      expect(Array.from(indexed.indices)).toEqual(pixels.flat());
      const grey = decodeIndexed(encodePng(9, pixels, 1, filters, { color: 0 }));
      expect(grey.color).toBe(0);
      expect(Array.from(grey.indices)).toEqual(pixels.flat());
    }
  });

  it('ignore la palette : deux PNG aux mêmes indices et aux palettes différentes rendent les mêmes octets', () => {
    const pixels = sample(5, 4, 1);
    const first = decodeIndexed(encodePng(5, pixels, 1, [0, 4], { palette: palette(256, 0) }));
    // Une palette d'aperçu non injective : toutes les entrées de la même couleur.
    const flat = Array.from({ length: 256 * 3 }, () => 7);
    const second = decodeIndexed(encodePng(5, pixels, 1, [1, 2], { palette: flat }));
    expect(Array.from(second.indices)).toEqual(Array.from(first.indices));
  });

  it('refuse ce qu’il ne sait pas lire : RGB, RGBA, 16 bits, entrelacé', () => {
    const rgb = sample(2, 2, 3);
    expect(() => decodeIndexed(encodePng(2, rgb, 3, [0]))).toThrow(/indexé ou gris/);
    expect(() => decodeIndexed(encodePng(2, sample(2, 2, 4), 4, [0]))).toThrow(/indexé ou gris/);
    const one = sample(2, 2, 1);
    expect(() => decodeIndexed(encodePng(2, one, 1, [0], { depth: 16 }))).toThrow(/8 bits/);
    expect(() => decodeIndexed(encodePng(2, one, 1, [0], { interlace: 1 }))).toThrow(/entrelacé/);
    // Et le décodeur RGBA refuse toujours les images indexées.
    expect(() => decodeRgba(encodePng(2, one, 1, [0]))).toThrow(/RGB ou RGBA/);
  });
});
