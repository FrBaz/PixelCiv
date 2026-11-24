/**
 * Le perfectionnement de Portrait64 (tâche 2b.9, ADR 0023, § 4) : les règles qui corrigent ce que
 * le générateur de Python laisse voir, chacune déclarée par une clé facultative de
 * data/portrait64.json et inscrite au registre des écarts (tools/portrait64/divergences.json).
 * Sans sa clé, une règle ne fait rien : l'import fidèle, le registre défait, rend l'image de Python.
 *
 * Fonctions pures sur les calques composés : aucune couleur hors des tables de rôles des données.
 */
import type { Portrait64Rig } from '../../core/data/portrait64';
import { entryOf } from './atlas';
import { alphaOf, inSpans, PIXELS, SIZE } from './canvas';
import type { Layer, PortraitAtlas } from './types';

/** Nom du calque des trous bouchés, que le perfectionnement ajoute. */
export const HOLES = 'holes';

/** La table de couleurs d'une table de rôles, pour un groupe (couleurs, ou codes de la sonde). */
export type LutOf = (table: number, group: string) => Uint32Array;

/** Nom du calque de l'encre des yeux reposée devant la mèche. */
export const EYES_OVER_HAIR = 'eyes_over_hair';

/**
 * Les groupes dont les calques gardent leurs rôles pour le perfectionnement : ceux que relisent
 * les règles des yeux. Aucun sans ces règles (l'import fidèle).
 */
export function rolesKept(atlas: PortraitAtlas): ReadonlySet<string> {
  const kept = new Set<string>();
  for (const [group, over] of Object.entries(atlas.groups.yieldsTo ?? {})) {
    kept.add(group);
    for (const other of over) kept.add(other);
  }
  for (const group of atlas.eyesOverHair?.groups ?? []) kept.add(group);
  return kept;
}

/**
 * La silhouette des calques déjà posés des groupes donnés, élargie de `grow` pixels (huit
 * voisins) : 1 dedans, 0 dehors.
 */
export function silhouette(
  layers: readonly Layer[],
  groups: readonly string[],
  grow: number,
): Uint8Array {
  let mask = new Uint8Array(PIXELS);
  for (const { group, image } of layers) {
    if (!groups.includes(group)) continue;
    for (let i = 0; i < PIXELS; i++) if (alphaOf(image[i] ?? 0) !== 0) mask[i] = 1;
  }
  for (let step = 0; step < grow; step++) {
    const next = mask.slice();
    for (let i = 0; i < PIXELS; i++) {
      if (mask[i] === 1) continue;
      const x = i % SIZE;
      for (let dy = -1; dy <= 1 && next[i] === 0; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy * SIZE + dx;
          const nx = x + dx;
          if (nx >= 0 && nx < SIZE && j >= 0 && j < PIXELS && mask[j] === 1) {
            next[i] = 1;
            break;
          }
        }
      }
    }
    mask = next;
  }
  return mask;
}

/**
 * La moustache et les favoris rognés au visage (défaut 16 du premier tour) : les barbes de la
 * bibliothèque, ajustées à l'homme par le seul écart des yeux, débordaient de la joue sur le fond.
 * Leurs calques ne gardent que la silhouette des groupes de `beardClip.within` (tête, oreilles,
 * barbe pleine), élargie de `grow` pixels.
 */
export function beardClip(atlas: PortraitAtlas, layers: readonly Layer[]): Layer[] {
  const rule = atlas.beardClip;
  if (rule === undefined || !layers.some((layer) => rule.groups.includes(layer.group))) {
    return [...layers];
  }
  const mask = silhouette(layers, rule.within, rule.grow);
  return layers.map((layer) => {
    if (!rule.groups.includes(layer.group)) return layer;
    const image = layer.image.slice();
    for (let i = 0; i < PIXELS; i++) if (mask[i] === 0) image[i] = 0;
    return { ...layer, image };
  });
}

/** Un rôle d'encre : ni transparent, ni de la peau. */
const isInk = (atlas: PortraitAtlas, role: number) =>
  role !== 0 && !inSpans(role, atlas.roles.skin);

/**
 * La peau qui cède à l'encre (défaut 3 du premier tour) : un calque d'un groupe de
 * `groups.yieldsTo` ne pose pas ses rôles de peau là où un calque déjà posé des groupes nommés a
 * de l'encre. Le contexte de peau des sourcils du vieux effaçait le contour haut des yeux ronds ;
 * l'encre des sourcils, elle, reste au-dessus.
 */
export function yieldTo(atlas: PortraitAtlas, layers: readonly Layer[]): Layer[] {
  const rule = atlas.groups.yieldsTo;
  if (rule === undefined) return [...layers];
  const out: Layer[] = [];
  for (const layer of layers) {
    const over = entryOf(rule, layer.group);
    const roles = layer.roles;
    if (over === undefined || roles === undefined) {
      out.push(layer);
      continue;
    }
    const ink = new Uint8Array(PIXELS);
    for (const below of out) {
      if (!over.includes(below.group) || below.roles === undefined) continue;
      for (let i = 0; i < PIXELS; i++) if (isInk(atlas, below.roles[i] ?? 0)) ink[i] = 1;
    }
    const image = layer.image.slice();
    const kept = roles.slice();
    for (let i = 0; i < PIXELS; i++) {
      const role = kept[i] ?? 0;
      if (ink[i] === 1 && role !== 0 && inSpans(role, atlas.roles.skin)) {
        image[i] = 0;
        kept[i] = 0;
      }
    }
    out.push({ ...layer, image, roles: kept });
  }
  return out;
}

/**
 * Les yeux devant la mèche (défaut 4 du premier tour) : là où un calque de `eyesOverHair.over`
 * (la mèche avant) est au-dessus de tout, et où, sans lui, l'encre d'un calque de
 * `eyesOverHair.groups` (yeux, cils) se verrait, cette encre se repose juste après le dernier
 * calque de la mèche, sous les accessoires. Ni la peau des yeux, ni ce que d'autres traits
 * couvraient (l'encre des sourcils) ne passent devant.
 */
export function eyesOverHair(atlas: PortraitAtlas, layers: readonly Layer[]): Layer[] {
  const rule = atlas.eyesOverHair;
  if (rule === undefined) return [...layers];
  let last = -1;
  layers.forEach((layer, index) => {
    if (rule.over.includes(layer.group)) last = index;
  });
  if (last < 0) return [...layers];
  const image = new Uint32Array(PIXELS);
  let any = false;
  for (let i = 0; i < PIXELS; i++) {
    let top = -1;
    for (let k = layers.length - 1; k >= 0; k--) {
      if (alphaOf(layers[k]?.image[i] ?? 0) !== 0) {
        top = k;
        break;
      }
    }
    const covering = top < 0 ? undefined : layers[top];
    if (covering === undefined || !rule.over.includes(covering.group)) continue;
    // Le calque visible sans la mèche.
    const below = layers
      .slice(0, top)
      .findLast((layer) => !rule.over.includes(layer.group) && alphaOf(layer.image[i] ?? 0) !== 0);
    if (below === undefined || !rule.groups.includes(below.group)) continue;
    if (!isInk(atlas, below.roles?.[i] ?? 0)) continue;
    image[i] = below.image[i] ?? 0;
    any = true;
  }
  if (!any) return [...layers];
  const ink: Layer = { name: EYES_OVER_HAIR, group: rule.groups[0] ?? EYES_OVER_HAIR, image };
  return [...layers.slice(0, last + 1), ink, ...layers.slice(last + 1)];
}

/** Ce que le nettoyage des cheveux sait de la configuration. */
export interface HairContext {
  /** La coiffure est celle du gabarit (ses calques dessinés). */
  readonly sameHair: boolean;
  /** L'habit est celui du gabarit. */
  readonly sameClothes: boolean;
  /** La coiffure est ajustée rangée par rangée (le ras) : ses fragments sont voulus. */
  readonly scanline: boolean;
  /** Les rangées des yeux et de la bouche dans la toile finale, cadrage compris. */
  readonly eyeRow: number;
  readonly mouthRow: number;
}

/** Les composantes à huit voisins des pixels marqués (1) d'un masque, en ordre de la toile. */
function components8(mask: Uint8Array): number[][] {
  const seen = new Uint8Array(PIXELS);
  const stack = new Int32Array(PIXELS);
  const result: number[][] = [];
  for (let start = 0; start < PIXELS; start++) {
    if (mask[start] !== 1 || seen[start] === 1) continue;
    const part: number[] = [];
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    while (top > 0) {
      const i = stack[--top] ?? 0;
      part.push(i);
      const x = i % SIZE;
      for (let dy = -SIZE; dy <= SIZE; dy += SIZE) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy + dx;
          const nx = x + dx;
          if (nx < 0 || nx >= SIZE || j < 0 || j >= PIXELS) continue;
          if (mask[j] !== 1 || seen[j] === 1) continue;
          seen[j] = 1;
          stack[top++] = j;
        }
      }
    }
    result.push(part);
  }
  return result;
}

/**
 * Les fragments de cheveux détachés (défauts 6, 13, 15 et 20 du premier tour) : les composantes
 * visibles des cheveux (à huit voisins, la barbe les reliant) qui ne touchent pas la masse
 * principale se retirent de tous les calques des cheveux quand elles font moins de `minSize`
 * pixels, quand une coiffure de la bibliothèque les laisse tout entières sous la ligne des yeux,
 * petites (les amas du bébé « herisse » sur les joues ; non le pan de cheveux longs que l'oreille
 * « décollées » sépare de la masse, défaut 6 du second tour), ou quand la coiffure du gabarit, dessinée sur son
 * habit, les laisse sous la bouche sur un autre habit (les mèches de la femme « boucle » sur le
 * col). Ce que les cheveux couvraient se voit.
 */
export function hairCleanup(
  atlas: PortraitAtlas,
  layers: readonly Layer[],
  context: HairContext,
): Layer[] {
  const rule = atlas.hairCleanup;
  if (rule === undefined || context.scanline) return [...layers];
  const owner = owners(layers);
  const isHair = layers.map((layer) => rule.hair.includes(layer.group));
  const isLinked = layers.map(
    (layer, index) => (isHair[index] ?? false) || rule.joins.includes(layer.group),
  );
  const hair = new Uint8Array(PIXELS);
  const linked = new Uint8Array(PIXELS);
  let count = 0;
  for (let i = 0; i < PIXELS; i++) {
    const index = owner[i] ?? -1;
    if (index < 0) continue;
    if (isHair[index] ?? false) {
      hair[i] = 1;
      count++;
    }
    if (isLinked[index] ?? false) linked[i] = 1;
  }
  if (count === 0) return [...layers];
  const parts = components8(linked).map((part) => ({
    part,
    hair: part.filter((i) => hair[i] === 1),
  }));
  // La masse principale : la composante qui a le plus de cheveux.
  const main = parts.reduce((best, item) => (item.hair.length > best.hair.length ? item : best));
  const removed = new Uint8Array(PIXELS);
  let any = false;
  for (const item of parts) {
    if (item === main || item.hair.length === 0) continue;
    const top = Math.min(...item.part.map((i) => Math.floor(i / SIZE)));
    const small = item.part.length < rule.minSize;
    // La taille des cheveux de la composante, non celle de la barbe qui la relie.
    const belowEyes =
      !context.sameHair && top > context.eyeRow && item.hair.length <= rule.belowEyes.maxSize;
    const foreign =
      context.sameHair &&
      !context.sameClothes &&
      item.part.length <= rule.foreignClothes.maxSize &&
      top > context.mouthRow;
    if (!small && !belowEyes && !foreign) continue;
    for (const i of item.hair) removed[i] = 1;
    any = true;
  }
  if (!any) return [...layers];
  return layers.map((layer) => {
    if (!rule.hair.includes(layer.group)) return layer;
    const image = layer.image.slice();
    for (let i = 0; i < PIXELS; i++) if (removed[i] === 1) image[i] = 0;
    return { ...layer, image };
  });
}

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
  const steps = [-1, 1, -SIZE, SIZE];
  while (stack.length > 0) {
    const i = stack.pop() ?? 0;
    const x = i % SIZE;
    for (const step of steps) {
      const j = i + step;
      if (j < 0 || j >= PIXELS || (step === -1 && x === 0) || (step === 1 && x === SIZE - 1)) {
        continue;
      }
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
