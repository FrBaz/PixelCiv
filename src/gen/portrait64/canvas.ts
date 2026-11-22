/**
 * La toile des portraits (tâche 2b.9, ADR 0023) : 64 × 64 pixels, un entier de 32 bits par
 * pixel (rouge, vert, bleu, alpha, de l'octet faible au fort), à l'alpha binaire. Composer,
 * c'est écraser : un pixel opaque d'un calque remplace celui d'en dessous
 * (runtime.compose_layers).
 */
import { PORTRAIT64_SIZE } from '../../core/data/portrait64';

export const SIZE = PORTRAIT64_SIZE;
export const PIXELS = SIZE * SIZE;

/** Un pixel opaque de cette couleur. */
export const packRgb = (r: number, g: number, b: number): number =>
  (r | (g << 8) | (b << 16) | (255 << 24)) >>> 0;

export const alphaOf = (pixel: number): number => pixel >>> 24;

export const unpackRgb = (pixel: number): [number, number, number] => [
  pixel & 255,
  (pixel >>> 8) & 255,
  (pixel >>> 16) & 255,
];

/** Recolore un calque de rôles par sa table : `lut[rôle]`, 0 pour le rôle 0. */
export function renderIndexed(roles: Uint8Array, lut: Uint32Array): Uint32Array {
  const out = new Uint32Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) out[i] = lut[roles[i] ?? 0] ?? 0;
  return out;
}

/** Superpose un calque de rôles sur un autre : chaque rôle non nul écrase. */
export function overlayRoles(target: Uint8Array, source: Uint8Array): void {
  for (let i = 0; i < PIXELS; i++) {
    const role = source[i] ?? 0;
    if (role !== 0) target[i] = role;
  }
}

/** Empile des calques d'alpha binaire, dans l'ordre : chaque pixel opaque écrase. */
export function composeLayers(layers: Iterable<Uint32Array>): Uint32Array {
  const out = new Uint32Array(PIXELS);
  for (const layer of layers) {
    for (let i = 0; i < PIXELS; i++) {
      const pixel = layer[i] ?? 0;
      if (alphaOf(pixel) !== 0) out[i] = pixel;
    }
  }
  return out;
}

/** Les octets RGBA d'une image, ligne par ligne. */
export function toBytes(image: Uint32Array): Uint8ClampedArray<ArrayBuffer> {
  const bytes = new Uint8ClampedArray(PIXELS * 4);
  for (let i = 0; i < PIXELS; i++) {
    const pixel = image[i] ?? 0;
    bytes[i * 4] = pixel & 255;
    bytes[i * 4 + 1] = (pixel >>> 8) & 255;
    bytes[i * 4 + 2] = (pixel >>> 16) & 255;
    bytes[i * 4 + 3] = pixel >>> 24;
  }
  return bytes;
}

/** Le rôle est-il dans l'une de ces plages, bornes comprises ? */
export function inSpans(role: number, spans: readonly (readonly [number, number])[]): boolean {
  return spans.some(([low, high]) => role >= low && role <= high);
}
