// Invariants des défauts nommés de Portrait64 (tâche 2b.9, ADR 0023, § 4 ; requis 4 de la
// critique) : sur le défaut de chaque gabarit, chacune de ses options, l'extension et les
// configurations que permet data/portraits.json (ADR 0024, § 5), chaque invariant ne manque que
// là où le dit la liste des échecs connus,
// tools/portrait64/invariants-known.json. Le portage étant fidèle, cette liste est celle des
// défauts de Portrait64 au commit cf1ab81 ; le perfectionnement doit la vider. Une correction
// qui en retire des échecs fait échouer ce test tant que la liste n'est pas refaite :
//   UPDATE_INVARIANTS=1 npx vitest run tools/portrait64/invariants.test.ts
// Un nouvel échec, lui, est une régression.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadGameData } from '../../src/core/data';
import { GREY_LEVELS } from '../../src/core/visual';
import { entryOf } from '../../src/gen/portrait64/atlas';
import { chooseRig, composePortrait, probePortrait } from '../../src/gen/portrait64/compose';
import { portraitPalettes } from '../../src/render/portraitLooks';
import { loadPortraits } from '../portrait-atlas';
import {
  allowedColors,
  browProblems,
  chevrons,
  clothInFace,
  components,
  contrastRatio,
  dataSamples,
  eyeProblems,
  eyeWhites,
  eyesUnderHair,
  eyesUnderSkin,
  faceHoles,
  glassesFrame,
  hairInkClumps,
  hairRims,
  holesOf,
  inkClumps,
  islandsOf,
  lashSides,
  lensInteriors,
  measure,
  mouthStroke,
  neckTeeth,
  openedBy,
  samples,
  SIZE,
  type Invariant,
} from './invariants';
import {
  extensionConfig,
  loadAtlas,
  loadReference,
  palettesOf,
  root,
  type PythonConfig,
} from './oracle';

const KNOWN = join(root, 'tools/portrait64/invariants-known.json');
const INVARIANTS: readonly Invariant[] = [
  'iris',
  'lunettes',
  'bords',
  'mèches',
  'fragments',
  'couleurs',
  'trous',
  'peau',
  'îlots',
];

type Known = Record<Invariant, string[]>;

/** Un pixel de la toile, en (x,y). */
const pixelAt = (i: number) => `(${String(i % SIZE)},${String(Math.floor(i / SIZE))})`;

/** Ce qui est dans `a` et pas dans `b`, invariant par invariant. */
function missing(a: Known, b: Known): Partial<Known> {
  const result: Partial<Known> = {};
  for (const name of INVARIANTS) {
    const extra = a[name].filter((key) => !b[name].includes(key));
    if (extra.length > 0) result[name] = extra;
  }
  return result;
}

describe('invariants des défauts nommés de Portrait64 (requis 4)', () => {
  it('ne manquent que là où la liste des échecs connus le dit', () => {
    const atlas = loadAtlas();
    const reference = loadReference();
    // Le défaut de chaque gabarit et chacune de ses options, l'extension, et les configurations
    // que permet data/portraits.json (ADR 0024, § 5), la barbe et la calvitie aux adultes et aux
    // aînés.
    const list = samples(atlas, reference.bases, [
      ...reference.extension.map((item) => ({ rig: item.rig, config: extensionConfig(item) })),
      ...dataSamples(atlas, loadPortraits(root), reference.bases, ['adult', 'elder']),
    ]);
    expect(list.length).toBe(2979);
    const failures: Known = {
      iris: [],
      lunettes: [],
      bords: [],
      mèches: [],
      fragments: [],
      couleurs: [],
      trous: [],
      peau: [],
      îlots: [],
    };
    const allowed = new Map<string, Set<number>>();
    for (const { key, config } of list) {
      const palettes = palettesOf(config);
      const names = [
        config.skin,
        config.hair_color,
        config.eye_color,
        config.clothing_color,
      ].join();
      let colors = allowed.get(names);
      if (colors === undefined) {
        colors = allowedColors(atlas, palettes);
        allowed.set(names, colors);
      }
      for (const name of Object.keys(measure(atlas, config, palettes, colors)) as Invariant[]) {
        failures[name].push(key);
      }
    }
    for (const name of INVARIANTS) failures[name].sort();
    if (process.env.UPDATE_INVARIANTS === '1') {
      writeFileSync(KNOWN, `${JSON.stringify(failures, null, 2)}\n`);
    }
    const known = JSON.parse(readFileSync(KNOWN, 'utf8')) as Known;
    expect({ nouveaux: missing(failures, known), corrigés: missing(known, failures) }).toEqual({
      nouveaux: {},
      corrigés: {},
    });
    // Une centaine de secondes seul ; plus, sous la charge de la suite entière.
  }, 300_000);

  it('ne laisse aucun trou dans le visage, pour toute mâchoire, oreille, barbe et coiffure (g)', () => {
    // Défauts 1 et 14 du premier tour : le fond de la fiche se voyait sous la lèvre du vieux, entre
    // l'oreille et la joue, dans la barbe de l'homme. Chaque gabarit, toutes ses mâchoires, toutes
    // ses oreilles et toutes ses coiffures ; toutes les barbes pour l'homme et le vieux.
    const atlas = loadAtlas();
    const reference = loadReference();
    const problems: string[] = [];
    let count = 0;
    for (const [rig, base] of Object.entries(reference.bases)) {
      const bearded = rig === 'adult' || rig === 'elder';
      for (const jaw of atlas.choices.jaw) {
        for (const ears of atlas.choices.ears) {
          for (const beard of bearded ? atlas.choices.beard : [base.beard]) {
            for (const hairstyle of atlas.choices.hairstyle) {
              const config = { ...base, jaw, ears, beard, hairstyle };
              const holes = faceHoles(probePortrait(atlas, config, palettesOf(config)));
              count++;
              if (holes.length > 0) {
                const at = holes.slice(0, 3).map((i) => `(${String(i % SIZE)},${String(i >> 6)})`);
                problems.push(`${rig} ${jaw} ${ears} ${beard} ${hairstyle} : ${at.join(' ')}`);
              }
            }
          }
        }
      }
    }
    expect(count).toBe(2925);
    expect(problems).toEqual([]);
  }, 120_000);

  it('montre deux yeux semblables et entiers, devant la mèche et sous aucune peau (a, d, h)', () => {
    // Défauts 2, 3 et 4 du premier tour : yeux réduits du bébé et du vieux, peau des sourcils sur
    // l'œil, mèche avant sur l'œil et les cils. Chaque gabarit, les deux sexes des enfants, chaque
    // forme d'yeux, avec chaque coiffure puis chaque sourcil.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const bodies = [
      bases.toddler,
      { ...bases.toddler, sex: 'female' },
      bases.youth,
      { ...bases.youth, sex: 'female' },
      bases.woman,
      bases.adult,
      bases.elder,
    ];
    const problems: string[] = [];
    let count = 0;
    for (const base of bodies) {
      for (const eyes of atlas.choices.eyes) {
        const variants = [
          ...atlas.choices.hairstyle.map((hairstyle) => ({ hairstyle })),
          ...atlas.choices.eyebrows.map((eyebrows) => ({ eyebrows })),
        ];
        for (const change of variants) {
          const config = { ...base, eyes, accessories: [], ...change };
          const probe = probePortrait(atlas, config, palettesOf(config), { freckles: false });
          const found = [...eyeProblems(atlas, config, probe)];
          const under = eyesUnderHair(atlas, probe);
          if (under > 0) found.push(`${String(under)} pixels d'œil sous la mèche`);
          const buried = eyesUnderSkin(atlas, probe);
          if (buried > 0) found.push(`${String(buried)} pixels d'œil sous la peau`);
          const [left, right] = lashSides(probe);
          if (left > 0 !== right > 0) found.push(`cils ${String(left)}/${String(right)}`);
          count++;
          if (found.length > 0) {
            problems.push(
              `${config.age} ${config.sex} ${eyes} ${JSON.stringify(change)} : ${found.join(', ')}`,
            );
          }
        }
      }
    }
    expect(count).toBe(525);
    expect(problems).toEqual([]);
  }, 120_000);

  it('trace les yeux natifs sans chevron, cils compris (défaut 1 du tour 2)', () => {
    // Les cils montants de la fille et le coin tombant de l'œil « tombants » partaient du même
    // pixel : l'œil se lisait barré d'une croix. Chaque gabarit à yeux natifs, chaque forme.
    const atlas = loadAtlas();
    const problems: string[] = [];
    let count = 0;
    for (const [name, rig] of Object.entries(atlas.rigs)) {
      const frame = rig.frame;
      if (frame?.eyes === undefined) continue;
      for (const [shape, layer] of Object.entries(frame.eyes)) {
        const lashes = frame.eyelashes === undefined ? undefined : entryOf(frame.eyelashes, shape);
        const ink = new Set<number>();
        for (const index of [layer, ...(lashes === undefined ? [] : [lashes])]) {
          atlas.layer(index).forEach((role, i) => {
            if (role === 1) ink.add(i);
          });
        }
        count++;
        const found = chevrons(ink);
        if (found.length > 0) {
          const at = found.map((i) => `(${String(i % SIZE)},${String(i >> 6)})`).join(' ');
          problems.push(`${name} ${shape} : chevrons en ${at}`);
        }
      }
    }
    expect(count).toBe(10);
    expect(problems).toEqual([]);
  });

  it('trace des yeux natifs symétriques, chacun son propre miroir (défaut 3 du tour 3)', () => {
    // Les yeux « ronds » du bébé, dessinés au premier tour, n'avaient pas deux yeux semblables :
    // l'œil droit, plus noir, encoché, plus court d'un pixel en haut. La silhouette de chaque calque
    // natif des yeux est son propre miroir par x' = 64 − x, et ses deux yeux ont autant d'encre.
    const atlas = loadAtlas();
    const problems: string[] = [];
    let count = 0;
    for (const [name, rig] of Object.entries(atlas.rigs)) {
      for (const [shape, layer] of Object.entries(rig.frame?.eyes ?? {})) {
        const roles = atlas.layer(layer);
        const odd: number[] = [];
        const ink = [0, 0];
        roles.forEach((role, i) => {
          if (role === 0) return;
          const x = i % SIZE;
          const mirror = i - x + (SIZE - x);
          if (x === 0 || (roles[mirror] ?? 0) === 0) odd.push(i);
          if ([1, 40, 44, 45, 46].includes(role)) ink[x < SIZE / 2 ? 0 : 1]++;
        });
        count++;
        if (odd.length > 0 || ink[0] !== ink[1]) {
          const at = odd.slice(0, 3).map((i) => `(${String(i % SIZE)},${String(i >> 6)})`);
          problems.push(`${name} ${shape} : ${at.join(' ')} sans miroir, encre ${ink.join('/')}`);
        }
      }
    }
    expect(count).toBe(10);
    expect(problems).toEqual([]);
  });

  it('ne laisse sous les lunettes natives aucun cil hors des verres (défaut 4 du tour 3)', () => {
    // Les cils natifs de la fille, tracés hors du coin de l'œil, dépassaient de la monture grise des
    // lunettes du bébé : des points noirs collés à ses coins, comme des charnières.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const problems: string[] = [];
    for (const eyes of atlas.choices.eyes) {
      const config = { ...bases.toddler, sex: 'female', eyes, accessories: ['lunettes'] };
      const probe = probePortrait(atlas, config, palettesOf(config), { freckles: false });
      const glasses = probe.layers.find(({ group }) => group === 'native_lunettes');
      if (glasses === undefined) throw new Error('lunettes natives du bébé absentes');
      const lenses = new Set(lensInteriors((i) => (glasses.image[i] ?? 0) >>> 24 !== 0).flat());
      const lashes = probe.names.indexOf('eyelashes') + 1;
      const out: number[] = [];
      probe.groups.forEach((group, i) => {
        if (lashes > 0 && group === lashes && !lenses.has(i)) out.push(i);
      });
      if (out.length > 0) {
        const at = out.map((i) => `(${String(i % SIZE)},${String(i >> 6)})`).join(' ');
        problems.push(`${eyes} : cils hors des verres en ${at}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('pose les sourcils natifs de niveau, à écart égal des yeux, en un amas de chaque côté (défauts 2 et 3 du tour 2)', () => {
    // Les sourcils réduits du bébé et du vieux penchaient d'une rangée au-dessus des yeux natifs, et
    // la réduction en laissait des points épars, dissemblables d'un œil à l'autre. Chaque style à
    // poil, chaque forme d'yeux, tête nue.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const bodies = [bases.toddler, { ...bases.toddler, sex: 'female' }, bases.elder];
    const problems: string[] = [];
    let count = 0;
    for (const base of bodies) {
      for (const eyebrows of atlas.choices.eyebrows.filter((style) => style !== 'aucun')) {
        for (const eyes of atlas.choices.eyes) {
          const config = { ...base, eyebrows, eyes, hairstyle: 'chauve', accessories: [] };
          const found = browProblems(atlas, config, palettesOf(config));
          count++;
          if (found.length > 0) {
            problems.push(`${config.age} ${config.sex} ${eyebrows} ${eyes} : ${found.join(', ')}`);
          }
        }
      }
    }
    expect(count).toBe(75);
    expect(problems).toEqual([]);
  }, 120_000);

  it('trace les bouches du bébé d’un trait lisible, chacune la sienne (défaut 1 du tour 4)', () => {
    // La réduction du bébé (0,67) ramenait à un point chacun des tirets de deux pixels des bouches
    // « neutre », « sourire » et « sérieuse » de l'auteur : deux points sous le nez, et les trois
    // options confondues. Chaque bouche a au moins quatre pixels du trait, aucun isolé (huit
    // voisins), et deux pixels du trait au moins la séparent de chacune des deux autres ; le trait
    // tranche de 50 au moins sur la peau la plus claire et, sur la plus foncée, autant que celui
    // des « levres », qui garde ses sept pixels.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const shapes = ['neutre', 'sourire', 'serieuse'];
    const near = [-SIZE - 1, -SIZE, -SIZE + 1, -1, 1, SIZE - 1, SIZE, SIZE + 1];
    const problems: string[] = [];
    for (const sex of ['female', 'male']) {
      for (const skin of ['tres_claire', 'tres_brune']) {
        const strokeOf = (mouth: string) => {
          const config = { ...bases.toddler, sex, skin, mouth, accessories: [] };
          return mouthStroke(atlas, config, palettesOf(config));
        };
        const lips = strokeOf('levres');
        expect(lips.pixels.length).toBe(7);
        const floor = skin === 'tres_claire' ? 50 : lips.contrast;
        const strokes = shapes.map((mouth) => strokeOf(mouth));
        strokes.forEach(({ pixels, contrast }, k) => {
          const ink = new Set(pixels);
          // Un pixel du trait au bord de la toile n'aurait pas tous ses voisins : la bouche en
          // est loin.
          const alone = pixels.filter((i) => !near.some((d) => ink.has(i + d)));
          if (pixels.length < 4 || alone.length > 0 || contrast < floor) {
            problems.push(
              `${sex} ${skin} ${shapes[k] ?? ''} : ${String(pixels.length)} pixels du trait, ` +
                `${String(alone.length)} isolés, contraste ${contrast.toFixed(1)} ` +
                `(${floor.toFixed(1)} au moins)`,
            );
          }
        });
        for (const [a, b] of [
          [0, 1],
          [0, 2],
          [1, 2],
        ] as const) {
          const first = new Set(strokes[a]?.pixels);
          const second = new Set(strokes[b]?.pixels);
          const apart =
            [...first].filter((i) => !second.has(i)).length +
            [...second].filter((i) => !first.has(i)).length;
          if (apart < 2) {
            problems.push(
              `${sex} ${skin} : ${shapes[a] ?? ''} et ${shapes[b] ?? ''} à ${String(apart)} pixel`,
            );
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('montre le blanc de chaque œil natif, cils et lunettes compris (défaut 1 du tour 5)', () => {
    // L'œil « etroits » natif du bébé ne gardait sous sa paupière que l'iris et la pupille : un
    // trait noir sur deux pixels sombres, des yeux qui se lisaient fermés. Chaque œil natif de
    // chaque gabarit cadré, de chaque forme, garçon et fille, avec ou sans lunettes, montre au
    // moins un pixel de sclère ou de reflet de chaque côté, dans le calque comme au portrait.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const problems: string[] = [];
    let count = 0;
    for (const [name, rig] of Object.entries(atlas.rigs)) {
      const frame = rig.frame;
      if (frame?.eyes === undefined) continue;
      const base = name === 'toddler' ? bases.toddler : bases.elder;
      for (const [shape, layer] of Object.entries(frame.eyes)) {
        const inLayer = [0, 0];
        atlas.layer(layer).forEach((role, i) => {
          if (role === 41 || role === 42) inLayer[i % SIZE < SIZE / 2 ? 0 : 1]++;
        });
        if (inLayer.includes(0)) problems.push(`${name} ${shape} : calque ${inLayer.join('/')}`);
        for (const sex of ['female', 'male']) {
          for (const accessories of [[], ['lunettes']]) {
            const config = { ...base, sex, eyes: shape, accessories };
            if (chooseRig(atlas, config) !== name) continue;
            count++;
            const probe = probePortrait(atlas, config, palettesOf(config), { freckles: false });
            const whites = eyeWhites(atlas, probe);
            if (whites.includes(0)) {
              problems.push(
                `${name} ${sex} ${shape} ${accessories.join('')} : ${whites.join('/')}`,
              );
            }
          }
        }
      }
    }
    expect(count).toBe(30);
    expect(problems).toEqual([]);
  });

  it('détache de la peau la plus claire la monture des lunettes natives (défaut 2 du tour 5)', () => {
    // Le haut des verres des lunettes natives du bébé et du vieux, retracé au premier tour, avait
    // la teinte du reflet (#d6dedb) : un rapport de 1,02 sur la peau la plus claire, une monture
    // ouverte en haut ou un trait blanc en double sourcil. Chaque pixel du bord des lunettes posé
    // sur la peau tranche d'un rapport de 1,5 au moins sur celle-ci, pour chaque forme d'œil.
    const atlas = loadAtlas();
    const { bases, palettes } = loadReference();
    const lightness = (name: string) => {
      const hex = palettes.skin[name][0];
      const channel = (k: number) => parseInt(hex.slice(k, k + 2), 16);
      return contrastRatio([channel(1), channel(3), channel(5)], [0, 0, 0]);
    };
    const skin = Object.keys(palettes.skin).sort((a, b) => lightness(b) - lightness(a))[0];
    expect(skin).toBe('tres_claire');
    const problems: string[] = [];
    for (const [rig, sexes] of [
      ['toddler', ['female', 'male']],
      ['elder', ['male']],
    ] as const) {
      for (const sex of sexes) {
        for (const eyes of atlas.choices.eyes) {
          const config = { ...bases[rig], sex, skin, eyes, accessories: ['lunettes'] };
          expect(chooseRig(atlas, config)).toBe(rig);
          const { pixels, contrast } = glassesFrame(atlas, config, palettesOf(config));
          if (pixels.length < 20 || contrast < 1.5) {
            problems.push(
              `${rig} ${sex} ${eyes} : ${String(pixels.length)} pixels, ${contrast.toFixed(2)}`,
            );
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('referme chaque bout de boucle sur des cheveux, au bord de la coiffure (défaut 3 du tour 5)', () => {
    // La fermeture des boucles du premier tour (registre : « boucle : extrémités des boucles
    // refermées ») accolait à gauche deux contours sans cheveux entre eux : des barres noires de
    // 2 × 5 pixels chez le jeune et l'homme, de 2 × 4 chez le vieux, un bâtonnet chez le bébé. Ni
    // le calque retouché, ni la boucle d'aucun gabarit, garçon ou fille, sous aucun habit, ne
    // montre au bord de la coiffure d'amas d'encre sans cheveux.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const entry = entryOf(atlas.hair, 'boucle');
    const front = entry !== undefined && entry.fit !== 'none' ? entry.front : undefined;
    expect(front).toBeDefined();
    const layer = atlas.layer(front ?? 0);
    const problems = inkClumps(layer, (i) => (layer[i] ?? 0) !== 0).map(
      (clump) => `calque : ${String(clump.length)} pixels en ${pixelAt(clump[0] ?? 0)}`,
    );
    const rigs = new Set<string>();
    for (const [rig, base] of Object.entries(bases)) {
      for (const sex of ['female', 'male']) {
        for (const clothing of atlas.choices.clothing) {
          const config = { ...base, sex, clothing, hairstyle: 'boucle', accessories: [] };
          if (chooseRig(atlas, config) !== rig) continue;
          rigs.add(rig);
          const probe = probePortrait(atlas, config, palettesOf(config), { freckles: false });
          for (const clump of hairInkClumps(probe)) {
            const at = pixelAt(clump[0] ?? 0);
            problems.push(`${rig} ${sex} ${clothing} : ${String(clump.length)} pixels en ${at}`);
          }
        }
      }
    }
    expect([...rigs].sort()).toEqual(['adult', 'elder', 'toddler', 'woman', 'youth']);
    expect(problems).toEqual([]);
  });

  it('garde au cadrage le contour du sommet et des flancs des cheveux (défaut 2 du tour 4)', () => {
    // La carte de la tête du vieux sautait la rangée du contour de la calotte du carré (douze pixels
    // clairs de suite en y = 8) et la colonne du contour du flanc gauche de sa tresse (neuf pixels).
    // Pour chaque peau et chaque cran de gris, la calotte du carré et les flancs gauches du carré et
    // de la tresse du vieux (et de l'aînée, que le jeu compose sur le même gabarit) n'ont pas plus
    // de trois pixels de suite sans contour ; et le contour d'abord ne fait pire nulle part, pour
    // chaque gabarit cadré et chaque coiffure.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const { appearance } = loadGameData();
    const elder = { ...bases.elder, beard: 'aucune', clothing: 'tunique', accessories: [] };
    const problems: string[] = [];
    let count = 0;
    for (const { id: skin } of appearance.skinPalettes) {
      for (let grey = 0; grey < GREY_LEVELS; grey++) {
        const tones = { skin, hair: 'brown', grey, fabric: 'navy', eyes: 'brown' };
        const palettes = portraitPalettes(appearance, tones);
        if (palettes === undefined) throw new Error(`palettes inconnues : ${skin}`);
        for (const hairstyle of ['carre', 'tresse']) {
          const config = { ...elder, hairstyle };
          const rims = hairRims(probePortrait(atlas, config, palettes, { freckles: false }));
          const top = hairstyle === 'carre' ? rims.top : 0;
          count++;
          if (top > 3 || rims.left > 3) {
            problems.push(
              `vieux ${hairstyle} ${skin} cran ${String(grey)} : sommet ${String(top)}, ` +
                `flanc gauche ${String(rims.left)}`,
            );
          }
        }
      }
    }
    expect(count).toBe(48);
    const without = { ...atlas, contourFirst: undefined };
    const bodies = [bases.toddler, { ...bases.toddler, sex: 'female' }, elder];
    for (const body of bodies) {
      for (const hairstyle of atlas.choices.hairstyle) {
        const config = { ...body, hairstyle };
        const palettes = palettesOf(config);
        const after = hairRims(probePortrait(atlas, config, palettes, { freckles: false }));
        const before = hairRims(probePortrait(without, config, palettes, { freckles: false }));
        for (const side of ['top', 'left', 'right'] as const) {
          if (after[side] > before[side]) {
            problems.push(
              `${body.age} ${body.sex} ${hairstyle} : ${side} ${String(before[side])} -> ` +
                String(after[side]),
            );
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('ne laisse aucun cheveu au bord de la toile, aucun fragment, aucune mèche orpheline (c, e, i)', () => {
    // Défauts 6, 11, 12, 13, 15 et 20 du premier tour : chaque gabarit et sexe, chaque coiffure,
    // chaque habit, sans accessoire ; sur un autre habit que le sien, la coiffure du gabarit ne
    // laisse aucune mèche détachée sous la bouche, pas même la mèche en S de 18 pixels de la femme
    // « boucle » (défaut 7 du second tour).
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const bodies = [
      bases.toddler,
      { ...bases.toddler, sex: 'female' },
      bases.youth,
      { ...bases.youth, sex: 'female' },
      bases.woman,
      bases.adult,
      bases.elder,
    ];
    const problems: string[] = [];
    let count = 0;
    for (const base of bodies) {
      const rig = entryOf(atlas.rigs, chooseRig(atlas, base));
      if (rig === undefined) throw new Error('gabarit');
      for (const hairstyle of atlas.choices.hairstyle) {
        for (const clothing of atlas.choices.clothing) {
          const config = { ...base, hairstyle, clothing, accessories: [] };
          const palettes = palettesOf(config);
          const failures = measure(atlas, config, palettes, allowedColors(atlas, palettes));
          const found = (['bords', 'fragments', 'îlots'] as const)
            .filter((name) => failures[name] !== undefined)
            .map((name) => `${name} : ${failures[name] ?? ''}`);
          if (hairstyle === rig.defaults.hairstyle && clothing !== rig.defaults.clothing) {
            const probe = probePortrait(atlas, config, palettes, { freckles: false });
            const codes = ['hair_front', 'hair_back'].map(
              (group) => probe.names.indexOf(group) + 1,
            );
            const hair = new Set<number>();
            probe.groups.forEach((group, i) => {
              if (group !== 0 && codes.includes(group)) hair.add(i);
            });
            const parts = components(hair, true).sort((a, b) => b.length - a.length);
            const mouth = rig.frame === null ? rig.mouth[1] : 64;
            const strays = parts
              .slice(1)
              .filter((part) => part.every((i) => Math.floor(i / SIZE) > mouth));
            if (strays.length > 0) found.push(`${String(strays.length)} mèches orphelines`);
          }
          count++;
          if (found.length > 0) {
            problems.push(
              `${config.age} ${config.sex} ${hairstyle} ${clothing} : ${found.join(', ')}`,
            );
          }
        }
      }
    }
    expect(count).toBe(378);
    expect(problems).toEqual([]);
  }, 120_000);

  it('ne fait perdre à aucune coiffure un pan de cheveux derrière l’oreille (défaut 6 du tour 2)', () => {
    // Les oreilles « décollées » et « pointues » séparaient de la masse la mèche latérale des
    // cheveux longs, que le nettoyage des fragments sous les yeux effaçait tout entière : 194 pixels
    // du côté gauche du vieux. Chaque gabarit et sexe, chaque coiffure, la tunique et la capuche :
    // chaque côté garde, avec chaque oreille, au moins 90 % des cheveux qu'il a avec les oreilles
    // de base.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const bodies = [
      bases.toddler,
      { ...bases.toddler, sex: 'female' },
      bases.youth,
      { ...bases.youth, sex: 'female' },
      bases.woman,
      bases.adult,
      bases.elder,
    ];
    const sides = (config: (typeof bases)[string]) => {
      const probe = probePortrait(atlas, config, palettesOf(config), { freckles: false });
      const codes = ['hair_front', 'hair_back'].map((group) => probe.names.indexOf(group) + 1);
      const count = [0, 0];
      probe.groups.forEach((group, i) => {
        if (group !== 0 && codes.includes(group)) count[i % SIZE < SIZE / 2 ? 0 : 1]++;
      });
      return count;
    };
    const problems: string[] = [];
    let count = 0;
    for (const base of bodies) {
      for (const hairstyle of atlas.choices.hairstyle) {
        for (const clothing of ['tunique', 'capuche']) {
          const config = { ...base, hairstyle, clothing, accessories: [] };
          const reference = sides({ ...config, ears: 'normales' });
          for (const ears of atlas.choices.ears) {
            const kept = sides({ ...config, ears });
            count++;
            [0, 1].forEach((side) => {
              if ((kept[side] ?? 0) < 0.9 * (reference[side] ?? 0)) {
                problems.push(
                  `${config.age} ${config.sex} ${hairstyle} ${clothing} ${ears} : côté ${String(side)}, ${String(kept[side])} pixels contre ${String(reference[side])}`,
                );
              }
            });
          }
        }
      }
    }
    expect(count).toBe(630);
    expect(problems).toEqual([]);
  }, 120_000);

  it('ne compte pas comme fragment le pan gardé, et voit encore les amas à ôter (e, défaut 6 du tour 2)', () => {
    // Le pan de cheveux longs que l'oreille « décollées », « pointues » ou « grandes » sépare de la
    // masse reste (défaut 6 du second tour) : l'invariant (e) ne le compte plus parmi les amas
    // détachés sous les yeux (il comptait celui de #107, aînée de la partie de référence, 189 pixels).
    // Les petits amas, eux, comptent encore : sans la règle des fragments sous les yeux, ceux du
    // bébé « herisse » sur les joues échouent.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const problems: string[] = [];
    for (const base of [bases.elder, bases.adult, bases.toddler]) {
      for (const hairstyle of ['long', 'tresse']) {
        for (const ears of ['decollees', 'pointues', 'grandes']) {
          for (const clothing of ['tunique', 'capuche']) {
            // Sans barbe : celle du vieux relie le pan à la masse.
            const config = { ...base, hairstyle, ears, clothing, beard: 'aucune', accessories: [] };
            const palettes = palettesOf(config);
            const { fragments } = measure(atlas, config, palettes, allowedColors(atlas, palettes));
            if (fragments !== undefined) {
              problems.push(`${config.age} ${hairstyle} ${ears} ${clothing} : ${fragments}`);
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);
    const clean = atlas.hairCleanup;
    if (clean === undefined) throw new Error('règle des fragments absente');
    const loose = { ...atlas, hairCleanup: { ...clean, belowEyes: { maxSize: 0 } } };
    const herisse = { ...bases.toddler, hairstyle: 'herisse', accessories: [] };
    const palettes = palettesOf(herisse);
    expect(
      measure(atlas, herisse, palettes, allowedColors(atlas, palettes)).fragments,
    ).toBeUndefined();
    expect(
      measure(loose, herisse, palettes, allowedColors(loose, palettes)).fragments,
    ).toBeDefined();
  }, 120_000);

  it('ne laisse aucun pixel du cou isolé, quelle que soit l’oreille (défaut 5 du tour 2)', () => {
    // Le calque du cou du jeune portait le bas du lobe de l'oreille de base, en (15, 34) : avec les
    // oreilles « petites », un point de peau restait sur le fond ou dans les cheveux. Chaque gabarit
    // et sexe, chaque oreille, chaque coiffure, la tunique et la robe : aucun îlot (i), et aucun
    // pixel visible du cou sans voisin (quatre) du corps (tête, cou, oreilles, habit, sous-peint).
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const bodies = [
      bases.toddler,
      { ...bases.toddler, sex: 'female' },
      bases.youth,
      { ...bases.youth, sex: 'female' },
      bases.woman,
      bases.adult,
      bases.elder,
    ];
    const body = ['head', 'neck', 'ears', 'body', 'collar', 'clasp', 'underpainting'];
    const problems: string[] = [];
    let count = 0;
    for (const base of bodies) {
      for (const ears of atlas.choices.ears) {
        for (const hairstyle of atlas.choices.hairstyle) {
          for (const clothing of ['tunique', 'robe']) {
            const config = { ...base, ears, hairstyle, clothing, accessories: [] };
            const probe = probePortrait(atlas, config, palettesOf(config), { freckles: false });
            const neck = probe.names.indexOf('neck') + 1;
            const groupAt = (j: number) => probe.names[(probe.groups[j] ?? 0) - 1] ?? '';
            const orphans: number[] = [];
            probe.groups.forEach((group, i) => {
              if (neck === 0 || group !== neck) return;
              const x = i % SIZE;
              const near = [x > 0 ? i - 1 : -1, x < SIZE - 1 ? i + 1 : -1, i - SIZE, i + SIZE];
              const held = near.some(
                (j) =>
                  j >= 0 &&
                  j < SIZE * SIZE &&
                  (probe.groups[j] ?? 0) !== 0 &&
                  body.includes(groupAt(j)),
              );
              if (!held) orphans.push(i);
            });
            const islands = islandsOf(probe);
            count++;
            if (orphans.length > 0 || islands.length > 0) {
              const at = [...orphans, ...islands.map((part) => part[0] ?? 0)]
                .map((i) => `(${String(i % SIZE)},${String(i >> 6)})`)
                .join(' ');
              problems.push(`${config.age} ${config.sex} ${ears} ${hairstyle} ${clothing} : ${at}`);
            }
          }
        }
      }
    }
    expect(count).toBe(630);
    expect(problems).toEqual([]);
  }, 120_000);

  it('ne laisse pendre du cou du bébé aucune dent sur l’habit (défaut 5 du tour 5)', () => {
    // Sous le menton du bébé, le cou de l'auteur finit en créneaux, un raccord prévu pour la
    // tunique et son sous-peint de peau : au cadrage, cinq pixels de peau, en (30, 48), (32, 48),
    // (32, 49), (35, 48) et (36, 48), pendaient sur l'intérieur noir de la capuche. Le bébé, fille
    // et garçon, chaque mâchoire, chaque habit que le jeu lui donne (data/portraits.json) : aucun
    // pixel visible du cou n'a l'habit à gauche, à droite et dessous. Les autres gabarits gardent le
    // trait de l'encolure de l'auteur, qui pend parfois d'un pixel sur l'habit, comme chez Python.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const outfits = Object.values(loadPortraits(root).outfits);
    const worn = new Set(outfits.flatMap(({ clothing }) => Object.values(clothing ?? {})));
    expect([...worn].sort()).toEqual(['capuche', 'chemise', 'robe', 'tunique']);
    const problems: string[] = [];
    for (const sex of ['female', 'male']) {
      for (const jaw of atlas.choices.jaw) {
        for (const clothing of worn) {
          const config = { ...bases.toddler, sex, jaw, clothing, accessories: [] };
          expect(chooseRig(atlas, config)).toBe('toddler');
          const teeth = neckTeeth(probePortrait(atlas, config, palettesOf(config)));
          if (teeth.length > 0) {
            problems.push(
              `${sex} ${jaw} ${clothing} : ${teeth.slice(0, 5).map(pixelAt).join(' ')}`,
            );
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it('pose boucles, lunettes, diadème et moustache sur le visage (défauts 5, 7, 8, 16, 19, 21)', () => {
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const probeOf = (config: (typeof bases)[string]) =>
      probePortrait(atlas, config, palettesOf(config), { freckles: false });
    const groupAt = (probe: ReturnType<typeof probeOf>, i: number) =>
      probe.names[(probe.groups[i] ?? 0) - 1] ?? '';
    const problems: string[] = [];
    for (const [name, base] of Object.entries(bases)) {
      for (const hairstyle of atlas.choices.hairstyle) {
        // Les boucles pendent aux oreilles, quelles qu'elles soient, sur l'habit du gabarit comme
        // sur la tunique (défaut 11 du second tour : la boucle gauche de l'homme aux oreilles
        // « petites ») : aucun îlot.
        for (const ears of atlas.choices.ears) {
          for (const clothing of new Set([base.clothing, 'tunique'])) {
            const hung = {
              ...base,
              hairstyle,
              ears,
              clothing,
              beard: 'aucune',
              accessories: ['boucles'],
            };
            if (islandsOf(probeOf(hung)).length > 0) {
              problems.push(`${name} ${hairstyle} ${ears} ${clothing} : boucle dans le vide`);
            }
          }
        }
        // Et chez le vieux, à peine un contact avec la joue.
        const config = { ...base, hairstyle, beard: 'aucune', accessories: ['boucles'] };
        const probe = probeOf(config);
        if (name === 'elder') {
          // Les boucles tracées sont des bijoux, dans leur propre calque (tour 4).
          const ring = probe.names.indexOf(atlas.groups.jewels ?? 'head_accessories') + 1;
          let contacts = 0;
          probe.groups.forEach((group, i) => {
            if (group !== ring) return;
            for (const j of [i - 1, i + 1, i - SIZE, i + SIZE]) {
              if (groupAt(probe, j) === 'head') contacts++;
            }
          });
          if (contacts > 2)
            problems.push(`${name} ${hairstyle} : boucles sur la joue (${String(contacts)})`);
        }
        // Le diadème ne dépasse pas du crâne ni des cheveux.
        const crowned = probeOf({ ...base, hairstyle, accessories: ['diademe'] });
        const bare = probeOf({ ...base, hairstyle, accessories: [] });
        crowned.groups.forEach((group, i) => {
          if (group !== crowned.names.indexOf(atlas.groups.jewels ?? 'head_accessories') + 1) {
            return;
          }
          if ((bare.groups[i] ?? 0) === 0) problems.push(`${name} ${hairstyle} : diadème en l'air`);
        });
      }
      // Les lunettes natives du bébé et du vieux laissent voir au moins 60 % de chaque sourcil.
      if (name !== 'elder' && name !== 'toddler') continue;
      const bare = probeOf({ ...base, accessories: [] });
      const glasses = probeOf({ ...base, accessories: ['lunettes'] });
      for (const side of [0, 1]) {
        const brow = (probe: ReturnType<typeof probeOf>) =>
          [...probe.groups].filter(
            (group, i) =>
              probe.names[group - 1] === 'eyebrows' &&
              (probe.roles[i] ?? 0) >= 130 &&
              (i % SIZE < SIZE / 2 ? 0 : 1) === side,
          ).length;
        if (brow(glasses) < 0.6 * brow(bare))
          problems.push(`${name} : sourcil ${String(side)} sous les lunettes`);
      }
    }
    // La moustache et les favoris de l'homme restent dans la silhouette du visage et de la barbe.
    for (const jaw of atlas.choices.jaw) {
      for (const beard of atlas.choices.beard) {
        const probe = probeOf({ ...bases.adult, jaw, beard, hairstyle: 'chauve' });
        // La silhouette des calques de la tête, des oreilles et de la barbe, cachés ou non.
        const face = new Set<number>();
        for (const layer of probe.layers) {
          if (!['head', 'ears', 'beard'].includes(layer.group)) continue;
          layer.image.forEach((pixel, i) => {
            if (pixel >>> 24 !== 0) face.add(i);
          });
        }
        probe.groups.forEach((_, i) => {
          if (!['moustache', 'sideburns'].includes(groupAt(probe, i))) return;
          const x = i % SIZE;
          const near = [-1, 0, 1].some((dy) =>
            [-1, 0, 1].some((dx) => x + dx >= 0 && x + dx < SIZE && face.has(i + dy * SIZE + dx)),
          );
          if (!near) problems.push(`homme ${jaw} ${beard} : barbe hors du visage en ${String(i)}`);
        });
      }
    }
    // Les lunettes du bébé ne sont pas tracées au contour : les pupilles restent le plus sombre.
    const toddler = entryOf(atlas.rigs, 'toddler')?.frame?.native.lunettes;
    if (toddler === undefined) throw new Error('lunettes du bébé');
    expect([...atlas.layer(toddler)].filter((role) => role === 1)).toEqual([]);
    expect(problems).toEqual([]);
  }, 120_000);

  it('rogne la barbe de l’homme sans trou neuf ni peau sur le fond (défauts 9 et 12 du tour 2)', () => {
    // Défaut 12 : le rognage de la moustache et des favoris ouvrait des jours neufs entre les mèches
    // et la joue ; aucun pixel de trou enclos ne doit naître de lui. Défaut 9 : la barbe longue,
    // dessinée pour le vieux et ajustée à l'homme, posait sur le fond des pixels de peau sans rien
    // dessous ; il n'en reste aucun, et le vieux, dont la barbe n'est pas ajustée, ne change pas.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const unclipped = { ...atlas, beardClip: undefined };
    const unskinned = { ...atlas, beardSkinClip: undefined };
    const probeOf = (from: typeof atlas, config: (typeof bases)[string]) =>
      probePortrait(from, config, palettesOf(config), { freckles: false });
    const problems: string[] = [];
    let count = 0;
    for (const hairstyle of atlas.choices.hairstyle) {
      for (const beard of atlas.choices.beard) {
        for (const ears of atlas.choices.ears) {
          for (const jaw of ['ovale', 'rond']) {
            const config = { ...bases.adult, hairstyle, beard, ears, jaw, accessories: [] };
            const without = new Set(holesOf(probeOf(unclipped, config)).flatMap((h) => h.pixels));
            const fresh = holesOf(probeOf(atlas, config))
              .flatMap((h) => h.pixels)
              .filter((i) => !without.has(i));
            count++;
            if (fresh.length > 0) {
              const at = fresh.map((i) => `(${String(i % SIZE)},${String(i >> 6)})`).join(' ');
              problems.push(`homme ${hairstyle} ${beard} ${ears} ${jaw} : trous neufs ${at}`);
            }
          }
        }
      }
    }
    expect(count).toBe(450);
    for (const beard of atlas.choices.beard) {
      for (const jaw of atlas.choices.jaw) {
        for (const hairstyle of ['court', 'chauve']) {
          const config = { ...bases.adult, beard, jaw, hairstyle, accessories: [] };
          const probe = probeOf(atlas, config);
          const outside = new Set<number>();
          const transparent = new Set<number>();
          probe.groups.forEach((group, i) => {
            if (group === 0) transparent.add(i);
          });
          for (const part of components(transparent, false)) {
            const border = part.some((i) => {
              const x = i % SIZE;
              const y = i >> 6;
              return x === 0 || y === 0 || x === SIZE - 1 || y === SIZE - 1;
            });
            if (border) for (const i of part) outside.add(i);
          }
          const code = probe.names.indexOf('beard') + 1;
          const index = probe.layers.findIndex((layer) => layer.group === 'beard');
          probe.groups.forEach((group, i) => {
            if (code === 0 || group !== code) return;
            const role = probe.roles[i] ?? 0;
            if (!atlas.roles.skin.some(([low, high]) => role >= low && role <= high)) return;
            const below = probe.layers.slice(0, index).some((layer) => layer.image[i] >>> 24 !== 0);
            const x = i % SIZE;
            const near = [x > 0 ? i - 1 : -1, x < SIZE - 1 ? i + 1 : -1, i - SIZE, i + SIZE];
            if (!below && near.some((j) => outside.has(j))) {
              problems.push(
                `homme ${beard} ${jaw} ${hairstyle} : peau de barbe sur le fond en (${String(x)},${String(i >> 6)})`,
              );
            }
          });
          // Le vieux ne change pas : sa barbe n'est pas ajustée.
          const elder = { ...bases.elder, beard, jaw, hairstyle, accessories: [] };
          const a = composePortrait(atlas, elder, palettesOf(elder), { freckles: false });
          const b = composePortrait(unskinned, elder, palettesOf(elder), { freckles: false });
          if (a.some((value, i) => value !== b[i]))
            problems.push(`vieux ${beard} ${jaw} ${hairstyle} changé`);
        }
      }
    }
    expect(problems).toEqual([]);
  }, 120_000);

  it('ôte les morceaux de mèche que coupent les lunettes, le cache-œil et le chapeau (défaut 3 du tour 4)', () => {
    // Les boucles et le diadème, tracés dans le calque des lunettes, du cache-œil et du chapeau,
    // faisaient ignorer tout ce calque au nettoyage des cheveux : les morceaux de mèche que ces
    // trois-là coupaient restaient (deux pixels noirs sous le pont des lunettes du vieux « boucle »,
    // sept pixels de contour sur l'oreille sous le cache-œil de l'homme). Les bijoux ont leur
    // calque : sur les corps de la planche des accessoires, chacun avec chaque accessoire, et sur le
    // vieux à lunettes de chaque coiffure, (e) ne voit aucun fragment, les bijoux seuls ignorés.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const { appearance } = loadGameData();
    const bodies = [
      { ...bases.toddler, sex: 'female', hairstyle: 'court' },
      { ...bases.toddler, sex: 'male', hairstyle: 'court' },
      { ...bases.youth, sex: 'female', hairstyle: 'long' },
      { ...bases.youth, sex: 'male', hairstyle: 'court' },
      { ...bases.woman, hairstyle: 'long' },
      { ...bases.adult, hairstyle: 'court' },
      { ...bases.elder, hairstyle: 'court' },
      { ...bases.elder, hairstyle: 'carre' },
    ];
    const worn = { ears: 'normales', clothing: 'tunique', beard: 'aucune' };
    const configs = [
      ...bodies.flatMap((body) =>
        atlas.accessories.map((item) => ({ ...body, ...worn, accessories: [item] })),
      ),
      ...atlas.choices.hairstyle.map((hairstyle) => ({
        ...bases.elder,
        hairstyle,
        beard: 'aucune',
        accessories: ['lunettes'],
      })),
    ];
    expect(configs.length).toBe(8 * 7 + 9);
    const problems: string[] = [];
    for (const config of configs) {
      const grey = config.wrinkles === 'marquees' ? 2 : 0;
      const tones = { skin: 'light', hair: 'brown', grey, fabric: 'navy', eyes: 'brown' };
      const palettes = portraitPalettes(appearance, tones);
      if (palettes === undefined) throw new Error('palettes du jeu');
      const failures = measure(atlas, config, palettes, allowedColors(atlas, palettes));
      if (failures.fragments !== undefined) {
        problems.push(
          `${config.age} ${config.sex} ${config.hairstyle} ${config.accessories.join('+')} : ` +
            failures.fragments,
        );
      }
    }
    expect(problems).toEqual([]);
  }, 120_000);

  it('n’ouvre le fond par aucun accessoire, le chapeau excepté (défaut 1 du tour 3)', () => {
    // La boucle d'oreille posée sur une mèche la coupait : le morceau détaché s'effaçait et le fond
    // s'ouvrait à côté de la joue, jusqu'à 21 pixels chez le vieux et l'aînée « tresse » en tunique ;
    // et le trou qu'elle bordait restait ouvert (femme « tresse », homme « tresse » aux oreilles
    // grandes, vieux « boucle »). Chaque gabarit, chaque coiffure, deux oreilles, l'habit du gabarit,
    // la tunique et la capuche, et chaque accessoire sauf le chapeau, qui coupe les cheveux à
    // dessein : aucun pixel opaque sans l'accessoire n'est transparent avec lui.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const items = atlas.accessories.filter((item) => item !== atlas.hat.accessory);
    const problems: string[] = [];
    let count = 0;
    for (const [name, base] of Object.entries(bases)) {
      for (const hairstyle of atlas.choices.hairstyle) {
        for (const ears of ['normales', 'grandes']) {
          for (const clothing of new Set([base.clothing, 'tunique', 'capuche'])) {
            const bare = { ...base, hairstyle, ears, clothing, accessories: [] };
            const palettes = palettesOf(bare);
            const image = composePortrait(atlas, bare, palettes, { freckles: false });
            for (const item of items) {
              const config = { ...bare, accessories: [item] };
              const opened = openedBy(
                image,
                composePortrait(atlas, config, palettes, { freckles: false }),
              );
              count++;
              if (opened.length > 0) {
                const i = opened[0] ?? 0;
                problems.push(
                  `${name} ${hairstyle} ${ears} ${clothing} ${item} : ${String(opened.length)} pixels, (${String(i % SIZE)},${String(i >> 6)})`,
                );
              }
            }
          }
        }
      }
    }
    expect(count).toBe(1188);
    expect(problems).toEqual([]);
  }, 120_000);

  it('ne laisse aucun pixel de l’oreille ni du cou cerné de cheveux (défaut 5 du tour 3)', () => {
    // La mèche « boucle » du bébé laissait passer un pixel de l'oreille, seul entre ses boucles, en
    // (18, 36) ; de même le bébé et la femme aux cheveux longs ou bouclés, l'homme « long », le vieux
    // « carre » et « tresse ». Chaque gabarit, chaque coiffure, chaque oreille, deux habits. Le cuir
    // chevelu que le duvet du bébé « court » laisse voir, lui, reste : la tête n'en est pas.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const enclosed = (config: (typeof bases)[string], groups: readonly string[]) => {
      const probe = probePortrait(atlas, config, palettesOf(config), { freckles: false });
      const name = (i: number) => probe.names[(probe.groups[i] ?? 0) - 1] ?? '';
      const found: number[] = [];
      for (let y = 1; y < SIZE - 1; y++) {
        for (let x = 1; x < SIZE - 1; x++) {
          if (!groups.includes(name(y * SIZE + x))) continue;
          const ring = [-1, 0, 1].flatMap((dy) => [-1, 0, 1].map((dx) => (y + dy) * SIZE + x + dx));
          const around = ring.filter((i) => i !== y * SIZE + x).map(name);
          if (around.every((group) => group === 'hair_front' || group === 'hair_back')) {
            found.push(y * SIZE + x);
          }
        }
      }
      return found;
    };
    const problems: string[] = [];
    let count = 0;
    for (const [name, base] of Object.entries(bases)) {
      for (const hairstyle of atlas.choices.hairstyle) {
        for (const ears of atlas.choices.ears) {
          for (const clothing of new Set([base.clothing, 'tunique'])) {
            const found = enclosed({ ...base, hairstyle, ears, clothing, accessories: [] }, [
              'ears',
              'neck',
            ]);
            count++;
            if (found.length > 0) {
              const i = found[0] ?? 0;
              problems.push(
                `${name} ${hairstyle} ${ears} ${clothing} : (${String(i % SIZE)},${String(i >> 6)})`,
              );
            }
          }
        }
      }
    }
    expect(count).toBe(405);
    expect(problems).toEqual([]);
    expect(enclosed({ ...bases.toddler, hairstyle: 'court' }, ['head']).length).toBeGreaterThan(0);
  }, 120_000);

  it('bouche le menton dans la capuche et les jours de l’habit (défauts 2 et 7 du tour 3)', () => {
    // Défaut 2 : la mâchoire « pointu » du jeune en capuche laissait trois pixels de fond aux coins
    // du menton, que bordent la tête et la capuche, sans le cou. Défaut 7 : la capuche ajustée à
    // l'homme et au jeune, et la robe de la femme, gardaient des jours enclos dans le tissu.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const cases = {
      'jeune fille tresse pointu capuche': {
        ...bases.youth,
        sex: 'female',
        hairstyle: 'tresse',
        jaw: 'pointu',
        clothing: 'capuche',
      },
      'jeune court capuche': { ...bases.youth, hairstyle: 'court', clothing: 'capuche' },
      'homme court capuche': { ...bases.adult, hairstyle: 'court', clothing: 'capuche' },
      'homme barbe courte capuche, oreilles grandes': {
        ...bases.adult,
        hairstyle: 'court',
        beard: 'barbe_courte',
        ears: 'grandes',
        clothing: 'capuche',
      },
      'femme tresse robe': { ...bases.woman, hairstyle: 'tresse', clothing: 'robe' },
    };
    const problems: string[] = [];
    for (const [name, config] of Object.entries(cases)) {
      const holes = faceHoles(probePortrait(atlas, config, palettesOf(config)));
      if (holes.length > 0) {
        const at = holes.slice(0, 3).map((i) => `(${String(i % SIZE)},${String(i >> 6)})`);
        problems.push(`${name} : ${at.join(' ')}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('ne montre l’habit dans aucune barbe, ni trou du visage (défaut 4 du tour 5)', () => {
    // Chez l'homme à moustache en capuche, le pixel (40, 38), enclos par la tête, la moustache et le
    // cou ou la barbe, montrait le tissu de la capuche dans la barbe (6 des 13 hommes barbus en
    // capuche d'une partie) ; la tunique, qui ne le couvre pas, y laisse un trou bouché de peau.
    // L'homme et le vieux, chaque barbe, en « court », la coiffure qui le laisse voir, à chaque
    // mâchoire et sous chaque habit ; puis en capuche, sous chaque coiffure (la chevelure arrière du
    // « herisse » le bouche) : ni pixel de l'habit dans la barbe, ni trou du visage.
    const atlas = loadAtlas();
    const { bases } = loadReference();
    const configs: { rig: string; config: PythonConfig }[] = [];
    for (const rig of ['adult', 'elder']) {
      for (const beard of atlas.choices.beard) {
        const base = { ...bases[rig], beard, accessories: [] };
        for (const jaw of atlas.choices.jaw) {
          for (const clothing of atlas.choices.clothing) {
            configs.push({ rig, config: { ...base, jaw, clothing, hairstyle: 'court' } });
          }
        }
        for (const hairstyle of atlas.choices.hairstyle) {
          if (hairstyle === 'court') continue;
          configs.push({ rig, config: { ...base, clothing: 'capuche', hairstyle } });
        }
      }
    }
    const problems: string[] = [];
    let hooded = 0;
    for (const { rig, config } of configs) {
      expect(chooseRig(atlas, config)).toBe(rig);
      const probe = probePortrait(atlas, config, palettesOf(config));
      const pixels = [...clothInFace(probe), ...faceHoles(probe)];
      const { beard, jaw, clothing, hairstyle } = config;
      if (clothing === 'capuche' && beard !== 'aucune') hooded++;
      if (pixels.length > 0) {
        const at = pixels.slice(0, 3).map(pixelAt).join(' ');
        problems.push(`${rig} ${beard} ${jaw} ${clothing} ${hairstyle} : ${at}`);
      }
    }
    expect(hooded).toBe(104);
    expect(problems).toEqual([]);
  });

  it('trouve l’intérieur de chaque verre, et les composantes à quatre ou huit voisins', () => {
    // Deux anneaux fermés, de 5 × 5 pixels, au contour à huit voisins.
    const ring = new Set<number>();
    for (const cx of [20, 40]) {
      for (let d = -2; d <= 2; d++) {
        for (const [x, y] of [
          [cx + d, 30 - 2],
          [cx + d, 30 + 2],
          [cx - 2, 30 + d],
          [cx + 2, 30 + d],
        ] as const) {
          if (Math.abs(d) < 2 || (x !== cx - 2 && x !== cx + 2) || (y !== 28 && y !== 32)) {
            ring.add(y * SIZE + x);
          }
        }
      }
    }
    const lenses = lensInteriors((i) => ring.has(i));
    expect(lenses.map((lens) => lens.length)).toEqual([9, 9]);
    const diagonal = new Set([0, SIZE + 1]);
    expect(components(diagonal, true)).toHaveLength(1);
    expect(components(diagonal, false)).toHaveLength(2);
  });
});
