/**
 * L'atlas des portraits (tâche 2b.9, ADR 0023) : les données de Portrait64 et ses calques de
 * rôles. Au build, tools/portrait-atlas.ts range chaque calque par sa boîte (abscisse, ordonnée,
 * largeur, hauteur, début de ses octets) ; un calque ne se déplie en 64 × 64 octets qu'à son
 * premier emploi, et reste déplié dans l'atlas qui l'a déplié. Le dépliage ne dépend que des
 * boîtes et des octets : le garder ne change aucun résultat.
 */
import { PIXELS, SIZE } from './canvas';
import type { Portrait64Meta, PortraitAtlas } from './types';

/**
 * L'entrée d'une table des données, ou `undefined` si la clé n'en est pas une propre : un nom
 * d'option ne peut pas atteindre ce qu'un objet hérite.
 */
export function entryOf<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** Cinq nombres par calque dans les boîtes : x, y, largeur, hauteur, début de ses octets. */
export const BOX_FIELDS = 5;

/** Un calque déplié de sa boîte. */
export function unfoldBox(boxes: readonly number[], bytes: Uint8Array, index: number): Uint8Array {
  const at = index * BOX_FIELDS;
  const x0 = boxes[at] ?? 0;
  const y0 = boxes[at + 1] ?? 0;
  const width = boxes[at + 2] ?? 0;
  const height = boxes[at + 3] ?? 0;
  const offset = boxes[at + 4] ?? 0;
  if (x0 + width > SIZE || y0 + height > SIZE || offset + width * height > bytes.length) {
    throw new Error(`boîte du calque ${String(index)} hors de l'atlas`);
  }
  const layer = new Uint8Array(PIXELS);
  for (let y = 0; y < height; y++) {
    layer.set(bytes.subarray(offset + y * width, offset + (y + 1) * width), (y0 + y) * SIZE + x0);
  }
  return layer;
}

/** L'atlas de calques rangés par boîtes : les données, les boîtes et leurs octets. */
export function atlasFromBoxes(
  meta: Portrait64Meta,
  boxes: readonly number[],
  bytes: Uint8Array,
): PortraitAtlas {
  if (boxes.length % BOX_FIELDS !== 0) throw new Error('boîtes de calques incomplètes');
  const count = boxes.length / BOX_FIELDS;
  const unfolded = new Map<number, Uint8Array>();
  return {
    ...meta,
    layerCount: count,
    layer(index) {
      if (!Number.isInteger(index) || index < 0 || index >= count) {
        throw new Error(`calque absent : ${String(index)}`);
      }
      let layer = unfolded.get(index);
      if (layer === undefined) {
        layer = unfoldBox(boxes, bytes, index);
        unfolded.set(index, layer);
      }
      return layer;
    },
  };
}

/** L'atlas de calques déjà dépliés (outils et tests). */
export function atlasFromLayers(
  meta: Portrait64Meta,
  layers: readonly Uint8Array[],
): PortraitAtlas {
  for (const [index, layer] of layers.entries()) {
    if (layer.length !== PIXELS) throw new Error(`calque ${String(index)} : 64 × 64 attendu`);
  }
  return {
    ...meta,
    layerCount: layers.length,
    layer(index) {
      if (!Number.isInteger(index) || index < 0 || index >= layers.length) {
        throw new Error(`calque absent : ${String(index)}`);
      }
      return layers[index];
    },
  };
}
