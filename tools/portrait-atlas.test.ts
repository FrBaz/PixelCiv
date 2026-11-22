// Atlas des portraits (tâche 2b.9, ADR 0023) : les calques copiés de Portrait64 restent ceux de
// l'import, hors du registre des écarts ; chaque calque a la taille, la sorte et les rôles que
// disent les données ; le module rangé par boîtes se redéplie à l'identique ; son poids reste
// borné ; il ne se construit pas sans le crédit de Portrait64.
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BOX_FIELDS, unfoldBox } from '../src/gen/portrait64/atlas';
import {
  boxOf,
  buildPortraitModule,
  checkPortraitSources,
  loadPortraitSources,
  portraitModuleSource,
} from './portrait-atlas';

const root = fileURLToPath(new URL('..', import.meta.url));
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

/** Les calques que le registre des écarts déclare retouchés. */
function retouched(): Set<string> {
  const registry = JSON.parse(
    readFileSync(join(root, 'tools/portrait64/divergences.json'), 'utf8'),
  ) as { entries: { layers?: { file: string }[] }[] };
  return new Set(registry.entries.flatMap((entry) => (entry.layers ?? []).map((l) => l.file)));
}

describe('calques des portraits (ADR 0023)', () => {
  const sources = loadPortraitSources(root);
  const { data } = sources;

  it('gardent chaque PNG tel que l’import l’a écrit, hors du registre des écarts', () => {
    const kept = retouched();
    const changed = data.layers
      .filter(({ file }) => !kept.has(file))
      .filter(({ file, sha256: expected }) => {
        return sha256(readFileSync(join(root, 'assets/portraits', file))) !== expected;
      })
      .map(({ file }) => file);
    expect(changed).toEqual([]);
    const copied = data.layers.filter(({ file }) => file.startsWith('portrait64/'));
    expect(copied).toHaveLength(229);
    expect(data.layers.filter(({ file }) => file.startsWith('drawn/'))).toHaveLength(57);
  });

  it('sont des calques indexés aux seuls rôles de leurs tables, et des masques binaires', () => {
    expect(checkPortraitSources(sources)).toEqual([]);
    expect(sources.colors.filter((color) => color === 0)).toHaveLength(20);
    // Un rôle que la table ne déclare pas, un masque qui n'est pas binaire : refusés et nommés.
    const adult = data.rigs.adult;
    const part = adult.parts[0];
    const layers = sources.layers.map((layer) => layer.slice());
    const bad = layers[part.layer];
    bad[0] = 254;
    const mask = adult.features.ears.petites.clear;
    if (mask === undefined) throw new Error('masque des petites oreilles de l’homme absent');
    layers[mask][5] = 7;
    const problems = checkPortraitSources({ ...sources, layers });
    expect(problems).toContain(`adult/${part.name} : rôles non déclarés 254`);
    expect(problems.some((problem) => problem.endsWith('masque non binaire'))).toBe(true);
    const colors = sources.colors.map((color, index) => (index === part.layer ? 0 : color));
    expect(checkPortraitSources({ ...sources, colors })).toContain(
      `${data.layers[part.layer]?.file ?? ''} : PNG indexé attendu`,
    );
  });
});

describe('module de l’atlas des portraits (virtual:portrait-atlas)', () => {
  const sources = loadPortraitSources(root);
  const module = buildPortraitModule(root);

  it('range chaque calque par sa boîte, et le compositeur le redéplie à l’identique', () => {
    const bytes = Buffer.from(module.pixels, 'base64');
    expect(module.boxes).toHaveLength(sources.layers.length * BOX_FIELDS);
    const differing = sources.layers.filter(
      (layer, index) => !Buffer.from(unfoldBox(module.boxes, bytes, index)).equals(layer),
    );
    expect(differing).toHaveLength(0);
    // Un calque identique à un autre n'est rangé qu'une fois : 233 boîtes distinctes sur 286.
    const distinct = new Set<string>();
    for (let i = 0; i < module.boxes.length; i += BOX_FIELDS) {
      distinct.add(module.boxes.slice(i + 2, i + 5).join(':'));
    }
    expect(distinct.size).toBe(233);
    expect(boxOf(new Uint8Array(64 * 64))).toEqual([0, 0, 0, 0]);
  });

  it('ne livre au jeu que les données du compositeur : ni provenance ni fichiers', () => {
    expect(Object.keys(module.meta)).not.toContain('source');
    expect(Object.keys(module.meta)).not.toContain('layers');
    expect(module.meta.rigs).toEqual(sources.data.rigs);
  });

  it('a une empreinte et un poids bornés', () => {
    // Change quand un calque change : un calque retouché passe aussi par le registre des écarts.
    expect(sha256(JSON.stringify(module.boxes) + module.pixels)).toBe(
      '3c8d490f8fdceb022119e0e8689f387b67f9c2461ec6eabea01150e51f02dfd5',
    );
    const text = portraitModuleSource(root);
    // 186 Ko, 41 Ko compressés par gzip à la construction de cette tâche.
    expect(text.length).toBeLessThan(200_000);
    expect(gzipSync(text, { level: 9 }).length).toBeLessThan(45_000);
  });

  it('ne se construit pas sans le crédit de Portrait64 dans CREDITS.md (ADR 0008)', () => {
    const copy = mkdtempSync(join(tmpdir(), 'pixelciv-portraits-'));
    try {
      cpSync(join(root, 'data/portrait64.json'), join(copy, 'data/portrait64.json'));
      cpSync(join(root, 'assets/portraits'), join(copy, 'assets/portraits'), { recursive: true });
      const credits = readFileSync(join(root, 'CREDITS.md'), 'utf8');
      writeFileSync(join(copy, 'CREDITS.md'), credits);
      expect(portraitModuleSource(copy)).toMatch(/^export default /);
      writeFileSync(join(copy, 'CREDITS.md'), credits.replaceAll(sources.data.source.url, ''));
      expect(() => buildPortraitModule(copy)).toThrow(/CREDITS\.md ne cite pas Portrait64/);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});
