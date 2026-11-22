/**
 * La configuration de Portrait64 d'un individu (tâche 2b.9, ADR 0024 ; REN-07) : fonction pure,
 * qui la déduit de ses gènes, de son âge, de sa culture et de son rang, selon data/portraits.json.
 *
 * - Le gabarit vient de la classe d'âge et du sexe (`bodies`) ; les rides, de l'âge (légères dès
 *   les rides du front de l'espèce) ou du gabarit (marquées chez les aînés). L'aînée prend les
 *   champs que les données lui donnent : aujourd'hui le visage du vieux, sous les coiffures, les
 *   habits et les bijoux des femmes (ADR 0024, § 1).
 * - La mâchoire et le nez viennent de l'allèle exprimé des locus que nomment les données (`genes`).
 * - La forme des yeux, les sourcils, la bouche et les oreilles n'ont pas de gène : chacun se tire
 *   une fois pour toutes, selon ses poids, d'un flux de src/core/rng.ts semé par le génome
 *   (`portrait.<champ>`, ADR 0003) ; ils ne changent pas d'un âge à l'autre, mais ne se
 *   transmettent pas.
 * - La coiffure, l'habit, la barbe (des hommes, dès l'âge de la barbe de l'espèce) et les bijoux
 *   viennent du style de la tenue de sa culture, par un tirage fixe du génome lui aussi : une même
 *   personne garde sa coiffure tant que sa classe d'âge ne change pas. La calvitie touche, passé
 *   l'âge de la calvitie, les hommes dont le tirage tombe sous sa part : elle ne recule pas.
 * - Les taches de rousseur, une part de chaque palette de peau (`portrait.freckled`), et la graine
 *   de celles que tire le compositeur (`portrait.seed`).
 * - Le rang ajoute ses accessoires et son habit (`ranks`) : le meneur d'un groupe aujourd'hui.
 *
 * Aucun état : les flux se recréent à chaque appel, de la seule graine du génome.
 */
import type { LocusRole, SpeciesAges } from '../../core/data';
import { styleOf, SEXES, type Portraits, type Weights } from '../../core/data/portraits';
import { RandomStream, streamSeed } from '../../core/rng';
import type { AgeClass } from '../../core/visual';
import type { Portrait64Config } from './types';

/** Ce que la configuration lit d'un individu : ce que sa fiche reçoit du worker, et ses tons. */
export interface PortraitSubject {
  /** Code du sexe : 0 féminin, 1 masculin. */
  readonly sex: number;
  /** Âge en années révolues, aujourd'hui ou à sa mort. */
  readonly age: number;
  readonly stage: AgeClass;
  readonly genome: readonly number[];
  /** L'allèle exprimé du locus qui tient chaque rôle de data/genetics.json. */
  readonly genes: Readonly<Partial<Record<LocusRole, string>>>;
  /** La tenue de sa culture (data/appearance.json, outfits). */
  readonly outfit: string;
  /** Sa palette de peau (data/appearance.json, skinPalettes). */
  readonly skin: string;
  /** Ses rangs (data/portraits.json, ranks) : `leader` pour le meneur d'un groupe. */
  readonly ranks: readonly string[];
}

/** Ce que la configuration lit de l'espèce : ses âges de l'apparence (data/species.json). */
export type PortraitAges = Pick<SpeciesAges, 'beard' | 'bald' | 'wrinkles'>;

/** La graine des flux d'un génome : ses mots, en hexadécimal. */
export function genomeSeed(genome: readonly number[]): string {
  return genome.map((word) => (word >>> 0).toString(16)).join('.');
}

/** Le tirage fixe du génome pour un champ : un nombre de [0, 1), toujours le même. */
function draw(seed: string, field: string): number {
  return new RandomStream(streamSeed(seed, `portrait.${field}`)).nextFloat();
}

/** L'option d'un tirage `u` de [0, 1) selon des poids, dans l'ordre des données. */
export function weighted<T>(entries: readonly (readonly [T, number])[], u: number): T {
  let total = 0;
  for (const [, weight] of entries) total += weight;
  let cumulated = 0;
  for (const [option, weight] of entries) {
    cumulated += weight;
    if (u * total < cumulated) return option;
  }
  const last = entries.at(-1);
  if (last === undefined) throw new Error('aucune option à tirer');
  return last[0];
}

const pick = (weights: Weights, u: number) => weighted(Object.entries(weights), u);

/** L'entrée propre d'une table, ou une erreur qui la nomme. */
function own<T>(table: Readonly<Record<string, T>>, key: string, what: string): T {
  if (!Object.hasOwn(table, key))
    throw new Error(`data/portraits.json : ${what} « ${key} » absent`);
  return table[key];
}

/**
 * La configuration de Portrait64 d'un individu. Lève une erreur qui nomme ce qui manque aux
 * données (une classe d'âge, un allèle, un champ que rien ne règle), ce que checkContent et le
 * contrôle de l'atlas empêchent pour les données livrées.
 */
export function portraitConfig(
  subject: PortraitSubject,
  portraits: Portraits,
  ages: PortraitAges,
): Portrait64Config {
  const sex = SEXES[subject.sex === 0 ? 0 : 1];
  const seed = genomeSeed(subject.genome);
  const body = own(portraits.bodies, subject.stage, 'classe d’âge')[sex];
  const style = styleOf(portraits, subject.outfit);

  // Les gènes, puis les traits sans gène, tirés du génome.
  const fields: Record<string, string> = {};
  for (const [role, gene] of Object.entries(portraits.genes)) {
    const allele = subject.genes[role as LocusRole];
    if (allele === undefined) throw new Error(`data/portraits.json : aucun allèle du rôle ${role}`);
    fields[gene.field] = own(gene.alleles, allele, `allèle du rôle ${role}`);
  }
  for (const [field, bySex] of Object.entries(portraits.drawn)) {
    fields[field] = pick(bySex[sex], draw(seed, field));
  }

  // Les rides : celles du gabarit, ou légères dès l'âge des rides de l'espèce.
  const from = portraits.lightWrinkles.from;
  const lightFrom = Object.hasOwn(ages.wrinkles, from)
    ? ages.wrinkles[from as keyof PortraitAges['wrinkles']]
    : Number.POSITIVE_INFINITY;
  const wrinkles =
    body.wrinkles ??
    (subject.age >= lightFrom ? portraits.lightWrinkles.option : portraits.none.wrinkles);

  // La coiffure de sa classe d'âge, ou la calvitie qui ne recule pas.
  const hair = own(style.hairstyles, subject.stage, 'coiffures de la classe d’âge')[sex];
  const bald =
    sex === 'male' && subject.age >= ages.bald && draw(seed, 'bald') < portraits.baldness.share;
  const hairstyle = bald ? portraits.baldness.hairstyle : pick(hair, draw(seed, 'hairstyle'));

  const beard =
    sex === 'male' && subject.age >= ages.beard
      ? pick(style.beards, draw(seed, 'beard'))
      : portraits.none.beard;

  // Les bijoux du style, puis ce qu'ajoutent ses rangs.
  const accessories: string[] = [];
  let clothing = style.clothing[sex];
  if (style.jewels.stages.includes(subject.stage)) {
    const sets = style.jewels[sex].map((set) => [set.items, set.weight] as const);
    accessories.push(...weighted(sets, draw(seed, 'jewels')));
  }
  for (const id of subject.ranks) {
    const rank = Object.hasOwn(portraits.ranks, id) ? portraits.ranks[id] : undefined;
    if (rank === undefined) continue;
    for (const item of rank.accessories ?? []) {
      if (!accessories.includes(item)) accessories.push(item);
    }
    clothing = rank.clothing ?? clothing;
  }

  const share = Object.hasOwn(portraits.freckles, subject.skin)
    ? (portraits.freckles[subject.skin] ?? 0)
    : 0;
  const field = (name: string) => own(fields, name, 'réglage du choix');
  return {
    age: body.age,
    sex: body.sex,
    jaw: field('jaw'),
    nose: field('nose'),
    eyes: field('eyes'),
    eyebrows: field('eyebrows'),
    mouth: field('mouth'),
    ears: field('ears'),
    hairstyle,
    beard,
    wrinkles,
    scar: portraits.none.scar,
    freckles: draw(seed, 'freckled') < share,
    clothing,
    accessories,
    seed: new RandomStream(streamSeed(seed, 'portrait.seed')).nextUint32(),
  };
}
