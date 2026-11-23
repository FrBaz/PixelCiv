/**
 * L'oracle de Portrait64 (tâche 2b.9, ADR 0023) : les cas que Python a rendus, rangés par
 * tools/portrait64-import/import.py dans tools/portrait64/reference.json, et ce qu'il faut au
 * compositeur pour les refaire : l'atlas décodé, la configuration et les palettes de chaque cas.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Portrait64Schema } from '../../src/core/data/portrait64';
import { atlasFromLayers } from '../../src/gen/portrait64/atlas';
import { parseColor } from '../../src/gen/portrait64/recipes';
import type {
  Portrait64Config,
  Portrait64Palettes,
  PortraitAtlas,
} from '../../src/gen/portrait64/types';
import { loadPortrait64, loadPortraitSources } from '../portrait-atlas';
import { revertData, type Registry } from './registry';

export const root = fileURLToPath(new URL('../..', import.meta.url));

/** Une configuration de Python : les champs du compositeur, et le nom de ses palettes. */
export type PythonConfig = Portrait64Config & {
  readonly skin: string;
  readonly hair_color: string;
  readonly eye_color: string;
  readonly clothing_color: string;
};

/** Un cas de review/rendered-cases.json et son empreinte. */
export interface ControlCase {
  readonly label: string;
  readonly group: string;
  readonly config: PythonConfig;
  readonly sha256: string;
  /** Pour les cas aux taches tirées : l'empreinte que Python donne sans les taches. */
  readonly sha256WithoutFreckles?: string;
}

/** Un cas de l'extension : son écart au défaut de son gabarit. */
export interface ExtensionCase {
  readonly rig: string;
  readonly kind: string;
  readonly changes: Partial<PythonConfig>;
  readonly sha256: string;
  readonly sha256WithoutFreckles?: string;
}

/** Un cas de l'oracle libre : ses ancres, hors des palettes de l'auteur. */
export interface FreeCase {
  readonly kind: string;
  readonly config: PythonConfig;
  readonly anchors: {
    readonly skin: readonly string[];
    readonly hair: readonly string[];
    readonly cloth: readonly string[];
    readonly eye: readonly string[];
  };
  readonly sha256: string;
  readonly sha256WithoutFreckles?: string;
}

export interface Reference {
  readonly commit: string;
  readonly pillow: string;
  /** Les palettes de l'auteur (portrait64/palettes.py). */
  readonly palettes: Readonly<
    Record<'skin' | 'hair' | 'cloth' | 'eyes', Readonly<Record<string, readonly string[]>>>
  >;
  readonly bases: Readonly<Record<string, PythonConfig>>;
  readonly cases: readonly ControlCase[];
  readonly extension: readonly ExtensionCase[];
  readonly free: readonly FreeCase[];
}

let reference: Reference | undefined;

export function loadReference(): Reference {
  reference ??= JSON.parse(
    readFileSync(join(root, 'tools/portrait64/reference.json'), 'utf8'),
  ) as Reference;
  return reference;
}

/** L'atlas tel que les données et les calques du dépôt le donnent. */
export function loadAtlas(base = root): PortraitAtlas {
  const { data, layers } = loadPortraitSources(base);
  const { source: _source, layers: _files, ...meta } = data;
  return atlasFromLayers(meta, layers);
}

/** Le registre des écarts, tools/portrait64/divergences.json. */
export function loadRegistry(base = root): Registry {
  return JSON.parse(
    readFileSync(join(base, 'tools/portrait64/divergences.json'), 'utf8'),
  ) as Registry;
}

/**
 * L'atlas de l'import fidèle : les données et les calques du dépôt, le registre des écarts défait
 * (valeurs et calques d'origine). Il doit rendre chaque cas comme Python.
 */
export function loadFaithfulAtlas(base = root): PortraitAtlas {
  const data = Portrait64Schema.parse(revertData(loadPortrait64(base), loadRegistry(base)));
  const { layers } = loadPortraitSources(base, data);
  const { source: _source, layers: _files, ...meta } = data;
  return atlasFromLayers(meta, layers);
}

const colors = (values: readonly string[] | undefined, what: string) => {
  if (values === undefined) throw new Error(`palette inconnue : ${what}`);
  return values.map(parseColor);
};

/** L'iris et son ombre d'une palette d'yeux. */
function eyeOf(values: readonly string[] | undefined, what: string): Portrait64Palettes['eye'] {
  const tones = colors(values, what);
  if (tones.length !== 2) throw new Error(`yeux : ${what}`);
  return { iris: tones[0], dark: tones[1] };
}

/** L'entrée propre d'une table, ou undefined. */
const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** Les palettes d'une configuration de Python, par leurs noms dans les palettes de l'auteur. */
export function palettesOf(config: PythonConfig): Portrait64Palettes {
  const { palettes } = loadReference();
  return {
    skin: colors(own(palettes.skin, config.skin), config.skin),
    hair: colors(own(palettes.hair, config.hair_color), config.hair_color),
    cloth: colors(own(palettes.cloth, config.clothing_color), config.clothing_color),
    eye: eyeOf(own(palettes.eyes, config.eye_color), config.eye_color),
  };
}

/** Les palettes d'un cas libre, de ses ancres. */
export function freePalettes(item: FreeCase): Portrait64Palettes {
  return {
    skin: colors(item.anchors.skin, 'peau'),
    hair: colors(item.anchors.hair, 'cheveux'),
    cloth: colors(item.anchors.cloth, 'tissu'),
    eye: eyeOf(item.anchors.eye, 'yeux du cas libre'),
  };
}

/** La configuration complète d'un cas de l'extension. */
export function extensionConfig(item: ExtensionCase): PythonConfig {
  const base = own(loadReference().bases, item.rig);
  if (base === undefined) throw new Error(`gabarit sans défaut : ${item.rig}`);
  return { ...base, ...item.changes };
}

export const sha256 = (bytes: Uint8Array | Uint8ClampedArray): string =>
  createHash('sha256').update(bytes).digest('hex');

/** L'empreinte attendue d'un cas, et s'il se compare sans ses taches tirées. */
export function expected(item: {
  readonly sha256: string;
  readonly sha256WithoutFreckles?: string;
}): { readonly hash: string; readonly freckles: boolean } {
  return item.sha256WithoutFreckles === undefined
    ? { hash: item.sha256, freckles: true }
    : { hash: item.sha256WithoutFreckles, freckles: false };
}
