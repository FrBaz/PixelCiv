/**
 * Le perfectionnement de Portrait64 (tâche 2b.9, ADR 0023, § 4) : les règles qui corrigent ce que
 * le générateur de Python laisse voir, chacune déclarée par une clé facultative de
 * data/portrait64.json et inscrite au registre des écarts (tools/portrait64/divergences.json).
 * Sans sa clé, une règle ne fait rien : l'import fidèle, le registre défait, rend l'image de Python.
 *
 * Fonctions pures sur les calques composés : aucune couleur hors des tables de rôles des données.
 */
import type { Portrait64Rig } from '../../core/data/portrait64';
import { alphaOf, PIXELS, SIZE } from './canvas';
import type { Layer, PortraitAtlas } from './types';

/** Nom du calque des trous bouchés, que le perfectionnement ajoute. */
export const HOLES = 'holes';

/** La table de couleurs d'une table de rôles, pour un groupe (couleurs, ou codes de la sonde). */
export type LutOf = (table: number, group: string) => Uint32Array;

/** Les quatre voisins d'un pixel dans la toile. */
function neighbours(i: number): number[] {
  const x = i % SIZE;
  const out: number[] = [];
  if (x > 0) out.push(i - 1);
  if (x < SIZE - 1) out.push(i + 1);
  if (i >= SIZE) out.push(i - SIZE);
  if (i < PIXELS - SIZE) out.push(i + SIZE);
  return out;
}

/**
 * Le groupe du calque qui pose chaque pixel visible, -1 où le portrait est transparent : son rang
 * dans `layers`.
 */
export function owners(layers: readonly Layer[]): Int16Array {
  const owner = new Int16Array(PIXELS).fill(-1);
  layers.forEach(({ image }, index) => {
    for (let i = 0; i < PIXELS; i++) if (alphaOf(image[i] ?? 0) !== 0) owner[i] = index;
  });
  return owner;
}

/**
 * Les trous enclos d'un portrait : les composantes de pixels transparents (quatre voisins)
 * qu'aucun chemin ne relie au bord de la toile, chacune avec les groupes des calques qui la
 * bordent.
 */
export function enclosedHoles(
  layers: readonly Layer[],
): { readonly pixels: number[]; readonly around: Set<string> }[] {
  const owner = owners(layers);
  const outside = new Uint8Array(PIXELS);
  const stack: number[] = [];
  for (let k = 0; k < SIZE; k++) {
    for (const i of [k, (SIZE - 1) * SIZE + k, k * SIZE, k * SIZE + SIZE - 1]) {
      if ((owner[i] ?? 0) < 0 && outside[i] === 0) {
        outside[i] = 1;
        stack.push(i);
      }
    }
  }
  while (stack.length > 0) {
    const i = stack.pop() ?? 0;
    for (const j of neighbours(i)) {
      if ((owner[j] ?? 0) < 0 && outside[j] === 0) {
        outside[j] = 1;
        stack.push(j);
      }
    }
  }
  const holes: { pixels: number[]; around: Set<string> }[] = [];
  const done = new Uint8Array(PIXELS);
  for (let start = 0; start < PIXELS; start++) {
    if ((owner[start] ?? 0) >= 0 || outside[start] !== 0 || done[start] !== 0) continue;
    const pixels: number[] = [];
    const around = new Set<string>();
    const todo = [start];
    done[start] = 1;
    while (todo.length > 0) {
      const i = todo.pop() ?? 0;
      pixels.push(i);
      for (const j of neighbours(i)) {
        const index = owner[j] ?? -1;
        if (index >= 0) around.add(layers[index]?.group ?? '');
        else if (done[j] === 0) {
          done[j] = 1;
          todo.push(j);
        }
      }
    }
    holes.push({ pixels: pixels.sort((a, b) => a - b), around });
  }
  return holes;
}

/**
 * Les trous des raccords (défauts 1 et 14 du premier tour) : un trou enclos de `maxSize` pixels au
 * plus, qui borde au moins un groupe du visage et seulement des groupes du visage ou des
 * cheveux, se bouche de la couleur d'un rôle de la peau du crâne (l'ombre de la peau). Le fond de
 * la fiche s'y voyait : entre l'oreille et la joue, entre la barbe et la bouche. Les jours plus
 * grands, entre une chevelure et la mâchoire, et ceux des boucles, que seuls les cheveux bordent,
 * restent.
 */
export function holeFill(
  atlas: PortraitAtlas,
  rig: Portrait64Rig,
  layers: readonly Layer[],
  lut: LutOf,
): Layer | null {
  const rule = atlas.holeFill;
  if (rule === undefined) return null;
  const skull = rig.parts.find((part) => part.group === atlas.groups.skull);
  if (skull === undefined) return null;
  const fill = lut(skull.table, HOLES)[rule.role] ?? 0;
  const image = new Uint32Array(PIXELS);
  let filled = false;
  for (const { pixels, around } of enclosedHoles(layers)) {
    if (pixels.length > rule.maxSize) continue;
    const groups = [...around];
    if (!groups.some((group) => rule.face.includes(group))) continue;
    if (!groups.every((group) => rule.face.includes(group) || rule.hair.includes(group))) continue;
    for (const i of pixels) image[i] = fill;
    filled = true;
  }
  return filled ? { name: HOLES, group: HOLES, image } : null;
}
