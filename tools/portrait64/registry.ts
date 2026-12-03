/**
 * Le registre des écarts de Portrait64 (tâche 2b.9, ADR 0023, § 4) :
 * tools/portrait64/divergences.json. Chaque correction du perfectionnement y a son nom, sa raison,
 * les gabarits et les zones de la toile qu'elle peut changer, les calques qu'elle retouche (rangés
 * sous assets/portraits/retouched/, SHA-256 avant et après), les valeurs de data/portrait64.json
 * qu'elle change (valeur de l'import fidèle et valeur corrigée), et les cas de contrôle qu'elle
 * change. L'empreinte nouvelle de chaque cas changé est rangée à part (`hashes`) : un cas peut
 * être changé par plusieurs corrections.
 *
 * L'import (tools/portrait64-import/import.py) applique le registre à ce que Python donne ;
 * défait (revertData), le registre rend l'import fidèle, ce que vérifie le test de fidélité en
 * rendant chaque cas par les données et les calques d'origine.
 */

/** Un calque retouché, ou ajouté (`from` nul). Chemins sous assets/portraits/. */
export interface RegistryLayer {
  readonly file: string;
  readonly from: string | null;
  readonly before: string | null;
  readonly after: string;
}

/**
 * Une valeur changée de data/portrait64.json : son chemin (clés et rangs), sa valeur dans
 * l'import fidèle (`from`, absent si la clé n'y existe pas) et sa valeur corrigée.
 */
export interface RegistryChange {
  readonly path: readonly (string | number)[];
  readonly from?: unknown;
  readonly to: unknown;
}

/** Une zone de la toile : x0, y0, x1, y1, bornes comprises. */
export type Zone = readonly [number, number, number, number];

export interface RegistryEntry {
  readonly name: string;
  readonly reason: string;
  /** Les gabarits dont elle peut changer les portraits, et où. */
  readonly rigs: readonly string[];
  readonly zones: readonly Zone[];
  readonly layers?: readonly RegistryLayer[];
  readonly data?: readonly RegistryChange[];
  /** Les cas qu'elle a changés en entrant au registre. */
  readonly cases: readonly string[];
}

export interface Registry {
  readonly entries: readonly RegistryEntry[];
  /** L'empreinte de chaque cas que change le registre. */
  readonly hashes: Readonly<Record<string, string>>;
}

/** Un cas rendu : son identifiant, l'empreinte attendue de Python, celle du compositeur. */
export interface Rendered {
  readonly id: string;
  readonly python: string;
  readonly hash: string;
}

/** Les problèmes d'un lot de cas au regard du registre ; aucun si tout concorde. */
export function checkRegistry(registry: Registry, results: readonly Rendered[]): string[] {
  const listed = new Set(registry.entries.flatMap((entry) => entry.cases));
  const problems: string[] = [];
  for (const { id, python, hash } of results) {
    const expected = Object.hasOwn(registry.hashes, id) ? registry.hashes[id] : undefined;
    if (expected === undefined) {
      if (hash !== python) problems.push(`${id} : diffère de Python, hors du registre`);
    } else if (hash === python) {
      problems.push(`${id} : rend de nouveau l'image de Python, son écart est périmé`);
    } else if (hash !== expected) {
      problems.push(`${id} : n'a ni l'empreinte de Python, ni celle du registre`);
    } else if (!listed.has(id)) {
      problems.push(`${id} : changé, sans correction du registre qui le nomme`);
    }
  }
  return problems;
}

/** La cohérence du registre lui-même : noms, gabarits et zones, cas et empreintes, retouches. */
export function registryProblems(registry: Registry, ids: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const names = new Set<string>();
  for (const entry of registry.entries) {
    if (names.has(entry.name)) problems.push(`${entry.name} : nom en double`);
    names.add(entry.name);
    if (entry.cases.length === 0) problems.push(`${entry.name} : ne change aucun cas`);
    if (entry.rigs.length === 0 || entry.zones.length === 0) {
      problems.push(`${entry.name} : sans gabarit ou sans zone`);
    }
    for (const id of entry.cases) {
      if (!ids.has(id)) problems.push(`${entry.name} : cas inconnu ${id}`);
      if (!Object.hasOwn(registry.hashes, id))
        problems.push(`${entry.name} : ${id} sans empreinte`);
    }
    for (const layer of entry.layers ?? []) {
      if (!layer.file.startsWith('retouched/')) {
        problems.push(`${entry.name} : ${layer.file} hors de retouched/`);
      }
      if ((layer.from === null) !== (layer.before === null)) {
        problems.push(`${entry.name} : ${layer.file}, origine et empreinte d'origine discordantes`);
      }
    }
  }
  const listed = new Set(registry.entries.flatMap((entry) => entry.cases));
  for (const id of Object.keys(registry.hashes)) {
    if (!listed.has(id)) problems.push(`${id} : empreinte sans correction qui le nomme`);
  }
  return problems;
}

type Json = unknown;

const isRecord = (value: Json): value is Record<string, Json> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Remplace la valeur au bout d'un chemin, ou retire sa clé (`value` sans `v`). */
function setAt(root: Json, path: readonly (string | number)[], value: { readonly v?: Json }): void {
  let node = root;
  for (const key of path.slice(0, -1)) {
    const next: Json = Array.isArray(node)
      ? (node as Json[])[key as number]
      : isRecord(node)
        ? node[key]
        : undefined;
    if (next === undefined) throw new Error(`chemin absent : ${path.join('.')}`);
    node = next;
  }
  const last = path.at(-1);
  if (last === undefined) throw new Error('chemin vide');
  if (Array.isArray(node)) {
    if (!('v' in value)) throw new Error(`rang retiré d'une liste : ${path.join('.')}`);
    (node as Json[])[last as number] = value.v;
  } else if (isRecord(node)) {
    if ('v' in value) node[last] = value.v;
    else Reflect.deleteProperty(node, last);
  } else throw new Error(`chemin absent : ${path.join('.')}`);
}

/** La valeur au bout d'un chemin, ou undefined. */
export function valueAt(root: Json, path: readonly (string | number)[]): Json {
  let node = root;
  for (const key of path) {
    if (Array.isArray(node)) node = (node as Json[])[key as number];
    else if (isRecord(node) && Object.hasOwn(node, key)) node = node[key];
    else return undefined;
  }
  return node;
}

/**
 * Les données de l'import fidèle : data/portrait64.json, le registre défait (valeurs d'origine,
 * calques d'origine, calques ajoutés retirés de la fin de la liste).
 */
export function revertData<T>(data: T, registry: Registry): T {
  const copy = structuredClone(data) as Json;
  const layers = isRecord(copy) ? copy.layers : undefined;
  if (!Array.isArray(layers)) throw new Error('données sans calques');
  for (const entry of [...registry.entries].reverse()) {
    for (const change of [...(entry.data ?? [])].reverse()) {
      setAt(copy, change.path, 'from' in change ? { v: change.from } : {});
    }
    for (const layer of [...(entry.layers ?? [])].reverse()) {
      if (layer.from === null) {
        const last = layers.at(-1) as { file?: string } | undefined;
        if (last?.file !== layer.file)
          throw new Error(`calque ajouté hors de la fin : ${layer.file}`);
        layers.pop();
        continue;
      }
      const item = layers.find((l) => isRecord(l) && l.file === layer.file) as
        { file: string; sha256: string } | undefined;
      if (item === undefined) throw new Error(`calque retouché absent des données : ${layer.file}`);
      item.file = layer.from;
      item.sha256 = layer.before ?? '';
    }
  }
  return copy as T;
}

/** Une zone contient-elle ce pixel ? */
export const inZone = (zone: Zone, x: number, y: number): boolean =>
  x >= zone[0] && x <= zone[2] && y >= zone[1] && y <= zone[3];

/**
 * Les pixels d'un portrait changés hors de zones données, au regard de l'image de l'import fidèle
 * (octets RGBA) : leurs rangs dans l'image.
 */
export function outsideZones(
  faithful: Uint8Array | Uint8ClampedArray,
  current: Uint8Array | Uint8ClampedArray,
  zones: readonly Zone[],
  size = 64,
): number[] {
  const outside: number[] = [];
  for (let i = 0; i < size * size; i++) {
    let same = true;
    for (let c = 0; c < 4; c++) if (faithful[i * 4 + c] !== current[i * 4 + c]) same = false;
    if (same) continue;
    if (!zones.some((zone) => inZone(zone, i % size, Math.floor(i / size)))) outside.push(i);
  }
  return outside;
}
