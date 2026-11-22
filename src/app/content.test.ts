/**
 * Contenu en données (NF-07, ESP-03 ; D-6, A-10, U-12, W-12) : une sous-espèce et un allèle
 * de visage ajoutés à data/species.json et à data/genetics.json se valident, vivent, se
 * dessinent, se montrent dans les fiches et se choisissent dans l'outil d'apparition, sans
 * une ligne de code ; une tenue ajoutée à data/appearance.json habille portrait compris (ADR
 * 0024) ; et les âges de la vie de l'espèce changent d'un même pas la carte et les fiches.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkContent,
  loadGameData,
  type FaceShape,
  type Genetics,
  type Species,
} from '../core/data';
import { loadCatalog, loadSettings } from '../core/data/catalog';
import {
  AppearanceSchema,
  GeneticsSchema,
  geneRoles,
  SpeciesListSchema,
} from '../core/data/people';
import { PortraitsSchema } from '../core/data/portraits';
import { ageClass } from '../core/life';
import type { PersonView } from '../core/protocol';
import { AGE_CLASSES, decodeVisual } from '../core/visual';
import { SPAWN_COUNT } from '../sim/commands';
import { groupMembers } from '../sim/groups';
import { MONTHS_PER_YEAR } from '../sim/people';
import { step } from '../sim/day';
import type { SimContent } from '../sim/step';
import { flatState, withHuman } from '../sim/testing';
import { groupsFrame, personView } from '../sim/views';
import { portraitLook } from '../render/portraitLooks';
import { PortraitStore } from '../render/portraits';
import { Portrait } from '../ui/Portrait';
import { SheetPanel, type SheetContent } from '../ui/Sheet';
import { creatorSetup, sheet, spawnChoice, type UiActions } from '../ui/store';
import { expand, findAll, textOf } from '../ui/testing';

const data = loadGameData();

/** Un visage en cœur, inconnu du code : sa forme est sa seule description. */
const HEART: FaceShape = { width: 13, height: 16, power: 2, jaw: 0.45 };

/**
 * Les fichiers de data/, tels qu'un auteur de contenu les changerait : un allèle de visage
 * « en cœur », que data/portraits.json dessine de la mâchoire « large » de Portrait64, et une
 * sous-espèce des hautes terres, en tête de liste, qui le porte toujours. Ils passent par les
 * mêmes schémas que les données livrées.
 */
function editedContent() {
  const faceLocus = data.genetics.loci.at(geneRoles(data.genetics).loci.face);
  if (faceLocus === undefined) throw new Error('pas de locus du visage');
  const genetics: Genetics = loadSettings('variante de data/genetics.json', GeneticsSchema, {
    ...data.genetics,
    loci: data.genetics.loci.map((locus) =>
      locus === faceLocus
        ? {
            ...locus,
            alleles: [
              ...locus.alleles,
              { id: 'heart', name: 'gene.face.oval', dominance: 3, face: HEART },
            ],
          }
        : locus,
    ),
  });
  const human = data.species.entries.at(0);
  const plains = human?.subspecies.at(1);
  if (human === undefined || plains === undefined) throw new Error('données incomplètes');
  const highland = {
    ...plains,
    id: 'highland',
    adaptation: { cold: 0.6, heat: 0.3, endurance: 0.9 },
    appearance: {
      ...plains.appearance,
      alleles: { ...plains.appearance.alleles, [faceLocus.id]: { heart: 1 } },
    },
    // Des gens très grégaires : un caractère acquis, que rien ne nomme dans le code.
    temperament: { gregariousness: { mean: 0.9, sd: 0.02 } },
  };
  const species = loadCatalog('variante de data/species.json', SpeciesListSchema, [
    { ...human, subspecies: [highland, ...human.subspecies.slice(0, 3)] } satisfies Species,
  ]);
  const face = data.portraits.genes.face;
  const portraits = loadSettings('variante de data/portraits.json', PortraitsSchema, {
    ...data.portraits,
    genes: {
      ...data.portraits.genes,
      face: { ...face, alleles: { ...face.alleles, heart: 'large' } },
    },
  });
  return { genetics, species, portraits };
}

describe('contenu en données : rien à coder pour une sous-espèce ou un allèle de visage', () => {
  it('se valide, vit, se dessine, se montre et se choisit', async () => {
    const { genetics, species, portraits } = editedContent();
    expect(checkContent({ ...data, genetics, species, portraits })).toEqual([]);
    const content: SimContent = { ...data, genetics, species };

    // L'outil d'apparition la propose, et la prend d'abord : elle est la première des données.
    const setup = creatorSetup(species.entries, SPAWN_COUNT);
    expect(setup.species[0]?.subspecies.map((entry) => entry.id)).toContain('highland');
    expect(spawnChoice(setup, undefined)).toMatchObject({
      species: 'human',
      subspecies: 'highland',
    });

    // Un groupe des hautes terres apparaît et vit deux ans.
    const state = flatState();
    step(
      state,
      [{ type: 'spawnGroup', x: 40, y: 60, species: 'human', subspecies: 'highland', count: 20 }],
      content,
    );
    for (let month = 0; month < 2 * MONTHS_PER_YEAR; month++) step(state, [], content);
    const members = [...groupMembers(state.people).values()].flat();
    expect(members.length).toBeGreaterThan(10);
    const frame = groupsFrame(state, content);
    expect(frame.sprites).toHaveLength(members.length);

    // Chacun porte le visage en cœur ; sa fiche le nomme, et son portrait le dessine.
    const sheet: SheetContent = {
      species: species.entries,
      genetics,
      appearance: data.appearance,
      portraits,
    };
    const faceLocus = genetics.loci.at(geneRoles(genetics).loci.face);
    let hearts = 0;
    for (const slot of members) {
      const view = personView(state, content, state.people.get('id', slot));
      if (view === undefined) throw new Error('pas de fiche');
      expect(view.ancestry).toEqual([{ subspecies: 'highland', share: 1 }]);
      // La grégarité des hautes terres, tirée à l'apparition comme à la naissance.
      expect(view.gregariousness).toBeGreaterThan(0.8);
      expect(portraitLook(view, sheet)).toBeDefined();
      if (view.loci.find((entry) => entry.locus === faceLocus?.id)?.allele === 'heart') hearts++;
    }
    // Une mutation rare peut changer un allèle transmis ; tous les autres sont en cœur.
    expect(hearts).toBeGreaterThanOrEqual(members.length - 2);

    // Le cœur se dessine autrement que chacun des visages livrés, par sa seule entrée de
    // data/portraits.json : la mâchoire « large » de Portrait64.
    const store = new PortraitStore();
    await store.request();
    const first = members[0] ?? -1;
    const view = personView(state, content, state.people.get('id', first));
    if (view === undefined) throw new Error('pas de fiche');
    const pixelsOf = (allele: string) => {
      const loci = view.loci.map((entry) =>
        entry.locus === faceLocus?.id ? { ...entry, allele } : entry,
      );
      const result = store.portraitOf({ ...view, loci }, sheet);
      if (result.status !== 'ready') throw new Error(`portrait : ${result.status}`);
      return Array.from(result.pixels);
    };
    const heart = pixelsOf('heart');
    for (const allele of data.genetics.loci[geneRoles(data.genetics).loci.face]?.alleles ?? []) {
      expect(pixelsOf(allele.id), allele.id).not.toEqual(heart);
    }
  });
});

describe('contenu en données : une tenue ajoutée habille aussi le portrait, sans code (ADR 0024)', () => {
  it('donne l’habit de son style au portrait d’un membre de la culture qui la porte', async () => {
    // Une parka : une tenue de plus dans data/appearance.json, que prend la première culture,
    // et son style dans data/portraits.json, un pull de Portrait64.
    const tunic = data.appearance.outfits[0];
    const appearance = loadSettings('variante de data/appearance.json', AppearanceSchema, {
      ...data.appearance,
      outfits: [...data.appearance.outfits, { ...tunic, id: 'parka' }],
      cultureOutfits: ['parka', ...data.appearance.cultureOutfits.slice(1)],
    });
    const portraits = loadSettings('variante de data/portraits.json', PortraitsSchema, {
      ...data.portraits,
      outfits: { ...data.portraits.outfits, parka: { clothing: { female: 'pull', male: 'pull' } } },
    });
    expect(checkContent({ ...data, appearance, portraits })).toEqual([]);
    const human = data.species.entries[0];
    const view: PersonView = {
      id: 1,
      name: 'Ama',
      sex: 0,
      age: 30,
      stage: ageClass(human, 30),
      alive: true,
      birth: 0,
      species: human.id,
      culture: 1,
      ancestry: [],
      genome: [5, 6, 7, 8],
      loci: data.genetics.loci.map((locus) => ({ locus: locus.id, allele: locus.alleles[0].id })),
      traits: data.genetics.traits.map((entry) => ({ trait: entry.id, value: 0.5 })),
      height: 165,
      gregariousness: 0.5,
      grey: 0,
      nutrition: 1,
      pregnant: false,
      children: [],
      siblings: [],
      leads: false,
    };
    const shipped: SheetContent = {
      species: data.species.entries,
      genetics: data.genetics,
      appearance: data.appearance,
      portraits: data.portraits,
    };
    const edited: SheetContent = { ...shipped, appearance, portraits };
    expect(portraitLook(view, edited)?.config.clothing).toBe('pull');
    expect(portraitLook(view, shipped)?.config.clothing).not.toBe('pull');
    const store = new PortraitStore();
    await store.request();
    const before = store.portraitOf(view, shipped);
    const after = store.portraitOf(view, edited);
    if (before.status !== 'ready' || after.status !== 'ready') throw new Error('portraits');
    expect(Array.from(after.pixels)).not.toEqual(Array.from(before.pixels));
  });
});

describe('âges de la vie en données : la carte et la fiche changent ensemble (U-12)', () => {
  afterEach(() => {
    sheet.value = undefined;
  });

  it('fait un homme d’un garçon de 13 ans quand les données fixent la maturité à 12 ans', () => {
    const early = withHuman((human) => ({ ...human, maturity: 12 }));
    const state = flatState();
    step(
      state,
      [{ type: 'spawnGroup', x: 40, y: 60, species: 'human', subspecies: 'plains', count: 12 }],
      early,
    );
    const members = [...groupMembers(state.people).values()].flat();
    // Quatre membres rajeunis : des garçons de 13, 11 et 2 ans, et une fille de 13 ans.
    const years = [13, 11, 2, 13];
    years.forEach((age, index) => {
      const slot = members[index] ?? -1;
      state.people.set('birth', slot, state.tick - age * MONTHS_PER_YEAR - 1);
      state.people.set('sex', slot, index === 3 ? 0 : 1);
    });
    const frame = groupsFrame(state, early);
    const content: SheetContent = {
      species: early.species.entries,
      genetics: early.genetics,
      appearance: data.appearance,
      portraits: data.portraits,
    };
    const actions = {} as UiActions;
    const seen = years.map((_, index) => {
      const view = personView(state, early, state.people.get('id', members[index] ?? -1));
      if (view === undefined) throw new Error('pas de fiche');
      sheet.value = { kind: 'person', view };
      const tree = expand(SheetPanel({ content, actions }), [Portrait]);
      // Le statut, en tête de la fiche, avant la date de naissance ; la ligne de la taille.
      const status = findAll(tree, (element) => element.type === 'p').at(0)?.props.children;
      const height = findAll(tree, (element) => element.type === 'dt')
        .map(textOf)
        .at(1);
      return {
        map: AGE_CLASSES[decodeVisual(frame.sprites[index] ?? 0).age],
        sheet: textOf(Array.isArray(status) ? status[0] : status),
        height,
      };
    });
    expect(seen).toEqual([
      { map: 'adult', sheet: 'homme, 13 ans', height: 'Taille' },
      { map: 'child', sheet: 'garçon, 11 ans', height: 'Taille adulte' },
      { map: 'baby', sheet: 'nourrisson, 2 ans', height: 'Taille adulte' },
      { map: 'adult', sheet: 'femme, 13 ans', height: 'Taille' },
    ]);
  });
});
