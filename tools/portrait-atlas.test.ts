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
import { portraitOptionProblems, type Portraits } from '../src/core/data/portraits';
import { BOX_FIELDS, unfoldBox } from '../src/gen/portrait64/atlas';
import {
  boxOf,
  buildPortraitModule,
  checkPortraitSources,
  loadPortraits,
  loadPortraitSources,
  portraitModuleSource,
} from './portrait-atlas';
import { loadRegistry } from './portrait64/oracle';
import { revertData } from './portrait64/registry';

const root = fileURLToPath(new URL('..', import.meta.url));
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');

describe('calques des portraits (ADR 0023)', () => {
  const sources = loadPortraitSources(root);
  const { data } = sources;

  it('gardent chaque PNG tel que l’import l’a écrit, et les retouches du registre des écarts', () => {
    const changed = data.layers
      .filter(({ file, sha256: expected }) => {
        return sha256(readFileSync(join(root, 'assets/portraits', file))) !== expected;
      })
      .map(({ file }) => file);
    expect(changed).toEqual([]);
    // Les retouches remplacent des calques de l'import ; défaites, elles rendent ses 229 PNG
    // copiés et ses 57 tracés cuits, encore présents sous assets/portraits/.
    const registry = loadRegistry(root);
    const faithful = revertData(data, registry);
    expect(faithful.layers.filter(({ file }) => file.startsWith('portrait64/'))).toHaveLength(229);
    expect(faithful.layers.filter(({ file }) => file.startsWith('drawn/'))).toHaveLength(57);
    const added = registry.entries.flatMap((e) => e.layers ?? []).filter((l) => l.from === null);
    expect(data.layers).toHaveLength(faithful.layers.length + added.length);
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
    // Un calque identique à un autre n'est rangé qu'une fois : 233 boîtes distinctes sur les 286
    // calques de l'import, 245 avec les calques ajoutés et retouchés du perfectionnement.
    const distinct = new Set<string>();
    for (let i = 0; i < module.boxes.length; i += BOX_FIELDS) {
      distinct.add(module.boxes.slice(i + 2, i + 5).join(':'));
    }
    expect(distinct.size).toBe(245);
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
      'c06d5baa8fe60f91b20411cb3d8b2641fcb5cdfe7e4976e2f339aff7583cc706',
    );
    const text = portraitModuleSource(root);
    // 186 Ko, 41 Ko compressés par gzip à la construction de cette tâche.
    expect(text.length).toBeLessThan(200_000);
    expect(gzipSync(text, { level: 9 }).length).toBeLessThan(45_000);
  });

  it('ne se construit pas sans le crédit de Portrait64 dans CREDITS.md (ADR 0008)', () => {
    const copy = mkdtempSync(join(tmpdir(), 'pixelciv-portraits-'));
    try {
      for (const file of ['data/portrait64.json', 'data/portraits.json']) {
        cpSync(join(root, file), join(copy, file));
      }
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

  it('refuse une option de data/portraits.json que Portrait64 n’a pas, ou sans calque dans son gabarit (ADR 0024)', () => {
    const portraits = loadPortraits(root);
    const data = sources.data;
    expect(portraitOptionProblems(portraits, data)).toEqual([]);
    const problems = (change: (copy: Portraits) => void) => {
      const copy = structuredClone(portraits);
      change(copy);
      return portraitOptionProblems(copy, data);
    };
    expect(
      problems((copy) => {
        copy.style.hairstyles.adult = { female: { perruque: 1 }, male: { court: 1 } };
      }),
    ).toEqual(['data/portraits.json : hairstyle : option inconnue « perruque »']);
    expect(
      problems((copy) => {
        copy.ranks.leader = { accessories: ['couronne'] };
      }),
    ).toEqual(['data/portraits.json : accessoire inconnu « couronne »']);
    expect(
      problems((copy) => {
        copy.genes.face = { field: 'hairstyle', alleles: { oval: 'court' } };
      }),
    ).toContain(
      'data/portraits.json : hairstyle : champ réglé par la configuration, pas par un gène',
    );
    expect(
      problems((copy) => {
        delete copy.drawn.ears;
      }),
    ).toEqual(['data/portraits.json : ears : choix de Portrait64 que rien ne règle']);
    // Un trait que le gabarit du bébé n'a pas, quand les données le permettent au bébé.
    const toddler = structuredClone(data);
    const eyes = toddler.rigs.toddler.features.eyes;
    delete eyes['bridés'];
    expect(portraitOptionProblems(portraits, toddler)).toEqual([
      'data/portraits.json : eyes « bridés » : sans calque dans le gabarit toddler (baby)',
    ]);
    // Le build le refuse.
    const copy = mkdtempSync(join(tmpdir(), 'pixelciv-portraits-'));
    try {
      for (const file of ['data/portrait64.json', 'CREDITS.md']) {
        cpSync(join(root, file), join(copy, file));
      }
      cpSync(join(root, 'assets/portraits'), join(copy, 'assets/portraits'), { recursive: true });
      const broken = structuredClone(portraits);
      broken.style.clothing.male = 'toge';
      writeFileSync(join(copy, 'data/portraits.json'), JSON.stringify(broken));
      expect(() => buildPortraitModule(copy)).toThrow(/clothing : option inconnue « toge »/);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });
});
