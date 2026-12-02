/**
 * Le perfectionnement de Portrait64 (tâche 2b.9, ADR 0023, § 4) : les règles qui corrigent ce que
 * le générateur de Python laisse voir, chacune déclarée par une clé facultative de
 * data/portrait64.json et inscrite au registre des écarts (tools/portrait64/divergences.json).
 * Sans sa clé, une règle ne fait rien : l'import fidèle, le registre défait, rend l'image de Python.
 *
 * Fonctions pures sur les calques composés : aucune couleur hors des tables de rôles des données.
 *
 * Elles se composent sur le fil principal, pendant le rendu de la fiche (ADR 0024, § 3) : leurs
 * boucles sur les pixels n'appellent ni fermeture ni méthode de tableau et n'allouent rien par
 * pixel ; le calque visible de chaque pixel (`owners`) se calcule une fois par règle, en boucle
 * directe (relecture de 2b.9, problème 5).
 */
import type { Portrait64Rig } from '../../core/data/portrait64';
import { entryOf } from './atlas';
import { inSpans, PIXELS, SIZE } from './canvas';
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
 * Les rôles d'une table (0 à 255) qui tombent dans ces plages : 1 dedans. Une recherche par pixel
 * au lieu d'un parcours des plages.
 */
function spanTable(spans: readonly (readonly [number, number])[]): Uint8Array {
  const table = new Uint8Array(256);
  for (let role = 0; role < 256; role++) if (inSpans(role, spans)) table[role] = 1;
  return table;
}

/** Les rôles d'encre (ni transparent, ni de la peau) : 1 pour chacun. */
function inkTable(atlas: PortraitAtlas): Uint8Array {
  const table = spanTable(atlas.roles.skin);
  for (let role = 0; role < 256; role++) table[role] = role !== 0 && table[role] === 0 ? 1 : 0;
  return table;
}

/** Les pixels opaques d'un calque marqués à 1 dans le masque (l'alpha est binaire). */
function markOpaque(mask: Uint8Array, image: Uint32Array): void {
  for (let i = 0; i < PIXELS; i++) if ((image[i] ?? 0) >>> 24 !== 0) mask[i] = 1;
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
  for (const { group, image } of layers) if (groups.includes(group)) markOpaque(mask, image);
  for (let step = 0; step < grow; step++) {
    const next = mask.slice();
    for (let y = 0; y < SIZE; y++) {
      const top = y > 0 ? y - 1 : y;
      const bottom = y < SIZE - 1 ? y + 1 : y;
      for (let x = 0; x < SIZE; x++) {
        if (mask[y * SIZE + x] === 1) continue;
        const left = x > 0 ? x - 1 : x;
        const right = x < SIZE - 1 ? x + 1 : x;
        search: for (let ny = top; ny <= bottom; ny++) {
          for (let nx = left; nx <= right; nx++) {
            if (mask[ny * SIZE + nx] === 1) {
              next[y * SIZE + x] = 1;
              break search;
            }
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
  const skin = spanTable(atlas.roles.skin);
  const candidates = new Uint8Array(PIXELS);
  // Les pixels que porte déjà un calque d'en dessous, calque après calque.
  const below = new Uint8Array(PIXELS);
  for (const layer of layers) {
    const { image, roles } = layer;
    if (rule.groups.includes(layer.group) && roles !== undefined) {
      for (let i = 0; i < PIXELS; i++) {
        if ((image[i] ?? 0) >>> 24 === 0 || skin[roles[i] ?? 0] === 0 || below[i] === 1) continue;
        candidates[i] = 1;
      }
    }
    markOpaque(below, image);
  }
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

/**
 * La peau qui cède à l'encre (défaut 3 du premier tour) : un calque d'un groupe de
 * `groups.yieldsTo` ne pose pas ses rôles de peau là où un calque déjà posé des groupes nommés a
 * de l'encre. Le contexte de peau des sourcils du vieux effaçait le contour haut des yeux ronds ;
 * l'encre des sourcils, elle, reste au-dessus.
 */
export function yieldTo(atlas: PortraitAtlas, layers: readonly Layer[]): Layer[] {
  const rule = atlas.groups.yieldsTo;
  if (rule === undefined) return [...layers];
  const inks = inkTable(atlas);
  const skin = spanTable(atlas.roles.skin);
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
      const under = below.roles;
      if (!over.includes(below.group) || under === undefined) continue;
      for (let i = 0; i < PIXELS; i++) if (inks[under[i] ?? 0] === 1) ink[i] = 1;
    }
    const image = layer.image.slice();
    const kept = roles.slice();
    for (let i = 0; i < PIXELS; i++) {
      if (ink[i] === 1 && skin[kept[i] ?? 0] === 1) {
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
  const isOver = layers.map((layer) => rule.over.includes(layer.group));
  const last = isOver.lastIndexOf(true);
  if (last < 0) return [...layers];
  const isEyes = layers.map((layer) => rule.groups.includes(layer.group));
  const inks = inkTable(atlas);
  const owner = owners(layers);
  const image = new Uint32Array(PIXELS);
  let any = false;
  for (let i = 0; i < PIXELS; i++) {
    const top = owner[i] ?? -1;
    if (top < 0 || !isOver[top]) continue;
    // Le calque visible sans la mèche.
    let k = top - 1;
    while (k >= 0 && (isOver[k] || (layers[k]?.image[i] ?? 0) >>> 24 === 0)) k--;
    if (k < 0 || !isEyes[k]) continue;
    const below = layers[k];
    if (inks[below.roles?.[i] ?? 0] !== 1) continue;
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

/**
 * Les composantes à huit voisins des pixels marqués (1) d'un masque, numérotées dans l'ordre de la
 * toile : le numéro de chaque pixel (-1 hors du masque) et, pour chacune, la rangée de son premier
 * pixel, la plus haute.
 */
function components8(mask: Uint8Array): { readonly label: Int16Array; readonly tops: number[] } {
  const label = new Int16Array(PIXELS).fill(-1);
  const stack = new Int32Array(PIXELS);
  const tops: number[] = [];
  for (let start = 0; start < PIXELS; start++) {
    if (mask[start] !== 1 || label[start] !== -1) continue;
    const id = tops.length;
    tops.push(Math.floor(start / SIZE));
    let top = 0;
    stack[top++] = start;
    label[start] = id;
    while (top > 0) {
      const i = stack[--top] ?? 0;
      const x = i % SIZE;
      for (let dy = -SIZE; dy <= SIZE; dy += SIZE) {
        for (let dx = -1; dx <= 1; dx++) {
          const j = i + dy + dx;
          const nx = x + dx;
          if (nx < 0 || nx >= SIZE || j < 0 || j >= PIXELS) continue;
          if (mask[j] !== 1 || label[j] !== -1) continue;
          label[j] = id;
          stack[top++] = j;
        }
      }
    }
  }
  return { label, tops };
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
  const owner = owners(layers, rule.ignore);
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
  const { label, tops } = components8(linked);
  // La taille de chaque composante, et ses pixels de cheveux.
  const sizes = new Int32Array(tops.length);
  const hairs = new Int32Array(tops.length);
  for (let i = 0; i < PIXELS; i++) {
    const id = label[i] ?? -1;
    if (id < 0) continue;
    sizes[id]++;
    if (hair[i] === 1) hairs[id]++;
  }
  // La masse principale : la composante qui a le plus de cheveux, la première à égalité.
  let main = 0;
  for (let id = 1; id < tops.length; id++) if (hairs[id] > hairs[main]) main = id;
  const gone = new Uint8Array(tops.length);
  let any = false;
  for (let id = 0; id < tops.length; id++) {
    const top = tops[id] ?? 0;
    const size = sizes[id];
    const count = hairs[id];
    if (id === main || count === 0) continue;
    const small = size < rule.minSize;
    // La taille des cheveux de la composante, non celle de la barbe qui la relie.
    const belowEyes = !context.sameHair && top > context.eyeRow && count <= rule.belowEyes.maxSize;
    const foreign =
      context.sameHair &&
      !context.sameClothes &&
      size <= rule.foreignClothes.maxSize &&
      top > context.mouthRow;
    if (!small && !belowEyes && !foreign) continue;
    gone[id] = 1;
    any = true;
  }
  if (!any) return [...layers];
  return layers.map((layer) => {
    if (!rule.hair.includes(layer.group)) return layer;
    const image = layer.image.slice();
    for (let i = 0; i < PIXELS; i++) {
      if (hair[i] === 1 && gone[label[i] ?? 0] === 1) image[i] = 0;
    }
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
  const isSkin = layers.map((layer) => rule.groups.includes(layer.group));
  const isHair = layers.map((layer) => rule.hair.includes(layer.group));
  /** Le pixel est-il un cheveu visible ? */
  const hairAt = (j: number) => {
    const index = owner[j] ?? -1;
    return index >= 0 && isHair[index];
  };
  const changes: [number, number][] = [];
  for (let i = 0; i < PIXELS; i++) {
    const index = owner[i] ?? -1;
    if (index < 0 || index > top || !isSkin[index]) continue;
    const x = i % SIZE;
    if (x === 0 || x === SIZE - 1 || i < SIZE || i >= PIXELS - SIZE) continue;
    const enclosed =
      hairAt(i - SIZE - 1) &&
      hairAt(i - SIZE) &&
      hairAt(i - SIZE + 1) &&
      hairAt(i - 1) &&
      hairAt(i + 1) &&
      hairAt(i + SIZE - 1) &&
      hairAt(i + SIZE) &&
      hairAt(i + SIZE + 1);
    if (!enclosed) continue;
    // Les couleurs des voisins, dans l'ordre de la toile.
    const counts = new Map<number, number>();
    for (let dy = -SIZE; dy <= SIZE; dy += SIZE) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const j = i + dy + dx;
        const colour = layers[owner[j] ?? 0]?.image[j] ?? 0;
        counts.set(colour, (counts.get(colour) ?? 0) + 1);
      }
    }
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

/**
 * Les quatre voisins d'un pixel dans la toile, à gauche, à droite, au-dessus, au-dessous, écrits
 * dans `out` ; leur nombre.
 */
function neighbours(i: number, out: Int32Array): number {
  const x = i % SIZE;
  let count = 0;
  if (x > 0) out[count++] = i - 1;
  if (x < SIZE - 1) out[count++] = i + 1;
  if (i >= SIZE) out[count++] = i - SIZE;
  if (i < PIXELS - SIZE) out[count++] = i + SIZE;
  return count;
}

/**
 * Le groupe du calque qui pose chaque pixel visible, -1 où le portrait est transparent : son rang
 * dans `layers`. Les calques des groupes de `skip` ne comptent pas (les rangs ne changent pas),
 * comme si leurs images étaient vides (`withoutGroups`).
 */
export function owners(layers: readonly Layer[], skip?: readonly string[]): Int16Array {
  const owner = new Int16Array(PIXELS).fill(-1);
  for (let index = 0; index < layers.length; index++) {
    const { group, image } = layers[index];
    if (skip?.includes(group) === true) continue;
    for (let i = 0; i < PIXELS; i++) if ((image[i] ?? 0) >>> 24 !== 0) owner[i] = index;
  }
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
  const open = new Uint8Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) {
    if ((owner[i] ?? 0) < 0 || (through !== null && through[i] === 1)) open[i] = 1;
  }
  const outside = new Uint8Array(PIXELS);
  const stack = new Int32Array(PIXELS);
  let top = 0;
  for (let i = 0; i < PIXELS; i++) {
    const x = i % SIZE;
    const edge = x === 0 || x === SIZE - 1 || i < SIZE || i >= PIXELS - SIZE;
    if (edge && open[i] === 1) {
      outside[i] = 1;
      stack[top++] = i;
    }
  }
  const around = new Int32Array(4);
  while (top > 0) {
    const i = stack[--top] ?? 0;
    const count = neighbours(i, around);
    for (let n = 0; n < count; n++) {
      const j = around[n] ?? 0;
      if (open[j] === 1 && outside[j] === 0) {
        outside[j] = 1;
        stack[top++] = j;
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
  const next = new Int32Array(4);
  for (let start = 0; start < PIXELS; start++) {
    if ((owner[start] ?? 0) >= 0 || outside[start] !== 0 || done[start] !== 0) continue;
    const pixels: number[] = [];
    const around = new Set<string>();
    const todo = [start];
    done[start] = 1;
    while (todo.length > 0) {
      const i = todo.pop() ?? 0;
      pixels.push(i);
      const count = neighbours(i, next);
      for (let n = 0; n < count; n++) {
        const j = next[n] ?? 0;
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
  const owner = owners(layers, rule.ignore);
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
      while (index >= 0 && (through(index) || (shown[index]?.image[i] ?? 0) >>> 24 === 0));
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
