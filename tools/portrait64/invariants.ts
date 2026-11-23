/**
 * Invariants des défauts nommés de Portrait64 (tâche 2b.9, ADR 0023, § 4 ; requis 4 de la
 * critique) : ce que l'auteur a nommé (yeux et lunettes des bébés et des vieillards, mèches qui
 * débordent), mesuré sur les rôles et le groupe de chaque pixel (probePortrait), et non à l'œil :
 *
 * (a) chaque œil montre au moins IRIS_MIN pixels d'iris (rôles de l'iris) et une pupille, et les
 *     deux yeux n'en montrent pas plus d'un pixel d'écart ;
 * (b) le centre de chaque verre des lunettes est à un demi-pixel au plus du centre de son œil, les
 *     deux verres à la même hauteur, sur le visage ;
 * (c) aucun cheveu ne touche le bord gauche, le bord droit ni le haut de la toile ;
 * (d) aucune mèche avant ne couvre un œil, ni les joues du vieux ;
 * (e) aucun fragment de cheveux de moins de FRAGMENT_MIN pixels (huit voisins) ;
 * (f) toutes les couleurs sont permises par les palettes ;
 * (g) aucun trou enclos (pixels transparents qu'aucun chemin de quatre voisins ne relie au bord)
 *     ne borde que le visage, et aucun de HOLE_MAX pixels au plus ne borde que le visage et les
 *     cheveux : le fond de la fiche s'y verrait (défauts 1 et 14 du premier tour).
 */
import { roundHalfEven } from '../../src/core/dmath';
import { bodyRig, SEXES, styleOf, type Portraits } from '../../src/core/data/portraits';
import { entryOf } from '../../src/gen/portrait64/atlas';
import { packRgb, unpackRgb } from '../../src/gen/portrait64/canvas';
import { chooseRig, composePortrait, probePortrait } from '../../src/gen/portrait64/compose';
import { anchorsOf, colorTable } from '../../src/gen/portrait64/recipes';
import type {
  Portrait64Config,
  Portrait64Palettes,
  PortraitAtlas,
  Rgb,
} from '../../src/gen/portrait64/types';

export const SIZE = 64;
const MIDDLE = SIZE / 2;

/** Pixels d'iris qu'un œil doit montrer au moins (a). */
export const IRIS_MIN = 2;
/** Taille d'un fragment de cheveux en dessous de laquelle il est isolé (e). */
export const FRAGMENT_MIN = 3;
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
/** Taille au plus d'un trou du raccord d'une mèche et du visage (g). */
export const HOLE_MAX = 5;

export type Invariant =
  'iris' | 'lunettes' | 'bords' | 'mèches' | 'fragments' | 'couleurs' | 'trous';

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

/** Les trous du visage d'une sonde (g) : leurs pixels. */
export function faceHoles(probe: {
  readonly groups: Uint8Array;
  readonly names: readonly string[];
}): number[] {
  return holesOf(probe)
    .filter(({ pixels, around }) => {
      const groups = [...around];
      if (groups.every((group) => FACE_GROUPS.includes(group))) return true;
      return (
        pixels.length <= HOLE_MAX &&
        groups.some((group) => FACE_GROUPS.includes(group)) &&
        groups.every((group) => FACE_GROUPS.includes(group) || HAIR_GROUPS.includes(group))
      );
    })
    .flatMap(({ pixels }) => pixels);
}

/** Mesure les sept invariants d'une configuration ; rend les échecs. */
export function measure(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
  allowed: ReadonlySet<number>,
): Failures {
  const failures: Failures = {};
  const probe = probePortrait(atlas, config, palettes, { freckles: false });
  const code = (group: string) => probe.names.indexOf(group) + 1;
  const eyes = code(atlas.groups.eyes);
  const hairFront = code(atlas.groups.hairLayers.front);
  const hairBack = code(atlas.groups.hairLayers.back);
  const isHair = (i: number) => {
    const group = probe.groups[i];
    return group !== 0 && (group === hairFront || group === hairBack);
  };

  // (a) l'iris et la pupille de chaque œil ; le cache-œil couvre un œil à dessein.
  if (!config.accessories.includes('cache_oeil')) {
    const iris = [0, 0];
    const pupil = [false, false];
    const { base, dark, light } = atlas.roles.iris;
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (probe.groups[i] !== eyes) continue;
      const side = i % SIZE < MIDDLE ? 0 : 1;
      const role = probe.roles[i];
      if (role === base || role === dark || role === light) iris[side] = (iris[side] ?? 0) + 1;
      if (role === PUPIL) pupil[side] = true;
    }
    const [left = 0, right = 0] = iris;
    if (
      left < IRIS_MIN ||
      right < IRIS_MIN ||
      Math.abs(left - right) > 1 ||
      !pupil[0] ||
      !pupil[1]
    ) {
      failures.iris = `iris ${String(left)}/${String(right)}, pupilles ${String(pupil[0])}/${String(pupil[1])}`;
    }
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
      if (lensCenters[0]?.[1] !== lensCenters[1]?.[1]) problems.push('verres à deux hauteurs');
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

  // (d) les mèches avant sur les yeux, et sur les joues du vieux.
  // L'œil lui-même (rôles 40 à 46), non le contexte de peau que portent ses calques.
  const eyeLayers = probe.layers.filter(({ group }) => group === atlas.groups.eyes);
  let covered = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const inEye = eyeLayers.some(
      ({ image }) => image[i] >>> 24 !== 0 && EYE_ROLES.includes(image[i] & 255),
    );
    if (inEye && probe.groups[i] === hairFront) covered++;
  }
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
  if (covered > 0 || cheeks > 0) {
    failures['mèches'] =
      `${String(covered)} pixels d'œil et ${String(cheeks)} de joue sous les mèches`;
  }

  // (e) les fragments de cheveux isolés : la barbe, aux tons des cheveux, compte avec eux.
  // Un groupe absent du portrait a le code 0, celui des pixels transparents : il n'en est pas.
  const beard = new Set(BEARD_GROUPS.map(code).filter((group) => group !== 0));
  const hair = new Set<number>();
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (isHair(i) || beard.has(probe.groups[i] ?? 0)) hair.add(i);
  }
  const small = components(hair, true).filter(
    (part) => part.length < FRAGMENT_MIN && part.some((i) => isHair(i)),
  );
  if (small.length > 0) {
    failures.fragments = `${String(small.length)} fragments de ${small.map((p) => p.length).join(', ')} pixels`;
  }

  // (f) les couleurs.
  const image = composePortrait(atlas, config, palettes, { freckles: false });
  let strays = 0;
  for (let i = 0; i < image.length; i += 4) {
    if (image[i + 3] === 0) continue;
    if (!allowed.has(packRgb(image[i] ?? 0, image[i + 1] ?? 0, image[i + 2] ?? 0))) strays++;
  }
  if (strays > 0) failures.couleurs = `${String(strays)} pixels hors des palettes`;

  // (g) les trous du visage.
  const holes = faceHoles(probe);
  if (holes.length > 0) {
    const at = holes
      .slice(0, 4)
      .map((i) => `(${String(i % SIZE)},${String(Math.floor(i / SIZE))})`);
    failures.trous = `${String(holes.length)} pixels transparents enclos, ${at.join(' ')}`;
  }
  return failures;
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
