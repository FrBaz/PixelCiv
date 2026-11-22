/**
 * Recoloration des calques de Portrait64 (tâche 2b.9, ADR 0023 ; REN-09) : chaque rôle d'un
 * calque a sa recette (runtime.evaluate_recipe), évaluée sur les ancres des palettes ; une
 * table de rôles devient une table de 256 couleurs (runtime.role_table). Les arrondis sont ceux
 * de Python : au pair à égalité.
 *
 * Aucun état n'est gardé ici : une table se calcule pour un atlas et des palettes, et c'est à
 * l'appelant de la garder s'il le veut (compose.ts la garde le temps d'un portrait).
 */
import { roundHalfEven } from '../../core/dmath';
import { MATERIAL_ANCHORS, type Material, type Recipe } from '../../core/data/portrait64';
import { packRgb } from './canvas';
import type { Portrait64Palettes, PortraitAtlas, Rgb } from './types';

/** Une couleur #rrggbb. */
export function parseColor(hex: string): Rgb {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

const clamp255 = (value: number) => Math.min(255, Math.max(0, value));

/** Les ancres de chaque matière, contour compris. */
export type Anchors = Readonly<Record<Material, readonly Rgb[]>>;

const isChannel = (value: number) => Number.isInteger(value) && value >= 0 && value <= 255;

/**
 * Vérifie des palettes (le nombre d'ancres de chaque matière, des canaux entiers de 0 à 255) et
 * rend leurs ancres ; le contour est celui de l'atlas s'il n'est pas donné.
 */
export function anchorsOf(atlas: PortraitAtlas, palettes: Portrait64Palettes): Anchors {
  const anchors: Anchors = {
    skin: palettes.skin,
    hair: palettes.hair,
    cloth: palettes.cloth,
    outline: [palettes.outline ?? parseColor(atlas.outline)],
  };
  for (const material of Object.keys(MATERIAL_ANCHORS) as Material[]) {
    const values = anchors[material];
    if (values.length !== MATERIAL_ANCHORS[material]) {
      throw new Error(
        `palette ${material} : ${String(MATERIAL_ANCHORS[material])} ancres attendues, ${String(values.length)} reçues`,
      );
    }
    for (const colour of [...values, palettes.eye.iris, palettes.eye.dark]) {
      if ((colour as readonly number[]).length !== 3 || !colour.every(isChannel)) {
        throw new Error(`palette ${material} : couleur invalide ${JSON.stringify(colour)}`);
      }
    }
  }
  return anchors;
}

/** La couleur d'une recette sur ces ancres. */
export function evaluateRecipe(recipe: Recipe, anchors: Anchors): Rgb {
  switch (recipe.op) {
    case 'anchor': {
      const value = anchors[recipe.material].at(recipe.slot);
      if (value === undefined) {
        throw new Error(`ancre absente : ${recipe.material}[${String(recipe.slot)}]`);
      }
      return value;
    }
    case 'literal':
      return parseColor(recipe.value);
    case 'scale': {
      const [r, g, b] = evaluateRecipe(recipe.value, anchors);
      const f = recipe.factor;
      return [
        clamp255(roundHalfEven(r * f)),
        clamp255(roundHalfEven(g * f)),
        clamp255(roundHalfEven(b * f)),
      ];
    }
    case 'mix': {
      const a = evaluateRecipe(recipe.a, anchors);
      const b = evaluateRecipe(recipe.b, anchors);
      const t = recipe.amount;
      return [
        roundHalfEven(a[0] * (1 - t) + b[0] * t),
        roundHalfEven(a[1] * (1 - t) + b[1] * t),
        roundHalfEven(a[2] * (1 - t) + b[2] * t),
      ];
    }
  }
}

const sameColor = (a: Rgb, b: Rgb) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * Les couleurs de l'iris quand les yeux ne sont pas ceux du témoin de la table : l'iris et son
 * ombre sont ceux des palettes ; l'iris clair garde son écart à l'iris écrit, ou, sans tons
 * écrits, se mêle au reflet (runtime.role_table). Rend `null` quand les yeux sont ceux du
 * témoin : les tons écrits restent.
 */
export function irisColors(
  atlas: PortraitAtlas,
  table: number,
  eye: Portrait64Palettes['eye'],
): { readonly base: Rgb; readonly dark: Rgb; readonly light: Rgb } | null {
  const data = atlas.tables.at(table);
  if (data === undefined) throw new Error(`table de rôles absente : ${String(table)}`);
  const witness = data.eye;
  if (witness === null) return null;
  if (
    sameColor(eye.iris, parseColor(witness.iris)) &&
    sameColor(eye.dark, parseColor(witness.dark))
  ) {
    return null;
  }
  const { iris } = eye;
  let light: Rgb;
  if (data.irisBase !== null && data.irisLight !== null) {
    const base = parseColor(data.irisBase);
    const written = parseColor(data.irisLight);
    light = [
      clamp255(iris[0] + written[0] - base[0]),
      clamp255(iris[1] + written[1] - base[1]),
      clamp255(iris[2] + written[2] - base[2]),
    ];
  } else {
    const highlight = parseColor(atlas.highlight);
    const [a, b] = atlas.irisLight;
    light = [
      roundHalfEven(iris[0] * a + highlight[0] * b),
      roundHalfEven(iris[1] * a + highlight[1] * b),
      roundHalfEven(iris[2] * a + highlight[2] * b),
    ];
  }
  return { base: iris, dark: eye.dark, light };
}

/**
 * La table de couleurs d'une table de rôles pour ces palettes : la couleur opaque de chaque rôle
 * déclaré, 0 (transparent) ailleurs.
 */
export function colorTable(
  atlas: PortraitAtlas,
  table: number,
  palettes: Portrait64Palettes,
  anchors: Anchors = anchorsOf(atlas, palettes),
): Uint32Array {
  const data = atlas.tables.at(table);
  if (data === undefined) throw new Error(`table de rôles absente : ${String(table)}`);
  const lut = new Uint32Array(256);
  for (const [role, index] of data.roles) {
    const recipe = atlas.recipes.at(index);
    if (recipe === undefined) throw new Error(`recette absente : ${String(index)}`);
    const [r, g, b] = evaluateRecipe(recipe, anchors);
    lut[role] = packRgb(r, g, b);
  }
  const iris = irisColors(atlas, table, palettes.eye);
  if (iris !== null) {
    const declared = new Set(data.roles.map(([role]) => role));
    const roles = atlas.roles.iris;
    for (const [role, colour] of [
      [roles.base, iris.base],
      [roles.dark, iris.dark],
      [roles.light, iris.light],
    ] as const) {
      if (declared.has(role)) lut[role] = packRgb(colour[0], colour[1], colour[2]);
    }
  }
  return lut;
}
