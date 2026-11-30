/**
 * Invariants des défauts nommés de Portrait64 (tâche 2b.9, ADR 0023, § 4 ; requis 4 de la
 * critique) : ce que l'auteur a nommé (yeux et lunettes des bébés et des vieillards, mèches qui
 * débordent), mesuré sur les rôles et le groupe de chaque pixel (probePortrait), et non à l'œil :
 *
 * (a) chaque œil montre au moins INK_MIN pixels d'encre (contour, pupille, iris), une pupille, et
 *     un reflet si sa forme en a un ; les deux yeux ont tous deux de l'iris ou aucun, au plus
 *     INK_GAP pixels d'encre d'écart, et leurs centres à un pixel au plus en hauteur (défaut 2 du
 *     premier tour) ;
 * (b) le centre de chaque verre des lunettes est à un demi-pixel au plus du centre de son œil, les
 *     deux verres à la même hauteur ou penchés comme les yeux, sur le visage ;
 * (c) aucun cheveu ne touche le bord gauche, le bord droit ni le haut de la toile ;
 * (d) aucune mèche avant ne couvre un œil ni sa paupière, ni les joues du vieux ; les cils d'une
 *     fille se voient aux deux yeux ou à aucun ;
 * (e) aucun fragment de cheveux de moins de FRAGMENT_MIN pixels (huit voisins), ni, pour une
 *     coiffure de la bibliothèque, d'amas détaché de BELOW_EYES_MAX pixels de cheveux au plus sous
 *     la ligne des yeux (défaut 6 du premier tour ; un pan plus grand, que l'oreille sépare de la
 *     masse, reste à dessein, défaut 6 du second) ; les cheveux se comptent tels qu'ils seraient
 *     sans les bijoux (ACCESSORY_GROUPS) : une mèche qui passe derrière une boucle d'oreille n'est
 *     pas un fragment (défaut 1 du troisième tour), mais un morceau de mèche que coupent les
 *     lunettes, le cache-œil ou le chapeau en est un (défaut 3 du quatrième) ;
 * (f) toutes les couleurs sont permises par les palettes ;
 * (g) aucun trou enclos (pixels transparents qu'aucun chemin de quatre voisins ne relie au bord)
 *     ne borde que le visage, et aucun de HOLE_MAX pixels au plus ne borde que le visage et les
 *     cheveux, ni que le cou, la tête ou la barbe et l'habit sous le menton, ni que la tête et
 *     l'habit ; aucun de CLOTHES_HOLE_MAX pixels au plus ne borde que l'habit, avec ou sans la
 *     barbe et l'oreille : le fond de la fiche s'y verrait (défauts 1 et 14 du premier tour, 10 du
 *     second, 2 et 7 du troisième) ; aucun pixel de l'habit n'a pour quatre voisins que la tête,
 *     la barbe, la bouche ou le cou, la tête et la barbe comprises : le tissu s'y verrait dans la
 *     barbe (défaut 4 du cinquième) ;
 * (h) aucune encre de l'œil (contour, rôles 40 à 46) n'est sous la peau d'un autre trait
 *     (défaut 3 du premier tour : le contexte de peau des sourcils effaçait le haut des yeux) ;
 * (i) rien d'opaque hors de la silhouette principale (défauts 19 et 20 du premier tour : taches de
 *     contour au coin de la femme, boucles d'oreilles dans le vide).
 */
import { roundHalfEven } from '../../src/core/dmath';
import { bodyRig, SEXES, styleOf, type Portraits } from '../../src/core/data/portraits';
import { entryOf } from '../../src/gen/portrait64/atlas';
import { packRgb, unpackRgb } from '../../src/gen/portrait64/canvas';
import {
  chooseRig,
  composePortrait,
  probePortrait,
  type PortraitProbe,
} from '../../src/gen/portrait64/compose';
import { EYES_OVER_HAIR } from '../../src/gen/portrait64/polish';
import { anchorsOf, colorTable, parseColor } from '../../src/gen/portrait64/recipes';
import type {
  Portrait64Config,
  Portrait64Palettes,
  PortraitAtlas,
  Rgb,
} from '../../src/gen/portrait64/types';

export const SIZE = 64;
const MIDDLE = SIZE / 2;

/** Pixels d'encre (contour, pupille, iris) qu'un œil doit montrer au moins (a). */
export const INK_MIN = 4;
/** Écart le plus grand d'encre entre les deux yeux (a). */
export const INK_GAP = 2;
/** L'encre d'un œil : contour, pupille, iris (a). */
const INK_ROLES = [1, 40, 44, 45, 46];
/** Le reflet (runtime.py : rôle 42). */
const GLINT = 42;
/** Taille d'un fragment de cheveux en dessous de laquelle il est isolé (e). */
export const FRAGMENT_MIN = 3;
/**
 * Taille au plus, en pixels de cheveux, d'un amas détaché sous la ligne des yeux que (e) refuse
 * pour une coiffure de la bibliothèque (défaut 6 du second tour) : les amas à ôter font au plus
 * 15 pixels (les joues du bébé « herisse »), les pans de cheveux longs que l'oreille « décollées »
 * ou « pointues » sépare de la masse, à garder, au moins 29.
 */
export const BELOW_EYES_MAX = 20;
/** La pupille (runtime.py : rôle 40). */
const PUPIL = 40;
/** Les rôles de l'œil, sclère et reflet compris (rôles 40 à 46). */
const EYE_ROLES = [40, 41, 42, 43, 44, 45, 46];
/** Les groupes de la barbe (composer.render_layers), aux tons des cheveux. */
const BEARD_GROUPS = ['sideburns', 'moustache', 'beard'];
/** Les groupes du visage, oreilles et barbe comprises, et les trous qu'on y a bouchés (g). */
const FACE_GROUPS = [
  'head',
  'ears',
  'eyes',
  'nose',
  'mouth',
  'eyebrows',
  'eyelashes',
  'details',
  'freckles',
  'hair_shadow',
  ...BEARD_GROUPS,
  'holes',
];
/** Les groupes des cheveux (g). */
const HAIR_GROUPS = ['hair_front', 'hair_back'];
/**
 * Les groupes qui bordent un trou du menton (g, défaut 10 du second tour) : le cou, et la tête ou
 * la barbe, avec la bouche, la moustache, les favoris et l'habit, mais sans les cheveux.
 */
const CHIN_GROUPS = ['head', 'neck', 'mouth', ...BEARD_GROUPS, 'collar', 'body', 'holes'];
/** Taille au plus d'un trou du raccord d'une mèche et du visage (g). */
export const HOLE_MAX = 5;
/**
 * Les groupes qui bordent un trou du menton dans la capuche (g, défaut 2 du troisième tour) : la
 * tête et l'habit, sans le cou ni les cheveux.
 */
const HOOD_CHIN_GROUPS = ['head', 'neck', 'collar', 'body', 'holes'];
/** Les groupes de l'habit (g). */
const CLOTHES_GROUPS = ['body', 'collar'];
/**
 * Les groupes qui bordent un jour de l'habit (g, défaut 7 du troisième tour) : l'habit, avec la
 * barbe ou l'oreille.
 */
const CLOTHES_HOLE_GROUPS = [...CLOTHES_GROUPS, 'beard', 'ears', 'holes'];
/** Taille au plus d'un jour enclos dans l'habit (g) : la fente de la capuche du jeune en fait 4. */
export const CLOTHES_HOLE_MAX = 4;
/**
 * Les groupes des bijoux, que (e) ignore comme le nettoyage des cheveux (hairCleanup.ignore) : les
 * tracés cuits du cou (collier, foulard), les boucles et le collier de la femme, et les bijoux
 * tracés de la tête (boucles, diadème ; tour 4). Les lunettes, le cache-œil et le chapeau n'en sont
 * pas : un morceau de mèche qu'ils coupent est un fragment.
 */
export const ACCESSORY_GROUPS = ['neck_accessories', 'earrings', 'necklace', 'head_jewels'];

export type Invariant =
  'iris' | 'lunettes' | 'bords' | 'mèches' | 'fragments' | 'couleurs' | 'trous' | 'peau' | 'îlots';

/** Les échecs d'une configuration : chaque invariant manqué, et ce qui le montre. */
export type Failures = Partial<Record<Invariant, string>>;

const mix = (a: Rgb, b: Rgb, t: number): [number, number, number] => [
  roundHalfEven(a[0] * (1 - t) + b[0] * t),
  roundHalfEven(a[1] * (1 - t) + b[1] * t),
  roundHalfEven(a[2] * (1 - t) + b[2] * t),
];

/** Les couleurs que les palettes permettent : tables, ombre du chapeau, sous-peint du col (f). */
export function allowedColors(atlas: PortraitAtlas, palettes: Portrait64Palettes): Set<number> {
  const anchors = anchorsOf(atlas, palettes);
  const allowed = new Set<number>();
  const shadow = anchors.skin[atlas.hat.shadowSlot] ?? [0, 0, 0];
  atlas.tables.forEach((table, index) => {
    const lut = colorTable(atlas, index, palettes, anchors);
    for (const [role] of table.roles) {
      allowed.add(lut[role]);
      if (atlas.roles.skin.some(([low, high]) => role >= low && role <= high)) {
        for (const [, amount] of atlas.hat.shadow) {
          allowed.add(packRgb(...mix(unpackRgb(lut[role]), shadow, amount)));
        }
      }
    }
  });
  const { slots, mix: amounts } = atlas.underpainting;
  const skin = (slot: number) => anchors.skin[slot] ?? [0, 0, 0];
  allowed.add(packRgb(...skin(slots.shade)));
  for (const amount of amounts) {
    allowed.add(packRgb(...mix(skin(slots.base), skin(slots.light), amount)));
  }
  allowed.add(packRgb(...(anchors.cloth[slots.lining] ?? [0, 0, 0])));
  return allowed;
}

/** Le centre de la boîte de pixels donnés, ou null. */
function center(pixels: readonly number[]): [number, number] | null {
  if (pixels.length === 0) return null;
  const xs = pixels.map((i) => i % SIZE);
  const ys = pixels.map((i) => Math.floor(i / SIZE));
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** Composantes connexes d'un ensemble de pixels (quatre ou huit voisins). */
export function components(pixels: ReadonlySet<number>, eight: boolean): number[][] {
  const seen = new Set<number>();
  const result: number[][] = [];
  const steps = eight
    ? [-1, 1, -SIZE, SIZE, -SIZE - 1, -SIZE + 1, SIZE - 1, SIZE + 1]
    : [-1, 1, -SIZE, SIZE];
  for (const start of pixels) {
    if (seen.has(start)) continue;
    const part: number[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length > 0) {
      const i = stack.pop() ?? 0;
      part.push(i);
      for (const step of steps) {
        const j = i + step;
        const dx = Math.abs((j % SIZE) - (i % SIZE));
        if (j < 0 || j >= SIZE * SIZE || dx > 1 || seen.has(j) || !pixels.has(j)) continue;
        seen.add(j);
        stack.push(j);
      }
    }
    result.push(part);
  }
  return result;
}

/**
 * L'intérieur des verres d'un calque de lunettes : les pixels transparents que le fond, rempli
 * depuis le bord de la toile à quatre voisins, n'atteint pas ; un verre par composante.
 */
export function lensInteriors(alpha: (i: number) => boolean): number[][] {
  const outside = new Set<number>();
  const stack: number[] = [];
  for (let k = 0; k < SIZE; k++) {
    for (const i of [k, (SIZE - 1) * SIZE + k, k * SIZE, k * SIZE + SIZE - 1]) {
      if (!alpha(i) && !outside.has(i)) {
        outside.add(i);
        stack.push(i);
      }
    }
  }
  while (stack.length > 0) {
    const i = stack.pop() ?? 0;
    for (const j of [i - 1, i + 1, i - SIZE, i + SIZE]) {
      if (j < 0 || j >= SIZE * SIZE || Math.abs((j % SIZE) - (i % SIZE)) > 1) continue;
      if (alpha(j) || outside.has(j)) continue;
      outside.add(j);
      stack.push(j);
    }
  }
  const inside = new Set<number>();
  for (let i = 0; i < SIZE * SIZE; i++) if (!alpha(i) && !outside.has(i)) inside.add(i);
  return components(inside, false);
}

/** Le gabarit d'une configuration et ses repères au cadrage final (rangées des yeux et de la bouche). */
function finalRows(atlas: PortraitAtlas, config: Portrait64Config) {
  const rig = entryOf(atlas.rigs, chooseRig(atlas, config));
  if (rig === undefined) throw new Error('gabarit absent');
  const eyeY = (rig.eyes[0][1] + rig.eyes[1][1]) / 2;
  const place = (y: number) =>
    rig.frame === null ? y : Math.floor(rig.frame.chin + (y - rig.chin) * rig.frame.scale + 0.5);
  return { eye: place(eyeY), mouth: place(rig.mouth[1]) };
}

/**
 * Les trous enclos d'une sonde : les composantes de pixels transparents (quatre voisins) qu'aucun
 * chemin ne relie au bord de la toile, chacune avec les groupes qui la bordent.
 */
export function holesOf(probe: {
  readonly groups: Uint8Array;
  readonly names: readonly string[];
}): { pixels: number[]; around: Set<string> }[] {
  const opaque = (i: number) => (probe.groups[i] ?? 0) !== 0;
  const transparent = new Set<number>();
  for (let i = 0; i < SIZE * SIZE; i++) if (!opaque(i)) transparent.add(i);
  return components(transparent, false)
    .filter((part) =>
      part.every((i) => {
        const x = i % SIZE;
        const y = Math.floor(i / SIZE);
        return x > 0 && x < SIZE - 1 && y > 0 && y < SIZE - 1;
      }),
    )
    .map((pixels) => {
      const around = new Set<string>();
      for (const i of pixels) {
        for (const j of [i - 1, i + 1, i - SIZE, i + SIZE]) {
          if (opaque(j)) around.add(probe.names[(probe.groups[j] ?? 1) - 1] ?? '');
        }
      }
      return { pixels, around };
    });
}

/**
 * Le groupe visible de chaque pixel d'une sonde (son code, 0 où rien n'est posé), sans les calques
 * des groupes donnés : ce que le portrait montrerait sans eux.
 */
export function groupsWithout(probe: PortraitProbe, ignored: readonly string[]): Uint8Array {
  const groups = new Uint8Array(SIZE * SIZE);
  for (const layer of probe.layers) {
    if (ignored.includes(layer.group)) continue;
    layer.image.forEach((pixel, i) => {
      if (pixel >>> 24 !== 0) groups[i] = (pixel >>> 8) & 255;
    });
  }
  return groups;
}

/**
 * Les pixels qu'un accessoire ouvre sur le fond : opaques dans le portrait sans lui (`bare`,
 * octets RGBA), transparents avec lui (`worn`). Leurs rangs dans l'image.
 */
export function openedBy(
  bare: Uint8Array | Uint8ClampedArray,
  worn: Uint8Array | Uint8ClampedArray,
): number[] {
  const opened: number[] = [];
  for (let i = 0; i < SIZE * SIZE; i++) {
    if ((bare[i * 4 + 3] ?? 0) !== 0 && (worn[i * 4 + 3] ?? 0) === 0) opened.push(i);
  }
  return opened;
}

/** Les trous du visage d'une sonde (g) : leurs pixels. */
export function faceHoles(probe: {
  readonly groups: Uint8Array;
  readonly names: readonly string[];
}): number[] {
  return holesOf(probe)
    .filter(({ pixels, around }) => {
      const groups = [...around];
      if (groups.every((group) => FACE_GROUPS.includes(group))) return true;
      // Un trou sous le menton, entre le cou et la tête ou la barbe : le fond s'y voyait en V.
      const chin =
        around.has('neck') &&
        (around.has('head') || around.has('beard')) &&
        groups.every((group) => CHIN_GROUPS.includes(group));
      if (pixels.length <= HOLE_MAX && chin) return true;
      // Un trou sous le menton entre la tête et la capuche, sans le cou (défaut 2 du tour 3).
      const hood =
        around.has('head') &&
        CLOTHES_GROUPS.some((group) => around.has(group)) &&
        groups.every((group) => HOOD_CHIN_GROUPS.includes(group));
      if (pixels.length <= HOLE_MAX && hood) return true;
      // Un jour dans l'habit, avec ou sans la barbe et l'oreille (défaut 7 du tour 3).
      const clothes =
        CLOTHES_GROUPS.some((group) => around.has(group)) &&
        groups.every((group) => CLOTHES_HOLE_GROUPS.includes(group));
      if (pixels.length <= CLOTHES_HOLE_MAX && clothes) return true;
      return (
        pixels.length <= HOLE_MAX &&
        groups.some((group) => FACE_GROUPS.includes(group)) &&
        groups.every((group) => FACE_GROUPS.includes(group) || HAIR_GROUPS.includes(group))
      );
    })
    .flatMap(({ pixels }) => pixels);
}

/** Les groupes qui enclosent un pixel de l'habit vu dans la barbe (g, défaut 4 du tour 5). */
const FACE_CLOTH_GROUPS = ['head', 'mouth', ...BEARD_GROUPS, 'neck', 'holes'];

/**
 * Les pixels de l'habit vus dans la barbe (g, défaut 4 du tour 5) : visibles, de l'habit, et dont
 * les quatre voisins sont de la tête, de la barbe, de la bouche ou du cou, la tête et la barbe (ou
 * la moustache, ou les favoris) comprises. Chez l'homme à moustache en capuche, la capuche, posée
 * sous la tête, se voyait en (40, 38), entre la tête, la moustache et le cou ou la barbe, où la
 * tunique laisse un trou bouché de peau.
 */
export function clothInFace(probe: {
  readonly groups: Uint8Array;
  readonly names: readonly string[];
}): number[] {
  const nameOf = (i: number) => probe.names[(probe.groups[i] ?? 0) - 1] ?? '';
  const pixels: number[] = [];
  for (let i = 0; i < SIZE * SIZE; i++) {
    const x = i % SIZE;
    if (!CLOTHES_GROUPS.includes(nameOf(i)) || x === 0 || x === SIZE - 1) continue;
    if (i < SIZE || i >= SIZE * (SIZE - 1)) continue;
    const around = [i - 1, i + 1, i - SIZE, i + SIZE].map(nameOf);
    const enclosed = around.every((group) => FACE_CLOTH_GROUPS.includes(group));
    if (enclosed && around.includes('head') && around.some((g) => BEARD_GROUPS.includes(g))) {
      pixels.push(i);
    }
  }
  return pixels;
}

/**
 * Les dents du cou (défaut 5 du tour 5) : les pixels visibles du cou qui pendent sur l'habit, de
 * l'habit à gauche, à droite et dessous. Sous le menton du bébé, le bas du cou finissait en
 * créneaux, des pixels de peau qui pendaient sur l'intérieur noir de la capuche.
 */
export function neckTeeth(probe: {
  readonly groups: Uint8Array;
  readonly names: readonly string[];
}): number[] {
  const nameOf = (i: number) => probe.names[(probe.groups[i] ?? 0) - 1] ?? '';
  const pixels: number[] = [];
  for (let i = SIZE; i < SIZE * (SIZE - 1); i++) {
    const x = i % SIZE;
    if (nameOf(i) !== 'neck' || x === 0 || x === SIZE - 1) continue;
    if ([i - 1, i + 1, i + SIZE].every((j) => CLOTHES_GROUPS.includes(nameOf(j)))) pixels.push(i);
  }
  return pixels;
}

/** Les huit voisins d'un pixel qui s'éloignent du milieu de la toile, de son côté. */
function outward(ink: ReadonlySet<number>, i: number): number[] {
  const x = i % SIZE;
  const step = x < MIDDLE ? -1 : 1;
  const out: number[] = [];
  for (const dy of [-1, 0, 1]) {
    const j = i + dy * SIZE + step;
    if (x + step >= 0 && x + step < SIZE && ink.has(j)) out.push(j);
  }
  return out;
}

/**
 * Les chevrons d'un œil natif (défaut 1 du tour 2) : dans l'encre donnée (l'union du contour des
 * yeux et des cils), les pixels d'où partent, vers l'extérieur de leur côté, deux branches d'au
 * moins deux pixels chacune. Les cils montants de la fille et le coin tombant de l'œil
 * « tombants » partaient du même pixel : l'œil se lisait barré d'une croix.
 */
export function chevrons(ink: ReadonlySet<number>): number[] {
  const branch = (from: number, start: number): number => {
    const seen = new Set([from, start]);
    let length = 1;
    let current = start;
    for (;;) {
      const next = outward(ink, current).filter((j) => !seen.has(j));
      if (next.length !== 1) return length;
      current = next[0] ?? current;
      seen.add(current);
      length++;
    }
  };
  return [...ink].filter(
    (i) => outward(ink, i).filter((start) => branch(i, start) >= 2).length >= 2,
  );
}

/**
 * Les problèmes des sourcils d'un gabarit à yeux natifs (défauts 2 et 3 du tour 2) : de chaque
 * côté, l'encre du sourcil (les pixels que son style change au regard du style « aucun »), son
 * nombre de pixels, ses amas (huit voisins) et l'écart entre son bas, au droit de l'œil, et le
 * haut de l'encre de l'œil. Les sourcils réduits penchaient d'une rangée au-dessus d'yeux de
 * niveau, et la réduction en laissait des points épars, dissemblables d'un œil à l'autre.
 */
export function browProblems(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
): string[] {
  const probe = probePortrait(atlas, config, palettes, { freckles: false });
  const bare = probePortrait(atlas, { ...config, eyebrows: 'aucun' }, palettes, {
    freckles: false,
  });
  const eyes = probe.names.indexOf(atlas.groups.eyes) + 1;
  const sides = [0, 1].map((side) => {
    const mine = (i: number) => (i % SIZE < MIDDLE ? 0 : 1) === side;
    const ink = new Set<number>();
    const eye: number[] = [];
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (!mine(i)) continue;
      if (probe.roles[i] !== bare.roles[i]) ink.add(i);
      const role = probe.roles[i] ?? 0;
      if (probe.groups[i] === eyes && (role === 1 || EYE_ROLES.includes(role))) eye.push(i);
    }
    const xs = eye.map((i) => i % SIZE);
    const top = Math.min(...eye.map((i) => Math.floor(i / SIZE)));
    const [x0, x1] = [Math.min(...xs) - 1, Math.max(...xs) + 1];
    const above = [...ink].filter((i) => i % SIZE >= x0 && i % SIZE <= x1);
    const bottom = Math.max(...above.map((i) => Math.floor(i / SIZE)));
    return { ink: ink.size, parts: components(ink, true).length, gap: top - bottom - 1 };
  });
  const [left, right] = sides;
  const problems: string[] = [];
  if (Math.abs(left.ink - right.ink) > 1) {
    problems.push(`encre ${String(left.ink)}/${String(right.ink)}`);
  }
  if (left.parts !== 1 || right.parts !== 1) {
    problems.push(`amas ${String(left.parts)}/${String(right.parts)}`);
  }
  if (left.gap !== right.gap) problems.push(`écarts ${String(left.gap)}/${String(right.gap)}`);
  if (Math.min(left.gap, right.gap) < 1) problems.push('sourcil contre l’œil');
  return problems;
}

/** Le rôle du trait des bouches, leur contour sombre. */
export const MOUTH_INK = 50;

/**
 * Le trait de la bouche d'un portrait (défaut 1 du tour 4) : ses pixels visibles du rôle
 * MOUTH_INK posés par le groupe de la bouche, et le plus faible écart de luminance (Rec. 601, de
 * 0 à 255) entre l'un d'eux et le ton de base de la peau. La réduction du bébé ramenait les
 * tirets de ses bouches « neutre », « sourire » et « sérieuse » à deux points.
 */
export function mouthStroke(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
): { readonly pixels: number[]; readonly contrast: number } {
  const probe = probePortrait(atlas, config, palettes, { freckles: false });
  const image = composePortrait(atlas, config, palettes, { freckles: false });
  const mouth = probe.names.indexOf('mouth') + 1;
  const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
  const [sr, sg, sb] = palettes.skin[0] ?? [0, 0, 0];
  const skin = luma(sr, sg, sb);
  const pixels: number[] = [];
  let contrast = Infinity;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (mouth === 0 || probe.groups[i] !== mouth || probe.roles[i] !== MOUTH_INK) continue;
    pixels.push(i);
    const own = luma(image[i * 4] ?? 0, image[i * 4 + 1] ?? 0, image[i * 4 + 2] ?? 0);
    contrast = Math.min(contrast, skin - own);
  }
  return { pixels, contrast: pixels.length === 0 ? 0 : contrast };
}

/** Le blanc de l'œil : la sclère et le reflet (runtime.py : rôles 41 et 42). */
const EYE_WHITES = [41, 42];

/**
 * Le blanc de chaque œil d'un portrait (défaut 1 du tour 5) : ses pixels visibles de sclère ou de
 * reflet posés par le groupe des yeux, à gauche puis à droite du milieu de la toile. L'œil
 * « etroits » natif du bébé ne gardait sous la paupière que l'iris et la pupille, deux pixels
 * sombres : un trait noir, des yeux qui se lisaient fermés.
 */
export function eyeWhites(atlas: PortraitAtlas, probe: PortraitProbe): [number, number] {
  const eyes = probe.names.indexOf(atlas.groups.eyes) + 1;
  const sides: [number, number] = [0, 0];
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (eyes === 0 || probe.groups[i] !== eyes) continue;
    if (EYE_WHITES.includes(probe.roles[i] ?? 0)) sides[i % SIZE < MIDDLE ? 0 : 1]++;
  }
  return sides;
}

/** La luminance relative d'une couleur (WCAG 2), de 0 à 1. */
function luminance(r: number, g: number, b: number): number {
  const linear = (c: number) => (c <= 10.31475 ? c / 3294.6 : ((c / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** Le rapport de contraste de deux couleurs (WCAG 2), de 1 à 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [la, lb] = [luminance(...a), luminance(...b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * La monture des lunettes natives sur la peau (défaut 2 du tour 5) : chaque pixel visible du bord
 * des lunettes natives (pixel opaque de leur calque voisin, par quatre voisins, du dehors), posé
 * sur la peau de la tête (rôles de peau du même portrait sans lunettes, contours exclus), et le
 * plus faible rapport de contraste de l'un d'eux avec le ton de base de la peau.
 * Le haut des verres retracé au premier tour avait la teinte du reflet, presque blanche : il se
 * perdait sur les peaux claires.
 */
export function glassesFrame(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
): { readonly pixels: number[]; readonly contrast: number } {
  const probe = probePortrait(atlas, config, palettes, { freckles: false });
  const glasses = probe.layers.find(({ group }) => group.startsWith('native_'));
  if (glasses === undefined) return { pixels: [], contrast: 0 };
  const code = probe.names.indexOf(glasses.group) + 1;
  const bare = { ...config, accessories: config.accessories.filter((item) => item !== 'lunettes') };
  const under = probePortrait(atlas, bare, palettes, { freckles: false });
  const head = under.names.indexOf(atlas.groups.skull) + 1;
  const image = composePortrait(atlas, config, palettes, { freckles: false });
  const skin = composePortrait(atlas, bare, palettes, { freckles: false });
  // La peau de la tête : ses rôles de peau, sauf ceux que la recette rend en contour (rôle 100).
  const [or, og, ob] = palettes.outline ?? parseColor(atlas.outline);
  const skinRole = (role: number, i: number) =>
    atlas.roles.skin.some(([low, high]) => role >= low && role <= high) &&
    !(skin[i * 4] === or && skin[i * 4 + 1] === og && skin[i * 4 + 2] === ob);
  const opaque = (i: number) => (glasses.image[i] ?? 0) >>> 24 !== 0;
  const outside = new Set<number>();
  const stack: number[] = [];
  for (let k = 0; k < SIZE; k++) {
    for (const i of [k, (SIZE - 1) * SIZE + k, k * SIZE, k * SIZE + SIZE - 1]) {
      if (!opaque(i) && !outside.has(i)) {
        outside.add(i);
        stack.push(i);
      }
    }
  }
  const near = (i: number) =>
    [i % SIZE > 0 ? i - 1 : -1, i % SIZE < SIZE - 1 ? i + 1 : -1, i - SIZE, i + SIZE].filter(
      (n) => n >= 0 && n < SIZE * SIZE,
    );
  while (stack.length > 0) {
    const i = stack.pop() ?? 0;
    for (const n of near(i)) {
      if (!opaque(n) && !outside.has(n)) {
        outside.add(n);
        stack.push(n);
      }
    }
  }
  const color = (pixels: Uint8ClampedArray, i: number): Rgb => [
    pixels[i * 4] ?? 0,
    pixels[i * 4 + 1] ?? 0,
    pixels[i * 4 + 2] ?? 0,
  ];
  const base = palettes.skin[0] ?? [0, 0, 0];
  const pixels: number[] = [];
  let contrast = Infinity;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (!opaque(i) || !near(i).some((n) => outside.has(n))) continue;
    if (probe.groups[i] !== code || under.groups[i] !== head || !skinRole(under.roles[i] ?? 0, i)) {
      continue;
    }
    pixels.push(i);
    contrast = Math.min(contrast, contrastRatio(color(image, i), base));
  }
  return { pixels, contrast: pixels.length === 0 ? 0 : contrast };
}

/** Le rôle du contour des calques de Portrait64. */
const CONTOUR = 1;

/**
 * Le bord des cheveux sur le fond (défaut 2 du tour 4) : la plus longue suite de pixels des cheveux
 * sans contour (rôle 1) au sommet (pixels sous un pixel du fond, suite d'une même rangée) et à
 * chaque flanc (pixels à côté d'un pixel du fond, suite d'une même colonne). La carte de la tête du
 * vieux sautait le contour de la calotte du carré, douze pixels clairs de suite, et celui du flanc
 * gauche de sa tresse, neuf.
 */
export function hairRims(probe: PortraitProbe): {
  readonly top: number;
  readonly left: number;
  readonly right: number;
} {
  const hair = HAIR_GROUPS.map((group) => probe.names.indexOf(group) + 1).filter(
    (code) => code > 0,
  );
  const inside = (x: number, y: number) => x >= 0 && x < SIZE && y >= 0 && y < SIZE;
  const bare = (x: number, y: number) =>
    hair.includes(probe.groups[y * SIZE + x] ?? 0) && probe.roles[y * SIZE + x] !== CONTOUR;
  const open = (x: number, y: number) => !inside(x, y) || probe.groups[y * SIZE + x] === 0;
  /** La plus longue suite des pixels nus au bord, du côté (dx, dy), le long de (ax, ay). */
  const longest = (dx: number, dy: number, ax: number, ay: number) => {
    const rim = (x: number, y: number) => inside(x, y) && bare(x, y) && open(x + dx, y + dy);
    let best = 0;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        if (!rim(x, y) || rim(x - ax, y - ay)) continue;
        let length = 0;
        while (rim(x + length * ax, y + length * ay)) length++;
        best = Math.max(best, length);
      }
    }
    return best;
  };
  return { top: longest(0, -1, 1, 0), left: longest(-1, 0, 0, 1), right: longest(1, 0, 0, 1) };
}

/** L'encre des cheveux : le contour et le rôle 130, que les recettes des cheveux peignent pareil. */
const HAIR_INK = [CONTOUR, 130];
/** Les rôles des cheveux qui ne sont pas de l'encre (131 à 141). */
const isHairTone = (role: number) => role >= 131 && role <= 141;
/** Les colonnes du bord d'une coiffure, de chaque côté, où se referment ses boucles (défaut 3). */
export const HAIR_EDGE_COLUMNS = 4;

/**
 * Les amas d'encre sans cheveux du bord d'une coiffure (défaut 3 du tour 5) : dans les
 * `HAIR_EDGE_COLUMNS` colonnes les plus à gauche et les plus à droite qu'occupent les cheveux, les
 * composantes (huit voisins) des pixels d'encre dont aucun des huit voisins n'est un pixel de
 * cheveux. La fermeture des boucles du premier tour faisait, à gauche, deux contours accolés sans
 * cheveux entre eux : des barres noires de 2 × 5 pixels dans les cheveux blonds. Un pixel seul est
 * un bout de contour, pas un amas : seules les composantes de deux pixels ou plus sont rendues.
 * `roles` donne le rôle de chaque pixel, `inHair` dit s'il est des cheveux.
 */
export function inkClumps(roles: ArrayLike<number>, inHair: (i: number) => boolean): number[][] {
  const columns: number[] = [];
  for (let i = 0; i < SIZE * SIZE; i++) if (inHair(i)) columns.push(i % SIZE);
  if (columns.length === 0) return [];
  const first = Math.min(...columns);
  const last = Math.max(...columns);
  const atEdge = (x: number) => x < first + HAIR_EDGE_COLUMNS || x > last - HAIR_EDGE_COLUMNS;
  const lonely = new Set<number>();
  for (let i = 0; i < SIZE * SIZE; i++) {
    const x = i % SIZE;
    if (!inHair(i) || !HAIR_INK.includes(roles[i] ?? 0) || !atEdge(x)) continue;
    const y = (i - x) / SIZE;
    let hairy = false;
    for (let dy = -1; dy <= 1 && !hairy; dy++) {
      for (let dx = -1; dx <= 1 && !hairy; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if ((dx === 0 && dy === 0) || nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
        const n = ny * SIZE + nx;
        hairy = inHair(n) && isHairTone(roles[n] ?? 0);
      }
    }
    if (!hairy) lonely.add(i);
  }
  return components(lonely, true).filter((clump) => clump.length >= 2);
}

/** Les amas d'encre sans cheveux du bord des cheveux d'une sonde (défaut 3 du tour 5). */
export function hairInkClumps(probe: PortraitProbe): number[][] {
  const hair = HAIR_GROUPS.map((group) => probe.names.indexOf(group) + 1).filter(
    (code) => code > 0,
  );
  return inkClumps(probe.roles, (i) => hair.includes(probe.groups[i] ?? 0));
}

/**
 * Les problèmes des yeux d'un portrait (a) : l'encre, la pupille, le reflet et l'iris de chaque
 * œil, leur écart et leur hauteur.
 */
export function eyeProblems(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  probe: PortraitProbe,
): string[] {
  const eyes = probe.names.indexOf(atlas.groups.eyes) + 1;
  const { base, dark, light } = atlas.roles.iris;
  const glints = glintsOf(atlas, config);
  const sides = [0, 1].map((side) => {
    const own = (i: number) => probe.groups[i] === eyes && (i % SIZE < MIDDLE ? 0 : 1) === side;
    // La boîte de l'œil : ses rôles 40 à 46, élargie d'un pixel pour les coins du contour.
    const core: number[] = [];
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (own(i) && EYE_ROLES.includes(probe.roles[i] ?? 0)) core.push(i);
    }
    const xs = core.map((i) => i % SIZE);
    const ys = core.map((i) => Math.floor(i / SIZE));
    const [x0, x1] = [Math.min(...xs) - 1, Math.max(...xs) + 1];
    const [y0, y1] = [Math.min(...ys) - 1, Math.max(...ys) + 1];
    const ink: number[] = [];
    let pupil = false;
    let glint = false;
    let iris = false;
    for (let i = 0; i < SIZE * SIZE; i++) {
      const x = i % SIZE;
      const y = Math.floor(i / SIZE);
      if (!own(i) || x < x0 || x > x1 || y < y0 || y > y1) continue;
      const role = probe.roles[i] ?? 0;
      if (INK_ROLES.includes(role)) ink.push(i);
      if (role === PUPIL) pupil = true;
      if (role === GLINT) glint = true;
      if (role === base || role === dark || role === light) iris = true;
    }
    const inkYs = ink.map((i) => Math.floor(i / SIZE));
    const middle = ink.length === 0 ? NaN : (Math.min(...inkYs) + Math.max(...inkYs)) / 2;
    return { ink: ink.length, pupil, glint, iris, middle };
  });
  const [left, right] = sides;
  const problems: string[] = [];
  sides.forEach((eye, side) => {
    const name = side === 0 ? 'gauche' : 'droit';
    if (eye.ink < INK_MIN) problems.push(`œil ${name} : ${String(eye.ink)} pixels d'encre`);
    if (!eye.pupil) problems.push(`œil ${name} sans pupille`);
    if (glints[side] && !eye.glint) problems.push(`œil ${name} sans reflet`);
  });
  if (left.iris !== right.iris) problems.push('de l’iris d’un seul côté');
  if (Math.abs(left.ink - right.ink) > INK_GAP) {
    problems.push(`encre ${String(left.ink)}/${String(right.ink)}`);
  }
  if (!(Math.abs(left.middle - right.middle) <= 1)) {
    problems.push(`centres à ${String(left.middle)} et ${String(right.middle)}`);
  }
  return problems;
}

/** Mesure les huit invariants d'une configuration ; rend les échecs. */
export function measure(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
  allowed: ReadonlySet<number>,
): Failures {
  const failures: Failures = {};
  const probe = probePortrait(atlas, config, palettes, { freckles: false });
  const code = (group: string) => probe.names.indexOf(group) + 1;
  const hairFront = code(atlas.groups.hairLayers.front);
  const hairBack = code(atlas.groups.hairLayers.back);
  const isHair = (i: number) => {
    const group = probe.groups[i];
    return group !== 0 && (group === hairFront || group === hairBack);
  };

  // (a) l'encre, la pupille, le reflet et l'iris de chaque œil ; le cache-œil couvre un œil à
  // dessein.
  if (!config.accessories.includes('cache_oeil')) {
    const problems = eyeProblems(atlas, config, probe);
    if (problems.length > 0) failures.iris = problems.join(', ');
  }

  // (b) les verres, sur le calque des lunettes seul.
  const others = ['boucles', 'cache_oeil', 'chapeau', 'diademe'];
  if (
    config.accessories.includes('lunettes') &&
    !others.some((item) => config.accessories.includes(item))
  ) {
    const glasses =
      probe.layers.find(({ group }) => group === 'native_lunettes') ??
      probe.layers.find(({ group }) => group === 'head_accessories');
    const bare = probePortrait(
      atlas,
      { ...config, accessories: config.accessories.filter((item) => item !== 'lunettes') },
      palettes,
      { freckles: false },
    );
    const bareEyes = bare.names.indexOf(atlas.groups.eyes) + 1;
    const eyePixels = [0, 1].map((side) => {
      const pixels: number[] = [];
      for (let i = 0; i < SIZE * SIZE; i++) {
        if (bare.groups[i] === bareEyes && EYE_ROLES.includes(bare.roles[i] ?? 0)) {
          if ((i % SIZE < MIDDLE ? 0 : 1) === side) pixels.push(i);
        }
      }
      return center(pixels);
    });
    const lenses = glasses === undefined ? [] : lensInteriors((i) => glasses.image[i] >>> 24 !== 0);
    const lensCenters = lenses
      .map((lens) => center(lens))
      .filter((c): c is [number, number] => c !== null)
      .sort((a, b) => a[0] - b[0]);
    const bareHair = new Set([
      bare.names.indexOf(atlas.groups.hairLayers.front) + 1,
      bare.names.indexOf(atlas.groups.hairLayers.back) + 1,
    ]);
    const offFace = lenses
      .flat()
      .filter((i) => bare.groups[i] === 0 || bareHair.has(bare.groups[i] ?? 0));
    const problems: string[] = [];
    if (lensCenters.length !== 2) problems.push(`${String(lensCenters.length)} verres`);
    else {
      lensCenters.forEach((lens, side) => {
        const eye = eyePixels[side];
        if (eye === null) return;
        const dx = lens[0] - eye[0];
        const dy = lens[1] - eye[1];
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          problems.push(
            `verre ${side === 0 ? 'gauche' : 'droit'} décalé de ${String(dx)}, ${String(dy)}`,
          );
        }
      });
      // Les verres suivent la pente des yeux : à la même hauteur, ou penchés comme eux.
      const lensSlope = (lensCenters[0]?.[1] ?? 0) - (lensCenters[1]?.[1] ?? 0);
      const eyeSlope = (eyePixels[0]?.[1] ?? 0) - (eyePixels[1]?.[1] ?? 0);
      if (Math.abs(lensSlope - eyeSlope) > 0.5) problems.push('verres à deux hauteurs');
    }
    if (offFace.length > 0)
      problems.push(`${String(offFace.length)} pixels de verre hors du visage`);
    if (problems.length > 0) failures.lunettes = problems.join(', ');
  }

  // (c) les cheveux au bord de la toile (gauche, droite, haut).
  let border = 0;
  for (let k = 0; k < SIZE; k++) {
    if (isHair(k * SIZE)) border++;
    if (isHair(k * SIZE + SIZE - 1)) border++;
    if (k > 0 && k < SIZE - 1 && isHair(k)) border++;
  }
  if (border > 0) failures.bords = `${String(border)} pixels de cheveux au bord`;

  // (d) les mèches avant sur les yeux et leurs paupières, et sur les joues du vieux.
  // L'œil lui-même (contour et rôles 40 à 46), non le contexte de peau que portent ses calques.
  const covered = eyesUnderHair(atlas, probe);
  const lashes = lashSides(probe);
  let cheeks = 0;
  if (chooseRig(atlas, config) === 'elder' && config.hairstyle !== 'chauve') {
    const bald = probePortrait(atlas, { ...config, hairstyle: 'chauve' }, palettes, {
      freckles: false,
    });
    const skull = bald.names.indexOf(atlas.groups.skull) + 1;
    const rows = finalRows(atlas, config);
    for (let i = 0; i < SIZE * SIZE; i++) {
      const y = Math.floor(i / SIZE);
      if (y < rows.eye + 3 || y > rows.mouth) continue;
      if (bald.groups[i] === skull && probe.groups[i] === hairFront) cheeks++;
    }
  }
  if (covered > 0 || cheeks > 0 || lashes[0] > 0 !== lashes[1] > 0) {
    failures['mèches'] =
      `${String(covered)} pixels d'œil et ${String(cheeks)} de joue sous les mèches, ` +
      `cils ${String(lashes[0])}/${String(lashes[1])}`;
  }

  // (e) les fragments de cheveux isolés : la barbe, aux tons des cheveux, compte avec eux. Le ras,
  // ajusté rangée par rangée, est fait de fragments à dessein.
  const rigOf = entryOf(atlas.rigs, chooseRig(atlas, config));
  const scanline =
    rigOf !== undefined &&
    config.hairstyle !== rigOf.defaults.hairstyle &&
    entryOf(atlas.hair, config.hairstyle)?.fit === 'scanline';
  // Un groupe absent du portrait a le code 0, celui des pixels transparents : il n'en est pas.
  // Les cheveux tels qu'ils seraient sans les accessoires (défaut 1 du tour 3).
  const beard = new Set(BEARD_GROUPS.map(code).filter((group) => group !== 0));
  const bare = groupsWithout(probe, ACCESSORY_GROUPS);
  const isBareHair = (i: number) => {
    const group = bare[i] ?? 0;
    return group !== 0 && (group === hairFront || group === hairBack);
  };
  const hair = new Set<number>();
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (isBareHair(i) || beard.has(bare[i] ?? 0)) hair.add(i);
  }
  const parts = scanline ? [] : components(hair, true).filter((part) => part.some(isBareHair));
  const small = parts.filter((part) => part.length < FRAGMENT_MIN);
  // Une coiffure de la bibliothèque ne laisse aucun petit amas détaché sous la ligne des yeux
  // (défaut 6 du premier tour) ; le pan que l'oreille sépare de la masse reste (défaut 6 du second).
  const library = rigOf !== undefined && config.hairstyle !== rigOf.defaults.hairstyle;
  const main = parts.reduce<number[]>(
    (best, part) => (part.length > best.length ? part : best),
    [],
  );
  const eyeRow = finalRows(atlas, config).eye;
  const below = library
    ? parts.filter(
        (part) =>
          part !== main &&
          part.length >= FRAGMENT_MIN &&
          part.filter(isBareHair).length <= BELOW_EYES_MAX &&
          part.every((i) => Math.floor(i / SIZE) > eyeRow),
      )
    : [];
  if (small.length > 0 || below.length > 0) {
    const sizes = [...small, ...below].map((part) => part.length).join(', ');
    failures.fragments = `${String(small.length + below.length)} fragments de ${sizes} pixels`;
  }

  // (f) les couleurs.
  const image = composePortrait(atlas, config, palettes, { freckles: false });
  let strays = 0;
  for (let i = 0; i < image.length; i += 4) {
    if (image[i + 3] === 0) continue;
    if (!allowed.has(packRgb(image[i] ?? 0, image[i + 1] ?? 0, image[i + 2] ?? 0))) strays++;
  }
  if (strays > 0) failures.couleurs = `${String(strays)} pixels hors des palettes`;

  // (g) les trous du visage, et l'habit vu dans la barbe (défaut 4 du tour 5).
  const holes = faceHoles(probe);
  const cloth = clothInFace(probe);
  if (holes.length > 0 || cloth.length > 0) {
    const at = [...holes, ...cloth]
      .slice(0, 4)
      .map((i) => `(${String(i % SIZE)},${String(Math.floor(i / SIZE))})`);
    failures.trous =
      holes.length > 0
        ? `${String(holes.length)} pixels transparents enclos, ${at.join(' ')}`
        : `${String(cloth.length)} pixels de l'habit dans la barbe, ${at.join(' ')}`;
  }

  // (h) l'encre des yeux sous la peau d'un autre trait.
  const buried = eyesUnderSkin(atlas, probe);
  if (buried > 0) failures.peau = `${String(buried)} pixels d'œil sous la peau d'un trait`;

  // (i) les îlots : rien d'opaque hors de la silhouette principale (défauts 19 et 20).
  const islands = islandsOf(probe);
  if (islands.length > 0) {
    const at = islands
      .slice(0, 3)
      .map(
        (part) => `(${String((part[0] ?? 0) % SIZE)},${String(Math.floor((part[0] ?? 0) / SIZE))})`,
      );
    failures['îlots'] =
      `${String(islands.length)} îlots de ${islands.map((part) => part.length).join(', ')} pixels, ${at.join(' ')}`;
  }
  return failures;
}

/** Les îlots d'une sonde : les composantes opaques (huit voisins) hors de la plus grande (i). */
export function islandsOf(probe: { readonly groups: Uint8Array }): number[][] {
  const opaque = new Set<number>();
  for (let i = 0; i < SIZE * SIZE; i++) if ((probe.groups[i] ?? 0) !== 0) opaque.add(i);
  const parts = components(opaque, true);
  const main = parts.reduce<number[]>(
    (best, part) => (part.length > best.length ? part : best),
    [],
  );
  return parts.filter((part) => part !== main).map((part) => part.sort((a, b) => a - b));
}

/** Les calques des yeux d'une sonde, sans l'encre reposée devant la mèche. */
function eyeLayersOf(atlas: PortraitAtlas, probe: PortraitProbe) {
  return probe.layers.filter(
    ({ group, name }) => group === atlas.groups.eyes && name !== EYES_OVER_HAIR,
  );
}

/** Le pixel d'un calque est-il de l'encre de l'œil (contour, rôles 40 à 46) ? */
const eyeInk = (pixel: number) =>
  pixel >>> 24 !== 0 && ((pixel & 255) === 1 || EYE_ROLES.includes(pixel & 255));

/**
 * Les pixels d'encre des yeux (contour et rôles 40 à 46) que la mèche avant couvre (d) : ceux qui,
 * sans elle, se verraient (l'encre des sourcils couvre l'œil à dessein).
 */
export function eyesUnderHair(atlas: PortraitAtlas, probe: PortraitProbe): number {
  const front = atlas.groups.hairLayers.front;
  const hairFront = probe.names.indexOf(front) + 1;
  if (hairFront === 0) return 0;
  const eyes = new Set(eyeLayersOf(atlas, probe));
  let covered = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (probe.groups[i] !== hairFront) continue;
    // Le calque visible sans la mèche avant.
    const below = probe.layers.findLast(
      (layer) => layer.group !== front && layer.image[i] >>> 24 !== 0,
    );
    if (below !== undefined && eyes.has(below) && eyeInk(below.image[i] ?? 0)) covered++;
  }
  return covered;
}

/** Les pixels visibles des cils, à gauche et à droite (d). */
export function lashSides(probe: PortraitProbe): [number, number] {
  const code = probe.names.indexOf('eyelashes') + 1;
  const sides: [number, number] = [0, 0];
  if (code === 0) return sides;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (probe.groups[i] === code) sides[i % SIZE < MIDDLE ? 0 : 1]++;
  }
  return sides;
}

/**
 * Les pixels d'encre des yeux que la peau d'un autre trait recouvre (h) : le contexte de peau des
 * sourcils, du nez, de la bouche et des taches dessinées. Les tracés (cicatrices, rides) passent
 * sur l'œil à dessein.
 */
export function eyesUnderSkin(atlas: PortraitAtlas, probe: PortraitProbe): number {
  const traits = new Set(
    [...atlas.groups.features, atlas.groups.freckles]
      .filter((group) => group !== atlas.groups.eyes)
      .map((group) => probe.names.indexOf(group) + 1)
      .filter((code) => code !== 0),
  );
  const layers = eyeLayersOf(atlas, probe);
  const skin = (role: number) => atlas.roles.skin.some(([a, b]) => role >= a && role <= b);
  let buried = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (!traits.has(probe.groups[i] ?? 0) || !skin(probe.roles[i] ?? 0)) continue;
    if (layers.some(({ image }) => eyeInk(image[i] ?? 0))) buried++;
  }
  return buried;
}

/**
 * La forme des yeux d'une configuration a-t-elle un reflet, à gauche et à droite ? Les calques
 * d'origine de la forme le disent (les yeux « etroits » de l'auteur n'en ont pas).
 */
function glintsOf(atlas: PortraitAtlas, config: Portrait64Config): [boolean, boolean] {
  const rig = entryOf(atlas.rigs, chooseRig(atlas, config));
  const found: [boolean, boolean] = [false, false];
  if (rig === undefined) return found;
  const shapes = entryOf(rig.features, 'eyes');
  const feature = shapes === undefined ? undefined : entryOf(shapes, config.eyes);
  const layers =
    config.eyes === rig.defaults.eyes
      ? rig.parts.filter((part) => part.group === atlas.groups.eyes).map((part) => part.layer)
      : feature === undefined
        ? []
        : [feature.layer];
  for (const index of layers) {
    const roles = atlas.layer(index);
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (roles[i] === GLINT) found[i % SIZE < MIDDLE ? 0 : 1] = true;
    }
  }
  return found;
}

/** Une configuration à mesurer : sa clé (gabarit et écart à son défaut) et elle-même. */
export interface Sample<C extends Portrait64Config> {
  readonly key: string;
  readonly config: C;
}

/**
 * Les configurations mesurées : le défaut de chaque gabarit et chacune de ses options (chaque
 * choix qui ne change pas l'âge ni le sexe), chaque accessoire seul, chaque coiffure sous le
 * chapeau et avec des lunettes ; et l'extension de reference.json. Une clé dit le gabarit de
 * départ et l'écart à son défaut, par exemple « elder|accessories=lunettes ».
 */
export function samples<C extends Portrait64Config>(
  atlas: PortraitAtlas,
  bases: Readonly<Record<string, C>>,
  extension: readonly { readonly rig: string; readonly config: C }[],
): Sample<C>[] {
  const found = new Map<string, C>();
  const add = (rig: string, config: C) => {
    const base = entryOf(bases, rig);
    if (base === undefined) throw new Error(`gabarit sans défaut : ${rig}`);
    const changes = Object.entries(config)
      .filter(([field, value]) => {
        const before = (base as unknown as Readonly<Record<string, unknown>>)[field];
        return JSON.stringify(value) !== JSON.stringify(before);
      })
      .map(([field, value]) => `${field}=${Array.isArray(value) ? value.join('+') : String(value)}`)
      .sort();
    found.set(`${rig}|${changes.join(',')}`, config);
  };
  for (const [rig, base] of Object.entries(bases)) {
    add(rig, base);
    for (const field of Object.keys(atlas.choices) as (keyof typeof atlas.choices)[]) {
      if (field === 'age' || field === 'sex') continue;
      for (const option of atlas.choices[field]) add(rig, { ...base, [field]: option });
    }
    for (const item of atlas.accessories) add(rig, { ...base, accessories: [item] });
    for (const style of atlas.choices.hairstyle) {
      for (const items of [['chapeau'], ['lunettes'], ['chapeau', 'lunettes']]) {
        add(rig, { ...base, hairstyle: style, accessories: items });
      }
    }
  }
  for (const { rig, config } of extension) add(rig, config);
  return [...found].map(([key, config]) => ({ key, config }));
}

/**
 * Les configurations que permet data/portraits.json (ADR 0024, § 5), sur le défaut du gabarit de
 * chaque classe d'âge et de chaque sexe : pour le style de chaque tenue, le produit de ses habits,
 * de ses coiffures (la calvitie comprise là où elle peut venir), de ses barbes, de ses bijoux et
 * des signes de chaque rang ; puis chaque trait tiré ou hérité, les rides légères et les taches.
 * `grown` : les classes d'âge où viennent la barbe, la calvitie et les rides légères.
 */
export function dataSamples<C extends Portrait64Config>(
  atlas: PortraitAtlas,
  portraits: Portraits,
  bases: Readonly<Record<string, C>>,
  grown: readonly string[],
): { rig: string; config: C }[] {
  const out: { rig: string; config: C }[] = [];
  const none = portraits.none;
  const ranks = [{}, ...Object.values(portraits.ranks)] as {
    accessories?: readonly string[];
    clothing?: string;
  }[];
  for (const [stage, bySex] of Object.entries(portraits.bodies)) {
    for (const sex of SEXES) {
      const body = bySex[sex];
      const rig = bodyRig(portraits, atlas, body);
      const base = rig === undefined ? undefined : entryOf(bases, rig);
      if (rig === undefined || base === undefined) throw new Error(`sans gabarit : ${stage}`);
      const start: C = {
        ...base,
        age: body.age,
        sex: body.sex,
        wrinkles: body.wrinkles ?? none.wrinkles,
        beard: none.beard,
        scar: none.scar,
        freckles: false,
        accessories: [],
      };
      const adult = grown.includes(stage);
      const add = (change: Partial<Portrait64Config>) => {
        out.push({ rig, config: { ...start, ...change } });
      };
      for (const outfit of ['', ...Object.keys(portraits.outfits)]) {
        const style = outfit === '' ? portraits.style : styleOf(portraits, outfit);
        const hair = Object.keys(entryOf(style.hairstyles, stage)?.[sex] ?? {});
        if (adult && sex === 'male') hair.push(portraits.baldness.hairstyle);
        const beards = adult && sex === 'male' ? Object.keys(style.beards) : [none.beard];
        const jewels = style.jewels.stages.includes(stage)
          ? style.jewels[sex].map((set) => set.items)
          : [[]];
        for (const rank of ranks) {
          const clothing = rank.clothing ?? style.clothing[sex];
          for (const hairstyle of hair) {
            for (const beard of beards) {
              for (const items of jewels) {
                const accessories = [...new Set([...items, ...(rank.accessories ?? [])])];
                add({ clothing, hairstyle, beard, accessories });
              }
            }
          }
        }
      }
      for (const [field, weights] of Object.entries(portraits.drawn)) {
        for (const option of Object.keys(weights[sex])) add({ [field]: option });
      }
      for (const gene of Object.values(portraits.genes)) {
        for (const option of Object.values(gene.alleles)) add({ [gene.field]: option });
      }
      if (adult && body.wrinkles === undefined) add({ wrinkles: portraits.lightWrinkles.option });
      add({ freckles: true });
    }
  }
  return out;
}
