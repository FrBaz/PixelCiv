/**
 * Atlas des portraits (tâche 2b.9, ADR 0023 ; AST-04, REN-09).
 *
 * Au build, ce module lit data/portrait64.json (données de Portrait64, versées par
 * tools/portrait64-import/import.py), le valide par son schéma, décode les PNG indexés et gris
 * qu'il cite sous assets/portraits/ (indices bruts, tools/png.ts), vérifie que chaque calque n'a
 * que des rôles déclarés par sa table et que chaque masque est binaire, puis range les calques
 * par leur boîte, un calque identique à un autre une seule fois, dans le module virtuel
 * « virtual:portrait-atlas ». Le jeu le charge à la demande (ADR 0024) ; le compositeur,
 * src/gen/portrait64/, déplie les boîtes (atlasFromBoxes).
 *
 * Le build échoue si les données sont fausses, si un calque manque ou emploie un rôle que sa
 * table ne déclare pas, si data/portraits.json (la configuration d'un individu, ADR 0024) nomme
 * une option ou un accessoire que Portrait64 n'a pas, ou un trait sans calque dans le gabarit qui
 * le tire, ou si CREDITS.md ne cite pas Portrait64 (AST-02, ADR 0008).
 *
 * Ce module n'importe du jeu que les schémas (qui n'importent que zod) : la configuration de Vite
 * le charge, et son chargeur exige l'extension des imports relatifs.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePath, type Plugin } from 'vite';
import {
  PORTRAIT64_SIZE,
  Portrait64Schema,
  type Portrait64Data,
} from '../src/core/data/portrait64.ts';
import {
  portraitOptionProblems,
  PortraitsSchema,
  type Portraits,
} from '../src/core/data/portraits.ts';
import { decodeIndexed } from './png.ts';

/** Les données et les calques décodés, un octet par pixel. */
export interface Portrait64Sources {
  readonly data: Portrait64Data;
  readonly layers: readonly Uint8Array[];
  /** Type de couleur PNG de chaque calque : 3 indexé, 0 gris. */
  readonly colors: readonly (0 | 3)[];
}

/** Ce que le jeu reçoit du module de l'atlas, avant décodage. */
export interface PortraitAtlasModule {
  /** Les données du compositeur : data/portrait64.json sans la provenance ni les fichiers. */
  readonly meta: Omit<Portrait64Data, 'source' | 'layers'>;
  /** Cinq nombres par calque : x, y, largeur, hauteur de sa boîte, puis le début de ses octets. */
  readonly boxes: readonly number[];
  /** Les octets des boîtes, en base64. */
  readonly pixels: string;
}

export const PORTRAIT_MODULE = 'virtual:portrait-atlas';
const RESOLVED = `\0${PORTRAIT_MODULE}`;

/** Lit et valide data/portrait64.json. */
export function loadPortrait64(root: string): Portrait64Data {
  const raw: unknown = JSON.parse(readFileSync(join(root, 'data/portrait64.json'), 'utf8'));
  const parsed = Portrait64Schema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 10)
      .map((issue) => `${issue.path.join('.')} : ${issue.message}`);
    throw new Error(`data/portrait64.json :\n${issues.join('\n')}`);
  }
  return parsed.data;
}

/** Lit et valide data/portraits.json, la configuration du portrait d'un individu (ADR 0024). */
export function loadPortraits(root: string): Portraits {
  const raw: unknown = JSON.parse(readFileSync(join(root, 'data/portraits.json'), 'utf8'));
  const parsed = PortraitsSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 10)
      .map((issue) => `${issue.path.join('.')} : ${issue.message}`);
    throw new Error(`data/portraits.json :\n${issues.join('\n')}`);
  }
  return parsed.data;
}

/**
 * Les données et leurs calques décodés : celles de data/portrait64.json, ou d'autres données de
 * même forme (celles de l'import fidèle, le registre des écarts défait).
 */
export function loadPortraitSources(
  root: string,
  data: Portrait64Data = loadPortrait64(root),
): Portrait64Sources {
  const layers: Uint8Array[] = [];
  const colors: (0 | 3)[] = [];
  for (const { file } of data.layers) {
    const image = decodeIndexed(readFileSync(join(root, 'assets/portraits', file)));
    if (image.width !== PORTRAIT64_SIZE || image.height !== PORTRAIT64_SIZE) {
      throw new Error(`${file} : ${String(PORTRAIT64_SIZE)} × ${String(PORTRAIT64_SIZE)} attendu`);
    }
    layers.push(image.indices);
    colors.push(image.color);
  }
  return { data, layers, colors };
}

/** Les rôles d'un calque que sa table ne déclare pas. */
function undeclared(layer: Uint8Array, roles: readonly (readonly [number, number])[]): number[] {
  const declared = new Set([0, ...roles.map(([role]) => role)]);
  return [...new Set(layer)].filter((role) => !declared.has(role)).sort((a, b) => a - b);
}

/**
 * Les contrôles du build : chaque calque employé avec une table n'a que ses rôles, chaque masque
 * est gris et binaire, chaque autre calque indexé. Rend la liste des problèmes.
 */
export function checkPortraitSources(sources: Portrait64Sources): string[] {
  const { data, layers, colors } = sources;
  const problems: string[] = [];
  const masks = new Set<number>();
  for (const rig of Object.values(data.rigs)) {
    for (const values of Object.values(rig.features)) {
      for (const feature of Object.values(values)) {
        if (feature.clear !== undefined) masks.add(feature.clear);
      }
    }
  }
  const check = (what: string, layer: number, table: number) => {
    const roles = layers.at(layer);
    const entry = data.tables.at(table);
    if (roles === undefined || entry === undefined) return; // renvois vérifiés par le schéma
    const bad = undeclared(roles, entry.roles);
    if (bad.length > 0) problems.push(`${what} : rôles non déclarés ${bad.join(', ')}`);
  };
  layers.forEach((layer, index) => {
    const file = data.layers[index]?.file ?? String(index);
    if (masks.has(index)) {
      if (colors[index] !== 0) problems.push(`${file} : masque gris attendu`);
      if (layer.some((value) => value !== 0 && value !== 255)) {
        problems.push(`${file} : masque non binaire`);
      }
    } else if (colors[index] !== 3) problems.push(`${file} : PNG indexé attendu`);
  });
  for (const [name, rig] of Object.entries(data.rigs)) {
    for (const part of rig.parts) check(`${name}/${part.name}`, part.layer, part.table);
    for (const [category, values] of Object.entries(rig.features)) {
      for (const [value, feature] of Object.entries(values)) {
        check(`${name}/${category}/${value}`, feature.layer, feature.table);
      }
    }
    for (const kind of ['wrinkles', 'scar', 'neck', 'head'] as const) {
      for (const [item, layer] of Object.entries(rig.drawn[kind])) {
        check(`${name}/tracé ${kind} ${item}`, layer, data.drawnTable);
      }
    }
    // Les tracés de la tête propres à une forme d'oreilles (perfectionnement, tour 2).
    for (const [ears, items] of Object.entries(rig.drawn.headByEars ?? {})) {
      for (const [item, layer] of Object.entries(items)) {
        check(`${name}/tracé head ${item} (${ears})`, layer, data.drawnTable);
      }
    }
    for (const [item, layer] of Object.entries(rig.frame?.native ?? {})) {
      check(`${name}/natif ${item}`, layer, data.drawnTable);
    }
    // Les yeux natifs (perfectionnement) ont les rôles de la table de leur forme.
    for (const [shape, layer] of Object.entries(rig.frame?.eyes ?? {})) {
      const own = shape === rig.defaults.eyes;
      const table = own
        ? rig.parts.find((part) => part.group === data.groups.eyes)?.table
        : (rig.features.eyes as Readonly<Record<string, { table: number }>> | undefined)?.[shape]
            ?.table;
      if (table === undefined) problems.push(`${name}/yeux natifs ${shape} : sans table`);
      else check(`${name}/yeux natifs ${shape}`, layer, table);
    }
    for (const [shape, layer] of Object.entries(rig.frame?.eyelashes ?? {})) {
      check(`${name}/cils natifs ${shape}`, layer, data.drawnTable);
    }
    // Les sourcils natifs (tour 2) ont les rôles de la table des sourcils qu'ils remplacent.
    for (const [style, layer] of Object.entries(rig.frame?.eyebrows ?? {})) {
      const own = style === rig.defaults.eyebrows;
      const table = own
        ? rig.parts.find((part) => part.group === 'eyebrows')?.table
        : (rig.features.eyebrows as Readonly<Record<string, { table: number }>> | undefined)?.[
            style
          ]?.table;
      if (table === undefined) problems.push(`${name}/sourcils natifs ${style} : sans table`);
      else check(`${name}/sourcils natifs ${style}`, layer, table);
    }
    // Les bouches natives (tour 4) ont les rôles de la table de la bouche qu'elles remplacent.
    for (const [shape, layer] of Object.entries(rig.frame?.mouth ?? {})) {
      const own = shape === rig.defaults.mouth;
      const table = own
        ? rig.parts.find((part) => part.group === 'mouth')?.table
        : (rig.features.mouth as Readonly<Record<string, { table: number }>> | undefined)?.[shape]
            ?.table;
      if (table === undefined) problems.push(`${name}/bouche native ${shape} : sans table`);
      else check(`${name}/bouche native ${shape}`, layer, table);
    }
    if (rig.eyelashes !== null) check(`${name}/cils`, rig.eyelashes.layer, data.drawnTable);
  }
  for (const [style, entry] of Object.entries(data.hair)) {
    if (entry.fit === 'none') continue;
    check(`coiffure ${style}`, entry.back, entry.table);
    check(`coiffure ${style}`, entry.front, entry.table);
  }
  for (const [style, entry] of Object.entries(data.clothes)) {
    check(`habit ${style}`, entry.body, entry.table);
    check(`habit ${style}`, entry.collar, entry.table);
  }
  for (const [beard, entry] of Object.entries(data.beards)) {
    for (const [group, layer] of entry.layers) check(`barbe ${beard}/${group}`, layer, entry.table);
  }
  return problems;
}

/**
 * Ce que l'avis des licences distribué avec le jeu (licenses.txt, que l'écran des crédits reprendra,
 * IHM-08) dit de l'emploi de Portrait64, comme CREDITS.md : les calques du commit copiés puis
 * retouchés (assets/portraits/retouched/), et les tracés de Pillow cuits en calques
 * (assets/portraits/drawn/), recolorés et composés à l'exécution (relecture de 2b.9, problème 9).
 */
export function portrait64Use(commit: string): string {
  return `Le jeu en distribue les calques (commit ${commit}), copiés puis retouchés, et ses tracés de Pillow cuits en calques, recolorés et composés à l'exécution.`;
}

/** CREDITS.md cite-t-il Portrait64 (son lien) ? */
export function portraitCredited(root: string, data: Portrait64Data): boolean {
  return readFileSync(join(root, 'CREDITS.md'), 'utf8').includes(data.source.url);
}

/** La boîte des pixels non nuls d'un calque : x, y, largeur, hauteur (vide : 0, 0, 0, 0). */
export function boxOf(layer: Uint8Array): [number, number, number, number] {
  const size = PORTRAIT64_SIZE;
  let x0 = size;
  let y0 = size;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if ((layer[y * size + x] ?? 0) !== 0) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  return x1 < 0 ? [0, 0, 0, 0] : [x0, y0, x1 - x0 + 1, y1 - y0 + 1];
}

/** Le module de l'atlas : les données du compositeur et les calques rangés par boîtes. */
export function buildPortraitModule(root: string): PortraitAtlasModule {
  const sources = loadPortraitSources(root);
  const problems = checkPortraitSources(sources);
  problems.push(...portraitOptionProblems(loadPortraits(root), sources.data));
  if (!portraitCredited(root, sources.data)) {
    problems.push(`CREDITS.md ne cite pas Portrait64 : ${sources.data.source.url} (ADR 0008)`);
  }
  if (problems.length > 0) throw new Error(`atlas des portraits :\n${problems.join('\n')}`);
  const { source: _source, layers: _layers, ...meta } = sources.data;
  const boxes: number[] = [];
  const chunks: Uint8Array[] = [];
  const known = new Map<string, number>();
  let offset = 0;
  for (const layer of sources.layers) {
    const [x0, y0, width, height] = boxOf(layer);
    const bytes = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      const start = (y0 + y) * PORTRAIT64_SIZE + x0;
      bytes.set(layer.subarray(start, start + width), y * width);
    }
    const key = `${String(width)}:${String(height)}:${Buffer.from(bytes).toString('base64')}`;
    let at = known.get(key);
    if (at === undefined) {
      at = offset;
      known.set(key, at);
      chunks.push(bytes);
      offset += bytes.length;
    }
    boxes.push(x0, y0, width, height, at);
  }
  return { meta, boxes, pixels: Buffer.concat(chunks).toString('base64') };
}

/** Le texte du module virtuel. */
export function portraitModuleSource(root: string): string {
  return `export default ${JSON.stringify(buildPortraitModule(root))};`;
}

/**
 * Extension de Vite : le module virtuel de l'atlas des portraits, refait quand un calque,
 * data/portrait64.json, data/portraits.json ou CREDITS.md change ; en développement, la page se
 * recharge alors.
 */
export function portraitAtlas(root: string): Plugin {
  const watched = (path: string) =>
    path.includes('/assets/portraits/') ||
    path.endsWith('/data/portrait64.json') ||
    path.endsWith('/data/portraits.json') ||
    path.endsWith('/CREDITS.md');
  return {
    name: 'pixelciv-portrait-atlas',
    resolveId(id) {
      return id === PORTRAIT_MODULE ? RESOLVED : undefined;
    },
    load(id) {
      if (id !== RESOLVED) return undefined;
      for (const file of ['data/portrait64.json', 'data/portraits.json', 'CREDITS.md']) {
        this.addWatchFile(join(root, file));
      }
      for (const { file } of loadPortrait64(root).layers) {
        this.addWatchFile(join(root, 'assets/portraits', file));
      }
      return portraitModuleSource(root);
    },
    hotUpdate({ file }) {
      if (this.environment.name !== 'client' || !watched(normalizePath(file))) return;
      const graph = this.environment.moduleGraph;
      const module = graph.getModuleById(RESOLVED);
      if (module !== undefined) graph.invalidateModule(module);
      this.environment.hot.send({ type: 'full-reload' });
      return [];
    },
  };
}
