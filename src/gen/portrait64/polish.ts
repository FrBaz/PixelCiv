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
  for (const group of atlas.beardSkinClip?.groups ?? []) kept.add(group);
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
 * barbe pleine), élargie de `grow` pixels ; un pixel ôté qui tombe dans un trou enclos du portrait
 * rogné y revient (défaut 12 du second tour : le rognage ouvrait des jours entre les mèches et la
 * joue), seul le débord sur le fond extérieur restant ôté.
 */
export function beardClip(atlas: PortraitAtlas, layers: readonly Layer[]): Layer[] {
  const rule = atlas.beardClip;
  if (rule === undefined || !layers.some((layer) => rule.groups.includes(layer.group))) {
    return [...layers];
  }
  const mask = silhouette(layers, rule.within, rule.grow);
  const clipped = layers.map((layer) => {
    if (!rule.groups.includes(layer.group)) return layer;
    const image = layer.image.slice();
    for (let i = 0; i < PIXELS; i++) if (mask[i] === 0) image[i] = 0;
    return { ...layer, image };
  });
  // Un pixel ôté qui tombe dans un trou enclos du portrait rogné y revient (défaut 12 du tour 2).
  const owner = owners(clipped);
  const outside = outsideOf(owner);
  clipped.forEach((layer, index) => {
    if (!rule.groups.includes(layer.group)) return;
    const source = layers[index].image;
    for (let i = 0; i < PIXELS; i++) {
      if (mask[i] === 0 && (owner[i] ?? 0) < 0 && outside[i] === 0) layer.image[i] = source[i] ?? 0;
    }
  });
  return clipped;
}

/**
 * La peau de la barbe ajustée qui dépasse sur le fond (défaut 9 du second tour) : chez un gabarit
 * dont la barbe s'ajuste au visage (`beardWarp`), les pixels de peau des calques de
 * `beardSkinClip.groups` qu'aucun calque ne porte dessous et qu'un chemin de quatre voisins, par le
 * fond ou par eux, relie au bord de la toile s'ôtent ; puis les pixels de contour qui les bordaient
 * et ne bordent plus aucun autre pixel de la barbe. La barbe longue, dessinée pour le vieux, faisait
 * des bosses couleur peau à côté des joues de l'homme ; le vieux, lui, garde sa barbe.
 */
export function beardSkinClip(
  atlas: PortraitAtlas,
  rig: Portrait64Rig,
  layers: readonly Layer[],
): Layer[] {
  const rule = atlas.beardSkinClip;
  if (rule === undefined || !rig.beardWarp) return [...layers];
  const candidates = new Uint8Array(PIXELS);
  layers.forEach((layer, index) => {
    const roles = layer.roles;
    if (!rule.groups.includes(layer.group) || roles === undefined) return;
    for (let i = 0; i < PIXELS; i++) {
      if (alphaOf(layer.image[i] ?? 0) === 0 || !inSpans(roles[i] ?? 0, atlas.roles.skin)) continue;
      if (layers.slice(0, index).some((below) => alphaOf(below.image[i] ?? 0) !== 0)) continue;
      candidates[i] = 1;
    }
  });
  if (!candidates.includes(1)) return [...layers];
  const reached = outsideOf(owners(layers), candidates);
  const removed = new Uint8Array(PIXELS);
  let gone = false;
  for (let i = 0; i < PIXELS; i++) {
    if (candidates[i] === 1 && reached[i] === 1) {
      removed[i] = 1;
      gone = true;
    }
  }
  if (!gone) return [...layers];
  // Ce qui reste de la barbe hors contour, pour savoir quels contours bordent encore quelque chose.
  const beard = new Uint8Array(PIXELS);
  for (const layer of layers) {
    if (!rule.groups.includes(layer.group) || layer.roles === undefined) continue;
    for (let i = 0; i < PIXELS; i++) {
      const role = layer.roles[i] ?? 0;
      if (removed[i] === 0 && role !== 0 && role !== rule.contour) beard[i] = 1;
    }
  }
  const touches = (mask: Uint8Array, i: number) => {
    const x = i % SIZE;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const j = i + dy * SIZE + dx;
        if ((dx !== 0 || dy !== 0) && x + dx >= 0 && x + dx < SIZE && j >= 0 && j < PIXELS) {
          if (mask[j] === 1) return true;
        }
      }
    }
    return false;
  };
  return layers.map((layer) => {
    const roles = layer.roles;
    if (!rule.groups.includes(layer.group) || roles === undefined) return layer;
    const image = layer.image.slice();
    const kept = roles.slice();
    for (let i = 0; i < PIXELS; i++) {
      const orphan =
        kept[i] === rule.contour && touches(removed, i) && !touches(beard, i) && removed[i] === 0;
      if (removed[i] === 1 || orphan) {
        image[i] = 0;
        kept[i] = 0;
      }
    }
    return { ...layer, image, roles: kept };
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
 * col). Ce que les cheveux couvraient se voit. Les composantes se comptent sans les calques des
 * groupes de `ignore`, les accessoires : la boucle d'oreille posée sur une mèche la coupait, et
 * le morceau détaché s'effaçait, ouvrant le fond à côté de la joue (défaut 1 du tour 3).
 */
export function hairCleanup(
  atlas: PortraitAtlas,
  layers: readonly Layer[],
  context: HairContext,
): Layer[] {
  const rule = atlas.hairCleanup;
  if (rule === undefined || context.scanline) return [...layers];
  // Les composantes telles qu'elles seraient sans les accessoires (tour 3) : une boucle d'oreille
  // posée sur une mèche la coupait en deux, et le morceau détaché s'effaçait.
  const owner = owners(withoutGroups(layers, rule.ignore));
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

/**
 * Les calques tels que le portrait les poserait sans ceux des groupes donnés : leurs images
 * vidées, les rangs des autres gardés.
 */
export function withoutGroups(
  layers: readonly Layer[],
  groups: readonly string[] | undefined,
): readonly Layer[] {
  if (groups === undefined || groups.length === 0) return layers;
  return layers.map((layer) =>
    groups.includes(layer.group) ? { ...layer, image: new Uint32Array(PIXELS) } : layer,
  );
}

/**
 * Les pixels de peau cernés de cheveux (défaut 5 du tour 3) : un pixel visible d'un calque de
 * `skinInHair.groups` (l'oreille, le cou) dont les huit voisins sont des cheveux visibles prend la
 * couleur la plus fréquente de ses voisins (la première dans l'ordre de la toile à égalité),
 * posée dans le dernier calque des cheveux. La mèche « boucle » du bébé laissait passer un pixel
 * de l'oreille entre ses boucles ; la tête, elle, n'en est pas : le cuir chevelu que le duvet du
 * bébé laisse voir est voulu.
 */
export function skinInHair(atlas: PortraitAtlas, layers: readonly Layer[]): Layer[] {
  const rule = atlas.skinInHair;
  if (rule === undefined) return [...layers];
  let top = -1;
  layers.forEach((layer, index) => {
    if (rule.hair.includes(layer.group)) top = index;
  });
  if (top < 0) return [...layers];
  const owner = owners(layers);
  const groupAt = (i: number): string | undefined => {
    const index = owner[i] ?? -1;
    return index < 0 ? undefined : layers[index]?.group;
  };
  const changes: [number, number][] = [];
  for (let i = 0; i < PIXELS; i++) {
    const index = owner[i] ?? -1;
    const group = groupAt(i);
    if (index < 0 || index > top || group === undefined || !rule.groups.includes(group)) continue;
    const x = i % SIZE;
    if (x === 0 || x === SIZE - 1 || i < SIZE || i >= PIXELS - SIZE) continue;
    const counts = new Map<number, number>();
    let enclosed = true;
    for (let dy = -SIZE; dy <= SIZE && enclosed; dy += SIZE) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const j = i + dy + dx;
        const neighbour = groupAt(j);
        if (neighbour === undefined || !rule.hair.includes(neighbour)) {
          enclosed = false;
          break;
        }
        const colour = layers[owner[j] ?? 0]?.image[j] ?? 0;
        counts.set(colour, (counts.get(colour) ?? 0) + 1);
      }
    }
    if (!enclosed) continue;
    let best = 0;
    let most = 0;
    for (const [colour, count] of counts) {
      if (count > most) {
        best = colour;
        most = count;
      }
    }
    changes.push([i, best]);
  }
  if (changes.length === 0) return [...layers];
  return layers.map((layer, index) => {
    if (index !== top) return layer;
    const image = layer.image.slice();
    for (const [i, colour] of changes) image[i] = colour;
    return { name: layer.name, group: layer.group, image };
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
 * L'intérieur d'un calque en rôles (les verres d'une monture) : ses pixels transparents qu'aucun
 * chemin de quatre voisins par des pixels transparents ne relie au bord de la toile ; 1 dedans.
 */
export function interiorOf(roles: Uint8Array): Uint8Array {
  const owner = new Int16Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) owner[i] = (roles[i] ?? 0) === 0 ? -1 : 0;
  const outside = outsideOf(owner);
  const inside = new Uint8Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) if ((owner[i] ?? 0) < 0 && outside[i] === 0) inside[i] = 1;
  return inside;
}

/**
 * Les pixels qu'un chemin de quatre voisins relie au bord de la toile, par des pixels transparents
 * ou par ceux que `through` marque (1).
 */
function outsideOf(owner: Int16Array, through: Uint8Array | null = null): Uint8Array {
  const outside = new Uint8Array(PIXELS);
  const open = (i: number) => (owner[i] ?? 0) < 0 || through?.[i] === 1;
  const stack: number[] = [];
  for (let k = 0; k < SIZE; k++) {
    for (const i of [k, (SIZE - 1) * SIZE + k, k * SIZE, k * SIZE + SIZE - 1]) {
      if (open(i) && outside[i] === 0) {
        outside[i] = 1;
        stack.push(i);
      }
    }
  }
  while (stack.length > 0) {
    const i = stack.pop() ?? 0;
    for (const j of neighbours(i)) {
      if (open(j) && outside[j] === 0) {
        outside[j] = 1;
        stack.push(j);
      }
    }
  }
  return outside;
}

/**
 * Les trous enclos d'un portrait : les composantes de pixels transparents (quatre voisins)
 * qu'aucun chemin ne relie au bord de la toile, chacune avec les groupes des calques qui la
 * bordent.
 */
export function enclosedHoles(
  layers: readonly Layer[],
): { readonly pixels: number[]; readonly around: Set<string> }[] {
  return holesOf(layers, owners(layers));
}

/** Les trous enclos d'un portrait dont `owner` donne le calque visible de chaque pixel. */
function holesOf(
  layers: readonly Layer[],
  owner: Int16Array,
): { readonly pixels: number[]; readonly around: Set<string> }[] {
  const outside = outsideOf(owner);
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

/** Le trou borde-t-il un groupe de chaque liste de `needs`, et seulement des groupes de `within` ? */
function matches(
  rule: { readonly needs: readonly (readonly string[])[]; readonly within: readonly string[] },
  size: number,
  maxSize: number,
  groups: readonly string[],
): boolean {
  return (
    size <= maxSize &&
    rule.needs.every((wanted) => groups.some((group) => wanted.includes(group))) &&
    groups.every((group) => rule.within.includes(group))
  );
}

/**
 * Les trous des raccords (défauts 1 et 14 du premier tour) : un trou enclos de `maxSize` pixels au
 * plus, qui borde au moins un groupe du visage et seulement des groupes du visage ou des
 * cheveux, se bouche de la couleur d'un rôle de la peau du crâne (l'ombre de la peau). Le fond de
 * la fiche s'y voyait : entre l'oreille et la joue, entre la barbe et la bouche. Les jours plus
 * grands, entre une chevelure et la mâchoire, et ceux des boucles, que seuls les cheveux bordent,
 * restent. Les trous du menton (`chin`, règle par règle) se bouchent de même ; les jours de l'habit
 * (`clothes`), de l'ombre du tissu, prise dans la table du calque de son groupe (`tableOf`).
 * Les trous se cherchent sans les calques des groupes de `ignore`, les accessoires, et le
 * bouchage ne se peint pas sur eux (défaut 1 du tour 3 : un trou que bordait la boucle d'oreille
 * restait ouvert).
 *
 * Les trous des raccords de la barbe (`seeThrough`) se cherchent encore sans les calques de
 * l'habit, posé sous la tête, et se bouchent de même là où l'habit s'y montre (défaut 4 du tour
 * 5) : chez l'homme à moustache en capuche, le pixel (40, 38), enclos par la tête, la moustache et
 * le cou ou la barbe, montrait le tissu de la capuche au milieu du visage, quand la tunique, qui ne
 * le couvre pas, y laisse un trou bouché de peau. Sans moustache, ce pixel rejoint le dehors et
 * l'habit reste ; l'habit vu entre les mèches de la barbe, que la tête ne borde pas, reste aussi.
 */
export function holeFill(
  atlas: PortraitAtlas,
  rig: Portrait64Rig,
  layers: readonly Layer[],
  lut: LutOf,
  tableOf: (group: string) => number | undefined,
): Layer | null {
  const rule = atlas.holeFill;
  if (rule === undefined) return null;
  const skull = rig.parts.find((part) => part.group === atlas.groups.skull);
  if (skull === undefined) return null;
  const fill = lut(skull.table, HOLES)[rule.role] ?? 0;
  const clothes = rule.clothes;
  const clothesTable = clothes === undefined ? undefined : tableOf(clothes.group);
  const cloth =
    clothes === undefined || clothesTable === undefined
      ? undefined
      : (lut(clothesTable, HOLES)[clothes.role] ?? 0);
  const covered = silhouette(layers, rule.ignore ?? [], 0);
  const image = new Uint32Array(PIXELS);
  let filled = false;
  /** Le trou borde-t-il le visage, et seulement le visage ou les cheveux ? */
  const inFace = (size: number, groups: readonly string[]) =>
    size <= rule.maxSize &&
    groups.some((group) => rule.face.includes(group)) &&
    groups.every((group) => rule.face.includes(group) || rule.hair.includes(group));
  // Les trous du menton (défaut 10 du second tour, défaut 2 du troisième) : bordés par le cou et
  // par la tête ou la barbe, ou par l'habit et par la tête.
  const underChin = (size: number, groups: readonly string[]) =>
    (rule.chin ?? []).some((chin) => matches(chin, size, chin.maxSize, groups));
  const shown = withoutGroups(layers, rule.ignore);
  const owner = owners(shown);
  for (const { pixels, around } of holesOf(shown, owner)) {
    const groups = [...around];
    const face = inFace(pixels.length, groups) || underChin(pixels.length, groups);
    // Les jours de l'habit (défaut 7 du troisième tour) : bordés par l'habit seul, ou avec la
    // barbe ou l'oreille.
    const inClothes =
      clothes !== undefined &&
      cloth !== undefined &&
      matches(clothes, pixels.length, clothes.maxSize, groups);
    if (!face && !inClothes) continue;
    const colour = face ? fill : (cloth ?? fill);
    for (const i of pixels) {
      if (covered[i] !== 0) continue;
      image[i] = colour;
      filled = true;
    }
  }
  const seeThrough = rule.seeThrough;
  // Sans un calque de chacune des listes de `needs` (sans barbe), aucun trou ne la suit.
  const needed =
    seeThrough?.needs.every((wanted) => layers.some(({ group }) => wanted.includes(group))) ??
    false;
  if (seeThrough !== undefined && needed) {
    // Le calque visible de chaque pixel sans ceux de l'habit : sous un pixel de l'habit, le premier
    // calque d'un autre groupe qui y est opaque.
    const through = (index: number) => seeThrough.groups.includes(shown[index]?.group ?? '');
    const bare = owner.slice();
    for (let i = 0; i < PIXELS; i++) {
      let index = owner[i] ?? -1;
      if (index < 0 || !through(index)) continue;
      do index--;
      while (index >= 0 && (through(index) || alphaOf(shown[index]?.image[i] ?? 0) === 0));
      bare[i] = index;
    }
    for (const { pixels, around } of holesOf(shown, bare)) {
      if (!matches(seeThrough, pixels.length, seeThrough.maxSize, [...around])) continue;
      for (const i of pixels) {
        const index = owner[i] ?? -1;
        if (covered[i] !== 0 || index < 0 || !through(index)) continue;
        image[i] = fill;
        filled = true;
      }
    }
  }
  return filled ? { name: HOLES, group: HOLES, image } : null;
}
