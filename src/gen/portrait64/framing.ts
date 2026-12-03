/**
 * Cadrage des gabarits à la tête réduite, le bébé et le vieux (framing.py ; tâche 2b.9,
 * ADR 0023) : les calques de la tête passent par une même carte d'échantillonnage au plus
 * proche, ceux du cou et du corps par les leurs ; les sommets des coiffures que l'ancienne toile
 * coupait sont repris, le reflet de chaque œil reposé, l'ouverture du col sous-peinte, l'habit
 * du bébé refait à sa tête, et les accessoires natifs tracés à la taille finale.
 */
import type { Portrait64Rig } from '../../core/data/portrait64';
import { roundHalfEven } from '../../core/dmath';
import { alphaOf, composeLayers, inSpans, packRgb, PIXELS, SIZE } from './canvas';
import { eyeLine, inverse, nearest } from './sampling';
import type { Anchors } from './recipes';
import type { Layer, PortraitAtlas } from './types';

type Frame = NonNullable<Portrait64Rig['frame']>;

/** Nom du calque du sous-peint du col, que le cadrage ajoute. */
export const UNDERPAINTING = 'underpainting';

/** Carte d'échantillonnage : l'abscisse et l'ordonnée source de chaque pixel, à plat. */
export type SampleMap = Int16Array;

const MIDDLE = SIZE / 2;

/** head_map : la tête réduite autour du milieu de la toile, son menton posé sur celui du cadre. */
export function headMap(rig: Portrait64Rig, frame: Frame): SampleMap {
  const map = new Int16Array(PIXELS * 2);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      map[(y * SIZE + x) * 2] = nearest(MIDDLE + (x - MIDDLE) / frame.scale);
      map[(y * SIZE + x) * 2 + 1] = nearest(rig.chin + (y - frame.chin) / frame.scale);
    }
  }
  return map;
}

/** body_map : le corps garde ses abscisses, ses rangées suivent les axes du cadrage. */
export function bodyMap(frame: Frame): SampleMap {
  const { source, target } = frame.body;
  const map = new Int16Array(PIXELS * 2);
  for (let y = 0; y < SIZE; y++) {
    const sy = nearest(inverse(y, source, target));
    for (let x = 0; x < SIZE; x++) {
      map[(y * SIZE + x) * 2] = x;
      map[(y * SIZE + x) * 2 + 1] = sy;
    }
  }
  return map;
}

/** neck_map : le cou part de la mâchoire réduite et s'élargit jusqu'à l'ouverture de l'habit. */
export function neckMap(rig: Portrait64Rig, frame: Frame): SampleMap {
  const { source, target } = frame.body;
  const neckBase = frame.neck;
  const targetBase =
    target[2] - ((source[2] - neckBase) * (target[2] - target[1])) / (source[2] - source[1]);
  const map = new Int16Array(PIXELS * 2);
  for (let y = 0; y < SIZE; y++) {
    const sy = inverse(y, [rig.chin, neckBase], [frame.chin, targetBase]);
    const t = Math.max(0, Math.min(1, (y - frame.chin) / Math.max(1, targetBase - frame.chin)));
    const scale = frame.scale + (1 - frame.scale) * t;
    for (let x = 0; x < SIZE; x++) {
      map[(y * SIZE + x) * 2] = nearest(MIDDLE + (x - MIDDLE) / scale);
      map[(y * SIZE + x) * 2 + 1] = nearest(sy);
    }
  }
  return map;
}

const inCanvas = (x: number, y: number) => x >= 0 && x < SIZE && y >= 0 && y < SIZE;

/** _sample : chaque pixel prend celui de sa source, transparent hors de la toile. */
export function sample(image: Uint32Array, map: SampleMap): Uint32Array {
  const out = new Uint32Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) {
    const x = map[i * 2] ?? -1;
    const y = map[i * 2 + 1] ?? -1;
    if (inCanvas(x, y)) out[i] = image[y * SIZE + x] ?? 0;
  }
  return out;
}

/** Les rôles d'un calque, par la même carte que son image. */
export function sampleRoles(roles: Uint8Array, map: SampleMap): Uint8Array {
  const out = new Uint8Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) {
    const x = map[i * 2] ?? -1;
    const y = map[i * 2 + 1] ?? -1;
    if (inCanvas(x, y)) out[i] = roles[y * SIZE + x] ?? 0;
  }
  return out;
}

/**
 * _restore_eye_glints : quand la réduction a sauté la rangée du reflet d'un œil, le reflet se
 * repose sur l'échantillon d'iris ou de pupille le plus proche de sa place réduite, jamais sur
 * la peau.
 */
export function restoreEyeGlints(
  atlas: PortraitAtlas,
  image: Uint32Array,
  roles: Uint8Array,
  map: SampleMap,
  rig: Portrait64Rig,
  frame: Frame,
  source: Uint32Array,
): Uint32Array {
  const { glint, eye } = atlas.roles;
  const { existing: around, search } = atlas.glints;
  const roleAt = (i: number): number => {
    const x = map[i * 2] ?? -1;
    const y = map[i * 2 + 1] ?? -1;
    return inCanvas(x, y) ? (roles[y * SIZE + x] ?? 0) : -1;
  };
  for (const side of [0, 1]) {
    let found: readonly [number, number] | null = null;
    for (let y = 0; y < SIZE && found === null; y++) {
      for (let x = side * MIDDLE; x < (side + 1) * MIDDLE; x++) {
        if ((roles[y * SIZE + x] ?? 0) === glint) {
          found = [x, y];
          break;
        }
      }
    }
    if (found === null) continue;
    const [sx, sy] = found;
    const dx = nearest(MIDDLE + (sx - MIDDLE) * frame.scale);
    const dy = nearest(frame.chin + (sy - rig.chin) * frame.scale);
    let kept = false;
    for (let y = Math.max(0, dy - around); y < Math.min(SIZE, dy + around + 1) && !kept; y++) {
      for (let x = Math.max(0, dx - around); x < Math.min(SIZE, dx + around + 1); x++) {
        if (roleAt(y * SIZE + x) === glint) {
          kept = true;
          break;
        }
      }
    }
    if (kept) continue;
    let best: [number, number, number] | null = null;
    for (let y = Math.max(0, dy - search); y < Math.min(SIZE, dy + search + 1); y++) {
      for (let x = Math.max(0, dx - search); x < Math.min(SIZE, dx + search + 1); x++) {
        if (!eye.includes(roleAt(y * SIZE + x))) continue;
        const candidate: [number, number, number] = [
          (x - dx) * (x - dx) + (y - dy) * (y - dy),
          y,
          x,
        ];
        if (
          best === null ||
          candidate[0] < best[0] ||
          (candidate[0] === best[0] &&
            (candidate[1] < best[1] || (candidate[1] === best[1] && candidate[2] < best[2])))
        ) {
          best = candidate;
        }
      }
    }
    if (best !== null) image[best[1] * SIZE + best[2]] = source[sy * SIZE + sx] ?? 0;
  }
  return image;
}

/**
 * _collar_underpainting : l'ouverture de l'habit se remplit, derrière son tissu et le cou, de
 * peau près du cou, de la doublure (ombre profonde du tissu) au-delà ; bornée par la silhouette
 * de l'habit, du cou et de la tête.
 */
export function collarUnderpainting(
  atlas: PortraitAtlas,
  layers: readonly Layer[],
  rig: Portrait64Rig,
  frame: Frame,
  anchors: Anchors,
  probe: number | null,
): Uint32Array {
  const groups = atlas.groups;
  const settings = atlas.underpainting;
  const images = (names: readonly string[]) =>
    layers.filter(({ group }) => names.includes(group)).map(({ image }) => image);
  const garment = composeLayers(images(groups.garment));
  const coverage = composeLayers([garment, ...images(groups.coverage)]);
  const skin = anchors.skin;
  const fallback = [0, 0, 0] as const;
  const pick = (index: number) => skin[index] ?? fallback;
  const lining = anchors.cloth[settings.slots.lining] ?? fallback;
  let jawMin = SIZE;
  let jawMax = -1;
  for (const part of rig.parts) {
    if (part.group !== groups.skull) continue;
    const roles = atlas.layer(part.layer);
    for (let x = 0; x < SIZE; x++) {
      if (inSpans(roles[rig.chin * SIZE + x] ?? 0, atlas.roles.skin)) {
        if (x < jawMin) jawMin = x;
        if (x > jawMax) jawMax = x;
      }
    }
  }
  const half =
    jawMax >= 0
      ? Math.max(settings.minHalf, ((jawMax - jawMin + 1) * frame.scale) / 2)
      : settings.fallbackHalf;
  const base = frame.underpainting;
  const shade = pick(settings.slots.shade);
  const out = new Uint32Array(PIXELS);
  for (let y = Math.max(0, Math.trunc(frame.chin) - settings.above); y < settings.end; y++) {
    let low = SIZE;
    let high = -1;
    for (let x = 0; x < SIZE; x++) {
      if (alphaOf(coverage[y * SIZE + x] ?? 0) !== 0) {
        if (x < low) low = x;
        high = x;
      }
    }
    if (high < 0 || low >= MIDDLE || high <= MIDDLE) continue;
    const t = Math.max(0, Math.min(1, (y - frame.chin) / Math.max(1, base - frame.chin)));
    const width = half + (settings.width - half) * t;
    for (
      let x = Math.max(settings.columns[0], low);
      x <= Math.min(settings.columns[1], high);
      x++
    ) {
      if (alphaOf(garment[y * SIZE + x] ?? 0) !== 0) continue;
      if (probe !== null) {
        out[y * SIZE + x] = probe;
        continue;
      }
      let colour: readonly [number, number, number];
      if (Math.abs(x - MIDDLE) <= width) {
        if (y <= frame.chin + settings.skinRows) colour = shade;
        else if (x < MIDDLE - width * settings.shade) colour = shade;
        else {
          const amount = x > settings.lightFrom ? settings.mix[0] : settings.mix[1];
          const a = pick(settings.slots.base);
          const b = pick(settings.slots.light);
          colour = [
            roundHalfEven(a[0] * (1 - amount) + b[0] * amount),
            roundHalfEven(a[1] * (1 - amount) + b[1] * amount),
            roundHalfEven(a[2] * (1 - amount) + b[2] * amount),
          ];
        }
      } else colour = lining;
      out[y * SIZE + x] = packRgb(colour[0], colour[1], colour[2]);
    }
  }
  return out;
}

/** Ce que le cadrage reçoit du compositeur. */
export interface FramingInput {
  readonly atlas: PortraitAtlas;
  readonly rig: Portrait64Rig;
  readonly frame: Frame;
  readonly accessories: readonly string[];
  readonly anchors: Anchors;
  /** Rôles d'origine de chaque calque des yeux, par nom. */
  readonly eyeRoles: ReadonlyMap<string, Uint8Array>;
  /** Sommets des coiffures rattrapés au cadrage, par groupe (_hair_extensions). */
  readonly extensions: ReadonlyMap<string, Uint32Array>;
  /** L'habit refait à la tête réduite, par groupe, ou null. */
  readonly clothes: ReadonlyMap<string, Uint32Array> | null;
  /** Les accessoires natifs choisis, rendus à la taille finale. */
  readonly native: readonly Layer[];
  /**
   * Perfectionnement : les yeux et les cils tracés à la taille finale, qui remplacent les calques
   * réduits de leur groupe ; null sans eux (l'import fidèle).
   */
  readonly nativeEyes?: Layer | null;
  readonly nativeLashes?: Layer | null;
  /** Perfectionnement (tour 2) : les sourcils tracés à la taille finale, ou null. */
  readonly nativeBrows?: Layer | null;
  /** Perfectionnement (tour 4) : la bouche tracée à la taille finale, ou null. */
  readonly nativeMouth?: Layer | null;
  /**
   * Perfectionnement (tour 4) : les rôles d'origine des calques des groupes du contour d'abord
   * (contourFirst), par nom.
   */
  readonly contourRoles?: ReadonlyMap<string, Uint8Array>;
  /** Mode sonde : la valeur des pixels du sous-peint, sinon null. */
  readonly probe: number | null;
}

/** Les côtés où le contour d'abord cherche un contour sauté : le sommet, puis les deux flancs. */
const CONTOUR_SIDES: readonly (readonly [number, number])[] = [
  [0, -1],
  [-1, 0],
  [1, 0],
];

/**
 * Perfectionnement (tour 4) : le contour d'abord. La carte de la tête saute des rangées et des
 * colonnes de l'ancienne toile ; quand elle saute le contour (rôle `role`) qui bordait le calque sur
 * le fond, au sommet ou à un flanc, le pixel du bord qu'elle retient à sa place prend la couleur de
 * ce contour, s'il n'en est pas déjà. La calotte du carré du vieux se lisait tranchée à plat, sans
 * contour sur douze pixels, et le flanc de sa tresse sur neuf (défaut 2 du tour 4). `source` et
 * `roles` sont le calque dans l'ancienne toile, `placed` le même calque cadré par `map` ;
 * `background` dit si un pixel de l'ancienne toile est du fond, qu'aucun calque ne couvre. Les
 * pixels transparents le restent.
 */
export function contourFirst(
  placed: Uint32Array,
  source: Uint32Array,
  roles: Uint8Array,
  map: SampleMap,
  role: number,
  background: (x: number, y: number) => boolean,
): Uint32Array {
  // Le rôle d'un pixel de l'ancienne toile tel que l'image le montre (le chapeau coupe les cheveux).
  const roleAt = (x: number, y: number): number =>
    inCanvas(x, y) && alphaOf(source[y * SIZE + x] ?? 0) !== 0 ? (roles[y * SIZE + x] ?? 0) : 0;
  const out = placed.slice();
  for (let i = 0; i < PIXELS; i++) {
    if (alphaOf(placed[i] ?? 0) === 0) continue;
    const sx = map[i * 2] ?? -1;
    const sy = map[i * 2 + 1] ?? -1;
    if (!inCanvas(sx, sy) || roleAt(sx, sy) === role) continue;
    const x = i % SIZE;
    const y = (i - x) / SIZE;
    for (const [dx, dy] of CONTOUR_SIDES) {
      // Au bord du calque cadré, de ce côté…
      const nx = x + dx;
      const ny = y + dy;
      if (inCanvas(nx, ny) && alphaOf(placed[ny * SIZE + nx] ?? 0) !== 0) continue;
      // … et le pixel sauté de l'ancienne toile est un contour, posé sur le fond.
      if (roleAt(sx + dx, sy + dy) !== role) continue;
      const bx = sx + 2 * dx;
      const by = sy + 2 * dy;
      if (inCanvas(bx, by) && !background(bx, by)) continue;
      out[i] = source[(sy + dy) * SIZE + sx + dx] ?? 0;
      break;
    }
  }
  return out;
}

/** place_layers de framing.py : les calques cadrés, le sous-peint et les accessoires natifs. */
export function placeLayers(layers: readonly Layer[], input: FramingInput): Layer[] {
  const { atlas, rig, frame, clothes } = input;
  const groups = atlas.groups;
  const heads = headMap(rig, frame);
  const body = bodyMap(frame);
  const neck = neckMap(rig, frame);
  const hasCollar = layers.some(({ group }) => group === groups.clothesLayers.collar);
  const out: Layer[] = [];
  // Le fond de l'ancienne toile, pour le contour d'abord (tour 4).
  const contour = atlas.contourFirst;
  const old = contour === undefined ? null : composeLayers(layers.map(({ image }) => image));
  const background = (x: number, y: number) => alphaOf(old?.[y * SIZE + x] ?? 0) === 0;
  const natives = [
    input.nativeEyes ?? null,
    input.nativeLashes ?? null,
    input.nativeBrows ?? null,
    input.nativeMouth ?? null,
  ];
  const placedNative = new Set<Layer>();
  for (const { name, group, image, roles: sourceRoles } of layers) {
    const replacement = natives.find((layer) => layer !== null && layer.group === group);
    if (replacement !== undefined && replacement !== null) {
      // Le calque natif prend la place du premier calque de son groupe ; les autres s'en vont.
      if (!placedNative.has(replacement)) out.push(replacement);
      placedNative.add(replacement);
      continue;
    }
    const rebuilt = clothes?.get(group);
    if (clothes !== null && groups.garment.includes(group) && rebuilt !== undefined) {
      out.push({ name, group, image: rebuilt });
      continue;
    }
    const map = groups.framedHead.includes(group)
      ? heads
      : groups.framedNeck.includes(group)
        ? neck
        : body;
    let placed = sample(image, map);
    const extension = input.extensions.get(group);
    if (extension !== undefined) {
      for (let i = 0; i < PIXELS; i++) {
        const sx = heads[i * 2] ?? -1;
        const sy = heads[i * 2 + 1] ?? -1;
        if (!inCanvas(sx, sy) && alphaOf(extension[i] ?? 0) !== 0) placed[i] = extension[i] ?? 0;
      }
    }
    const own = input.contourRoles?.get(name);
    if (contour !== undefined && own !== undefined && map === heads) {
      if (contour.groups.includes(group)) {
        placed = contourFirst(placed, image, own, heads, contour.role, background);
      }
    }
    const roles = input.eyeRoles.get(name);
    let placedRoles = sourceRoles === undefined ? undefined : sampleRoles(sourceRoles, map);
    if (group === groups.eyes && roles !== undefined) {
      const before = placed.slice();
      placed = restoreEyeGlints(atlas, placed, roles, heads, rig, frame, image);
      if (placedRoles !== undefined) {
        const restored = placedRoles;
        placed.forEach((pixel, i) => {
          if (pixel !== before[i]) restored[i] = atlas.roles.glint;
        });
        placedRoles = restored;
      }
    }
    out.push({ name, group, image: placed, ...(placedRoles ? { roles: placedRoles } : {}) });
    const collar = clothes?.get(groups.clothesLayers.collar);
    if (clothes !== null && group === groups.collarAfter && !hasCollar && collar !== undefined) {
      out.push({
        name: `${String(out.length).padStart(2, '0')}_framed_collar`,
        group: groups.clothesLayers.collar,
        image: collar,
      });
    }
  }
  const underpainting = collarUnderpainting(atlas, out, rig, frame, input.anchors, input.probe);
  const result: Layer[] = [];
  let inserted = false;
  for (const layer of out) {
    if (layer.group === groups.underpaintingBefore && !inserted) {
      result.push({ name: UNDERPAINTING, group: UNDERPAINTING, image: underpainting });
      inserted = true;
    }
    if (layer.group === groups.nativeBefore) result.push(...input.native);
    result.push(layer);
  }
  return result;
}

/** La rangée où le chapeau coupe les cheveux, dans la tête réduite (_hair_extensions). */
export function framedHatCut(atlas: PortraitAtlas, rig: Portrait64Rig, frame: Frame): number {
  const sourceCut = Math.trunc(eyeLine(rig)) + atlas.hat.hairCut;
  return nearest(frame.chin + (sourceCut - rig.chin) * frame.scale);
}
