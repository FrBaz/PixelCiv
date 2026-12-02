// Fidélité du compositeur de Portrait64 (tâche 2b.9, ADR 0023) : chaque cas que Python a rendu
// (tools/portrait64/reference.json, versé par tools/portrait64-import/import.py au commit
// cf1ab81 d'AvatarGenerator), refait par src/gen/portrait64 : les 411 cas de
// review/rendered-cases.json, l'extension de 1 185 configurations et les 200 configurations aux
// ancres libres, soit 1 796 cas, comparés par l'empreinte SHA-256 de leurs octets RGBA.
//
// Le perfectionnement corrige Portrait64 par le registre des écarts
// (tools/portrait64/divergences.json, ADR 0023, § 4). Défait, il rend l'import fidèle, dont chaque
// cas doit redonner l'image de Python au pixel près ; appliqué, chaque cas rend l'image de Python,
// ou l'empreinte que le registre lui donne s'il le change, et seulement dans les gabarits et les
// zones des corrections qui le nomment.
//
// Écarts par décision de l'ADR 0023 (§ 3) : les taches que Python tire par MT19937 sont tirées
// ici par un flux de src/core/rng.ts ; un cas aux taches tirées se compare donc sans elles, à
// l'empreinte que Python donne sans elles.
//
// Une correction qui entre au registre y a d'abord son entrée (nom, raison, gabarits, zones,
// calques, valeurs) ; ses cas et les empreintes se rangent par :
//   UPDATE_DIVERGENCES='<nom de la correction>' npx vitest run tools/portrait64/fidelity.test.ts
// puis npx prettier --write tools/portrait64/divergences.json.
//
// Les tests qui composent les 1 796 cas prennent chacun de 20 à 30 secondes seuls, davantage sous la
// charge de la suite entière : leur délai est de 120 secondes.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { atlasFromBoxes } from '../../src/gen/portrait64/atlas';
import { chooseRig, composePortrait } from '../../src/gen/portrait64/compose';
import type {
  Portrait64Config,
  Portrait64Palettes,
  PortraitAtlas,
} from '../../src/gen/portrait64/types';
import { buildPortraitModule, loadPortrait64 } from '../portrait-atlas';
import {
  expected,
  extensionConfig,
  freePalettes,
  loadAtlas,
  loadFaithfulAtlas,
  loadReference,
  loadRegistry,
  palettesOf,
  root,
  sha256,
} from './oracle';
import {
  checkRegistry,
  outsideZones,
  registryProblems,
  valueAt,
  type Registry,
  type Rendered,
} from './registry';

/**
 * Les cas de contrôle aux taches tirées, comparés sans elles (ADR 0023, § 3) : la place des
 * taches dépend du générateur, MT19937 et SHA-256 dans Python, src/core/rng.ts ici.
 */
const DRAWN_FRECKLES = [
  'random · 47 / 3-15 / male',
  'random · 50 / 3-15 / female',
  'random · 56 / 15+ / male',
  'random · 58 / 15+ / male',
  'random · 64 / 3-15 / male',
  'random · 69 / 15+ / male',
  'random · 73 / 3-15 / male',
  'random · 75 / 3-15 / female',
];

const REGISTRY = join(root, 'tools/portrait64/divergences.json');
const atlas = loadAtlas();
const reference = loadReference();

/** Un cas à rendre : son identifiant, sa configuration, ses palettes, l'empreinte de Python. */
interface Case {
  readonly id: string;
  readonly config: Portrait64Config;
  readonly palettes: Portrait64Palettes;
  readonly python: string;
  readonly freckles: boolean;
}

const control: Case[] = reference.cases.map((item) => ({
  id: `${item.group} · ${item.label}`,
  config: item.config,
  palettes: palettesOf(item.config),
  python: expected(item).hash,
  freckles: expected(item).freckles,
}));
const extension: Case[] = reference.extension.map((item, index) => {
  const config = extensionConfig(item);
  return {
    id: `extension ${String(index)}`,
    config,
    palettes: palettesOf(config),
    python: expected(item).hash,
    freckles: expected(item).freckles,
  };
});
const free: Case[] = reference.free.map((item, index) => ({
  id: `libre ${String(index)}`,
  config: item.config,
  palettes: freePalettes(item),
  python: expected(item).hash,
  freckles: expected(item).freckles,
}));
const cases = [...control, ...extension, ...free];

const compose = (from: PortraitAtlas, item: Case) =>
  composePortrait(from, item.config, item.palettes, { freckles: item.freckles });

/** Range au registre les cas que change la correction nommée, et toutes les empreintes. */
function updateRegistry(registry: Registry, name: string, results: readonly Rendered[]): void {
  const next = structuredClone(registry) as unknown as {
    entries: { name: string; cases: string[] }[];
    hashes: Record<string, string>;
  };
  const entry = next.entries.find((item) => item.name === name);
  if (entry === undefined) throw new Error(`correction absente du registre : ${name}`);
  const hashes = new Map(Object.entries(next.hashes));
  for (const { id, python, hash } of results) {
    const before = hashes.get(id) ?? python;
    if (hash === python) {
      hashes.delete(id);
      for (const item of next.entries) item.cases = item.cases.filter((other) => other !== id);
      continue;
    }
    hashes.set(id, hash);
    if (hash !== before && !entry.cases.includes(id)) entry.cases.push(id);
  }
  const order = new Map(results.map(({ id }, index) => [id, index]));
  const rank = (id: string) => order.get(id) ?? 0;
  for (const item of next.entries) item.cases.sort((a, b) => rank(a) - rank(b));
  next.hashes = Object.fromEntries([...hashes].sort(([a], [b]) => rank(a) - rank(b)));
  writeFileSync(REGISTRY, `${JSON.stringify(next, null, 2)}\n`);
}

describe('fidélité de Portrait64 au pixel près (ADR 0023)', () => {
  it('l’import fidèle, le registre des écarts défait, rend chacun des 1 796 cas de Python', () => {
    const faithful = loadFaithfulAtlas();
    expect([control.length, extension.length, free.length]).toEqual([411, 1185, 200]);
    const differing = cases
      .filter((item) => sha256(compose(faithful, item)) !== item.python)
      .map((item) => item.id);
    expect(differing).toEqual([]);
    const withoutFreckles = reference.cases
      .filter((item) => item.sha256WithoutFreckles !== undefined)
      .map((item) => `${item.group} · ${item.label}`);
    expect(withoutFreckles).toEqual(DRAWN_FRECKLES);
  }, 120_000);

  it('rend chaque cas de Python, ou l’empreinte que lui donne le registre', () => {
    const results = cases.map((item) => ({
      id: item.id,
      python: item.python,
      hash: sha256(compose(atlas, item)),
    }));
    const name = process.env.UPDATE_DIVERGENCES;
    if (name !== undefined && name !== '') updateRegistry(loadRegistry(), name, results);
    expect(checkRegistry(loadRegistry(), results)).toEqual([]);
  }, 120_000);

  it('ne change un cas que dans les gabarits et les zones des corrections qui le nomment', () => {
    const registry = loadRegistry();
    const faithful = loadFaithfulAtlas();
    const problems: string[] = [];
    for (const item of cases) {
      if (!Object.hasOwn(registry.hashes, item.id)) continue;
      const rig = chooseRig(atlas, item.config);
      const entries = registry.entries.filter((entry) => entry.cases.includes(item.id));
      const strangers = entries.filter((entry) => !entry.rigs.includes(rig));
      if (strangers.length > 0) {
        problems.push(`${item.id} (${rig}) : hors des gabarits de ${strangers[0]?.name ?? ''}`);
      }
      const zones = entries.flatMap((entry) => entry.zones);
      const pixels = outsideZones(compose(faithful, item), compose(atlas, item), zones);
      if (pixels.length > 0) {
        const at = pixels.slice(0, 4).map((i) => `(${String(i % 64)},${String(i >> 6)})`);
        problems.push(
          `${item.id} : ${String(pixels.length)} pixels hors des zones, ${at.join(' ')}`,
        );
      }
    }
    expect(problems).toEqual([]);
  }, 120_000);

  it('a un registre cohérent avec les données, les calques et les cas', () => {
    const registry = loadRegistry();
    expect(registryProblems(registry, new Set(cases.map((item) => item.id)))).toEqual([]);
    const data = loadPortrait64(root);
    const digest = (file: string) =>
      createHash('sha256')
        .update(readFileSync(join(root, 'assets/portraits', file)))
        .digest('hex');
    const problems: string[] = [];
    for (const entry of registry.entries) {
      for (const change of entry.data ?? []) {
        if (!isDeepStrictEqual(valueAt(data, change.path), change.to)) {
          problems.push(`${entry.name} : ${change.path.join('.')} n'a pas sa valeur corrigée`);
        }
        if ('from' in change && isDeepStrictEqual(change.from, change.to)) {
          problems.push(`${entry.name} : ${change.path.join('.')} ne change rien`);
        }
      }
      for (const layer of entry.layers ?? []) {
        if (digest(layer.file) !== layer.after) problems.push(`${layer.file} : retouche changée`);
        if (layer.from !== null && digest(layer.from) !== layer.before) {
          problems.push(`${layer.from} : calque d'origine changé`);
        }
        if (!data.layers.some((item) => item.file === layer.file && item.sha256 === layer.after)) {
          problems.push(`${layer.file} : absent des données`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('rend les mêmes portraits depuis le module de l’atlas, rangé par boîtes', () => {
    const module = buildPortraitModule(root);
    const boxed = atlasFromBoxes(module.meta, module.boxes, Buffer.from(module.pixels, 'base64'));
    const results = control.map((item) => ({
      id: item.id,
      python: item.python,
      hash: sha256(compose(boxed, item)),
    }));
    expect(checkRegistry(loadRegistry(), results)).toEqual([]);
  });

  it('rend la même image quel que soit l’ordre des appels', () => {
    const [first, second] = control;
    const a = compose(atlas, first);
    compose(atlas, second);
    expect(sha256(compose(atlas, first))).toBe(sha256(a));
  });
});
