// Fidélité du compositeur de Portrait64 (tâche 2b.9, ADR 0023) : chaque cas que Python a rendu
// (tools/portrait64/reference.json, versé par tools/portrait64-import/import.py au commit
// cf1ab81 d'AvatarGenerator), refait par src/gen/portrait64, au pixel près : même empreinte
// SHA-256 des octets RGBA. Les 411 cas de review/rendered-cases.json, l'extension de 1 185
// configurations et les 200 configurations aux ancres libres.
//
// Écarts par décision de l'ADR 0023 (§ 3) : les taches que Python tire par MT19937 sont tirées
// ici par un flux de src/core/rng.ts ; un cas aux taches tirées se compare donc sans elles, à
// l'empreinte que Python donne sans elles. Toute autre différence passe par le registre des
// écarts (tools/portrait64/divergences.json), vide à ce jour.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { atlasFromBoxes } from '../../src/gen/portrait64/atlas';
import { composePortrait } from '../../src/gen/portrait64/compose';
import type {
  Portrait64Config,
  Portrait64Palettes,
  PortraitAtlas,
} from '../../src/gen/portrait64/types';
import { buildPortraitModule } from '../portrait-atlas';
import {
  expected,
  extensionConfig,
  freePalettes,
  loadAtlas,
  loadReference,
  palettesOf,
  root,
  sha256,
} from './oracle';
import { checkRegistry, unknownCases, type Registry, type Rendered } from './registry';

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

const atlas = loadAtlas();
const reference = loadReference();
const registry = JSON.parse(
  readFileSync(join(root, 'tools/portrait64/divergences.json'), 'utf8'),
) as Registry;

/** Rend un cas : son identifiant, l'empreinte attendue de Python, celle du compositeur. */
function render(
  id: string,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
  item: { readonly sha256: string; readonly sha256WithoutFreckles?: string },
  from: PortraitAtlas = atlas,
): Rendered {
  const { hash: python, freckles } = expected(item);
  return { id, python, hash: sha256(composePortrait(from, config, palettes, { freckles })) };
}

describe('fidélité de Portrait64 au pixel près (ADR 0023)', () => {
  it('rend les 411 cas de contrôle de Python, registre des écarts compris', () => {
    const results = reference.cases.map((item) =>
      render(`${item.group} · ${item.label}`, item.config, palettesOf(item.config), item),
    );
    expect(results).toHaveLength(411);
    expect(checkRegistry(registry, results)).toEqual([]);
    const withoutFreckles = reference.cases
      .filter((item) => item.sha256WithoutFreckles !== undefined)
      .map((item) => `${item.group} · ${item.label}`);
    expect(withoutFreckles).toEqual(DRAWN_FRECKLES);
  });

  it('rend les 1 185 configurations de l’extension', () => {
    const results = reference.extension.map((item, index) => {
      const config = extensionConfig(item);
      return render(`extension ${String(index)}`, config, palettesOf(config), item);
    });
    expect(results).toHaveLength(1185);
    expect(checkRegistry(registry, results)).toEqual([]);
  });

  it('rend les 200 configurations aux ancres libres (crans de gris du jeu, tons au hasard)', () => {
    const results = reference.free.map((item, index) =>
      render(`libre ${String(index)}`, item.config, freePalettes(item), item),
    );
    expect(results).toHaveLength(200);
    expect(checkRegistry(registry, results)).toEqual([]);
  });

  it('rend les mêmes portraits depuis le module de l’atlas, rangé par boîtes', () => {
    const module = buildPortraitModule(root);
    const boxed = atlasFromBoxes(module.meta, module.boxes, Buffer.from(module.pixels, 'base64'));
    const results = reference.cases.map((item) =>
      render(`${item.group} · ${item.label}`, item.config, palettesOf(item.config), item, boxed),
    );
    expect(checkRegistry(registry, results)).toEqual([]);
  });

  it('ne nomme au registre que des cas qui existent', () => {
    const ids = new Set([
      ...reference.cases.map((item) => `${item.group} · ${item.label}`),
      ...reference.extension.map((_, index) => `extension ${String(index)}`),
      ...reference.free.map((_, index) => `libre ${String(index)}`),
    ]);
    expect(ids.size).toBe(411 + 1185 + 200);
    expect(unknownCases(registry, ids)).toEqual([]);
  });

  it('rend la même image quel que soit l’ordre des appels', () => {
    const first = reference.cases[0];
    const second = reference.cases[1];
    const a = composePortrait(atlas, first.config, palettesOf(first.config));
    composePortrait(atlas, second.config, palettesOf(second.config));
    expect(sha256(composePortrait(atlas, first.config, palettesOf(first.config)))).toBe(sha256(a));
  });
});
