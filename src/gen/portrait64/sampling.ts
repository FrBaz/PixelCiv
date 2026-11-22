/**
 * Rééchantillonnages au plus proche de Portrait64 (tâche 2b.9, ADR 0023) : interpolations par
 * morceaux (composer._interpolate, framing._inverse, hair_fit._lerp), placement des calques
 * (composer.warp), coiffures ajustées au crâne (hair_fit.fit_hair) et mâchoire
 * (composer._jaw). Les repères et les réglages viennent des données ; les opérations sont
 * celles de Python, dans le même ordre : `Math.floor(v + 0.5)` pour `int(math.floor(v + .5))`,
 * `roundHalfEven` pour `round()`, `Math.trunc` pour `int()`.
 */
import { roundHalfEven } from '../../core/dmath';
import type { Portrait64Rig } from '../../core/data/portrait64';
import { entryOf } from './atlas';
import { alphaOf, inSpans, PIXELS, SIZE } from './canvas';
import type { PortraitAtlas } from './types';

type Frame = NonNullable<Portrait64Rig['frame']>;
type Span = readonly [number, number];

/** int(math.floor(v + .5)) de Python. */
export const nearest = (value: number): number => Math.floor(value + 0.5);

/** Ordonnée moyenne des yeux d'un gabarit. */
export const eyeLine = (rig: Portrait64Rig): number => (rig.eyes[0][1] + rig.eyes[1][1]) / 2;

/** _interpolate de composer.py : affine par morceaux, prolongée d'une pente 1 aux bouts. */
export function interpolate(
  value: number,
  source: readonly number[],
  target: readonly number[],
): number {
  const s0 = source[0] ?? 0;
  if (value <= s0) return (target[0] ?? 0) + value - s0;
  for (let i = 0; i < source.length - 1; i++) {
    const a = source[i] ?? 0;
    const b = source[i + 1] ?? 0;
    if (value <= b) {
      const t = (value - a) / (b - a);
      return (target[i] ?? 0) * (1 - t) + (target[i + 1] ?? 0) * t;
    }
  }
  return (target[target.length - 1] ?? 0) + value - (source[source.length - 1] ?? 0);
}

/** _inverse de framing.py : l'antécédent par la même interpolation. */
export function inverse(
  value: number,
  source: readonly number[],
  target: readonly number[],
): number {
  const t0 = target[0] ?? 0;
  if (value <= t0) return (source[0] ?? 0) + value - t0;
  for (let i = 0; i < target.length - 1; i++) {
    const a = target[i] ?? 0;
    const b = target[i + 1] ?? 0;
    if (value <= b) {
      const t = (value - a) / (b - a);
      return (source[i] ?? 0) + t * ((source[i + 1] ?? 0) - (source[i] ?? 0));
    }
  }
  return (source[source.length - 1] ?? 0) + value - (target[target.length - 1] ?? 0);
}

/** _lerp de hair_fit.py : segments bornés, prolongés par ceux du bout. */
export function lerp(value: number, source: readonly number[], target: readonly number[]): number {
  let i: number;
  if (value <= (source[0] ?? 0)) i = 0;
  else if (value >= (source[source.length - 1] ?? 0)) i = source.length - 2;
  else {
    i = 0;
    while (i < source.length - 1 && !(value <= (source[i + 1] ?? 0))) i++;
  }
  const a = source[i] ?? 0;
  const fraction = (value - a) / ((source[i + 1] ?? 0) - a);
  return (target[i] ?? 0) + fraction * ((target[i + 1] ?? 0) - (target[i] ?? 0));
}

/**
 * warp de composer.py : chaque rangée prend la rangée source que donne l'interpolation des
 * ordonnées ; les abscisses s'échelonnent sur l'écart des yeux, ou restent si aucun n'est donné.
 */
export function warp(
  roles: Uint8Array,
  sourceY: readonly number[],
  targetY: readonly number[],
  eyes: { readonly from: Span; readonly to: Span } | null = null,
): Uint8Array {
  const out = new Uint8Array(PIXELS);
  const scale = eyes === null ? 1 : (eyes.to[1] - eyes.to[0]) / (eyes.from[1] - eyes.from[0]);
  const center = eyes === null ? 0 : (eyes.to[0] + eyes.to[1]) / 2;
  const oldCenter = eyes === null ? 0 : (eyes.from[0] + eyes.from[1]) / 2;
  for (let y = 0; y < SIZE; y++) {
    const sy = nearest(interpolate(y, targetY, sourceY));
    if (sy < 0 || sy >= SIZE) continue;
    for (let x = 0; x < SIZE; x++) {
      const sx = eyes === null ? x : nearest(oldCenter + (x - center) / scale);
      if (sx >= 0 && sx < SIZE) out[y * SIZE + x] = roles[sy * SIZE + sx] ?? 0;
    }
  }
  return out;
}

/** Bornes de la peau du crâne nu d'un gabarit, rangée par rangée (hair_fit._head_rows). */
export function headRows(atlas: PortraitAtlas, rig: Portrait64Rig): Map<number, Span> {
  const rows = new Map<number, Span>();
  const skull = rig.parts.filter((part) => part.group === atlas.groups.skull);
  for (let y = 0; y < SIZE; y++) {
    let low = SIZE;
    let high = -1;
    for (const part of skull) {
      const roles = atlas.layer(part.layer);
      for (let x = 0; x < SIZE; x++) {
        if (inSpans(roles[y * SIZE + x] ?? 0, atlas.roles.skin)) {
          if (x < low) low = x;
          if (x > high) high = x;
        }
      }
    }
    if (high >= 0) rows.set(y, [low, high]);
  }
  if (rows.size === 0) throw new Error('gabarit sans crâne pour la coiffure');
  return rows;
}

/** Le crâne qui a servi à dessiner le ras, rangée par rangée (hair_fit._buzz_reference_rows). */
function scanlineRows(atlas: PortraitAtlas): Map<number, Span> {
  const { layer, rows, source, columns } = atlas.hairFit.scanline;
  const image = atlas.layer(layer);
  const result = new Map<number, Span>();
  for (let y = rows[0]; y <= rows[1]; y++) {
    const yy = roundHalfEven(source[0] + ((y - rows[0]) * source[1]) / source[2]);
    let low = SIZE;
    let high = -1;
    for (let x = columns[0]; x <= columns[1]; x++) {
      if (inSpans(image[yy * SIZE + x] ?? 0, atlas.roles.skin)) {
        if (x < low) low = x;
        if (x > high) high = x;
      }
    }
    if (high >= 0) result.set(y, [low, high]);
  }
  return result;
}

/**
 * fit_hair de hair_fit.py : une coiffure de la bibliothèque ajustée au crâne réel du gabarit.
 * En volume, le sommet et les tempes suivent le crâne, les mèches longues rejoignent les épaules
 * sous les joues ; le ras suit chaque rangée du crâne. Avec un cadrage, l'échantillonnage passe
 * par la tête réduite et rattrape les sommets que l'ancienne toile coupait.
 */
export function fitHair(
  atlas: PortraitAtlas,
  roles: Uint8Array,
  rig: Portrait64Rig,
  fit: 'volume' | 'scanline',
  frame: Frame | null = null,
): Uint8Array {
  const out = new Uint8Array(PIXELS);
  const settings = atlas.hairFit;
  const rows = headRows(atlas, rig);
  const ey = eyeLine(rig);
  let skullTop = Infinity;
  for (const y of rows.keys()) if (y < ey - settings.skull && y < skullTop) skullTop = y;
  let left = Infinity;
  let right = -Infinity;
  for (const [y, [low, high]] of rows) {
    if (skullTop + settings.templeTop <= y && y <= ey - settings.templeBottom) {
      if (low < left) left = low;
      if (high > right) right = high;
    }
  }
  left -= settings.templeMargin;
  right += settings.templeMargin;
  const center = (left + right) / 2;
  const middle = SIZE / 2;
  const bottom = SIZE - 1;
  const reference = fit === 'scanline' ? scanlineRows(atlas) : null;
  const targetY = [skullTop, ey, rig.chin, bottom];
  for (let y = 0; y < SIZE; y++) {
    const vy = frame !== null ? rig.chin + (y - frame.chin) / frame.scale : y;
    const sy = nearest(lerp(vy, targetY, settings.rows));
    if (sy < 0 || sy >= SIZE) continue;
    if (reference !== null) {
      const row = rows.get(nearest(vy));
      const ref = reference.get(sy);
      if (row === undefined || ref === undefined) continue;
      const [low, high] = row;
      const [sl, sr] = ref;
      for (let x = 0; x < SIZE; x++) {
        const vx = frame !== null ? middle + (x - middle) / frame.scale : x;
        if (!(low <= vx && vx <= high)) continue;
        const sx = high > low ? nearest(lerp(vx, [low, high], [sl, sr])) : nearest((sl + sr) / 2);
        if (sx >= 0 && sx < SIZE) out[y * SIZE + x] = roles[sy * SIZE + sx] ?? 0;
      }
      continue;
    }
    const blend = Math.max(
      0,
      Math.min(1, (vy - ey - settings.blend) / Math.max(1, bottom - ey - settings.blend)),
    );
    const low = left * (1 - blend) + (center - rig.shoulderHalf) * blend;
    const high = right * (1 - blend) + (center + rig.shoulderHalf) * blend;
    for (let x = 0; x < SIZE; x++) {
      const vx = frame !== null ? middle + (x - middle) / frame.scale : x;
      const sx = nearest(lerp(vx, [0, low, center, high, bottom], settings.columns));
      if (sx >= 0 && sx < SIZE) out[y * SIZE + x] = roles[sy * SIZE + sx] ?? 0;
    }
  }
  return out;
}

/**
 * _jaw de composer.py, sur une image recolorée : de `start` au menton, chaque rangée s'élargit
 * ou se resserre du décalage de la forme (tabulé par Python), la bande centrale de ±jawCore
 * gardant ses pixels. La mâchoire du défaut du gabarit ne change rien.
 */
export function jaw(
  image: Uint32Array,
  atlas: PortraitAtlas,
  rig: Portrait64Rig,
  shape: string,
): Uint32Array {
  if (shape === rig.defaults.jaw) return image;
  const deltas = entryOf(rig.jaw.deltas, shape);
  if (deltas === undefined) throw new Error(`mâchoire sans décalages : ${shape}`);
  const core = atlas.jawCore;
  const out = new Uint32Array(PIXELS);
  const { start, chin } = rig.jaw;
  for (let y = 0; y < SIZE; y++) {
    if (!(start <= y && y <= chin)) {
      for (let x = 0; x < SIZE; x++) out[y * SIZE + x] = image[y * SIZE + x] ?? 0;
      continue;
    }
    let left = SIZE;
    let right = -1;
    for (let x = 0; x < SIZE; x++) {
      if (alphaOf(image[y * SIZE + x] ?? 0) !== 0) {
        if (x < left) left = x;
        right = x;
      }
    }
    if (right < 0) continue;
    const center = (left + right) / 2;
    const half = (right - left) / 2;
    const delta = deltas[y - start] ?? 0;
    const newHalf = Math.max(1, half + delta);
    const newLeft = Math.max(0, roundHalfEven(center - newHalf));
    const newRight = Math.min(SIZE - 1, roundHalfEven(center + newHalf));
    for (let x = newLeft; x <= newRight; x++) {
      let sx: number;
      if (Math.abs(x - center) <= core) sx = x;
      else if (x < center) {
        sx = roundHalfEven(
          left + ((x - newLeft) * (center - core - left)) / Math.max(1, center - core - newLeft),
        );
      } else {
        sx = roundHalfEven(
          center +
            core +
            ((x - center - core) * (right - center - core)) / Math.max(1, newRight - center - core),
        );
      }
      out[y * SIZE + x] = image[y * SIZE + Math.min(right, Math.max(left, sx))] ?? 0;
    }
  }
  return out;
}
