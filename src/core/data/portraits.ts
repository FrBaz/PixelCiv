/**
 * Portrait d'un individu (tâche 2b.9, ADR 0024 ; REN-07) : data/portraits.json dit comment la
 * configuration de Portrait64 (data/portrait64.json, ADR 0023) se déduit de l'individu, de ses
 * gènes, de son âge, de sa culture et de son rang. Le code n'y nomme aucune option : ni gabarit,
 * ni coiffure, ni habit, ni bijou ; il lit ces tables (src/gen/portrait64/config.ts).
 *
 * - `none` : l'option « aucune » des champs qui peuvent manquer (barbe, rides, cicatrice).
 * - `bodies` : par classe d'âge et par sexe, les champs de Portrait64 qui choisissent son gabarit
 *   (âge, sexe, et rides imposées). L'aînée peut ainsi prendre le visage du vieux (ADR 0024, § 1).
 * - `lightWrinkles` : les rides légères d'un adulte, dès l'âge des rides du front de son espèce
 *   (la clé `from` de `ages.wrinkles` dans data/species.json).
 * - `genes` : pour le locus qui tient un rôle de data/genetics.json, le champ de Portrait64 qu'il
 *   règle et l'option de chacun de ses allèles.
 * - `drawn` : les champs sans gène, tirés une fois pour toutes du génome, selon des poids par sexe.
 * - `style` : le style commun (habit par sexe, coiffures par classe d'âge et par sexe, barbes,
 *   bijoux), que la tenue d'une culture remplace champ par champ (`outfits`).
 * - `baldness` : la part des hommes qui perdent leurs cheveux, passé l'âge de la calvitie.
 * - `freckles` : la part des taches de rousseur, par palette de peau de data/appearance.json.
 * - `ranks` : ce qu'un rang ajoute (accessoires, habit). Le seul que la simulation connaisse
 *   aujourd'hui est le meneur d'un groupe (`leader`) ; les titres viendront avec la phase 3.
 *
 * Ce module n'importe que zod : l'extension de Vite qui range l'atlas des portraits le charge
 * avec la configuration, dont le chargeur exige l'extension des imports relatifs, pour refuser au
 * build une option que Portrait64 n'a pas (portraitOptionProblems). Les renvois aux autres
 * fichiers (classes d'âge, tenues, palettes de peau, locus) se vérifient dans checkPortraits.
 */
import { z } from 'zod';

/** Les sexes, dans l'ordre de leur code dans la simulation : 0 féminin, 1 masculin. */
export const SEXES = ['female', 'male'] as const;
export type SexName = (typeof SEXES)[number];

/** Le nom d'une option de Portrait64, accents compris (« bridés »). */
const OptionSchema = z.string().min(1);

/** Un identifiant du jeu : tenue, palette de peau, rang, classe d'âge, rôle, allèle. */
const KeySchema = z.string().regex(/^[a-z]+(-[a-z]+)*$/u, 'identifiant en minuscules et tirets');

/**
 * Des poids, par option : une option tirée au sort selon son poids. Une table a au moins une
 * option, et chaque poids est positif ; une option qu'on ne veut pas ne figure pas.
 */
const WeightsSchema = z
  .record(OptionSchema, z.number().positive())
  .refine((weights) => Object.keys(weights).length > 0, { message: 'au moins une option' });
export type Weights = z.infer<typeof WeightsSchema>;

const BySexSchema = <T extends z.ZodType>(entry: T) =>
  z.object({ female: entry, male: entry }).strict();

/** Les champs de Portrait64 qu'une classe d'âge et un sexe fixent. */
const BodySchema = z
  .object({ age: OptionSchema, sex: OptionSchema, wrinkles: OptionSchema.optional() })
  .strict();
export type PortraitBody = z.infer<typeof BodySchema>;

/** Un jeu de bijoux et son poids ; un jeu vide, sans bijou. */
const JewelSetSchema = z
  .object({ items: z.array(OptionSchema), weight: z.number().positive() })
  .strict()
  .refine((set) => new Set(set.items).size === set.items.length, {
    message: 'bijou en double',
  });

const JewelsSchema = z
  .object({
    /** Classes d'âge qui en portent. */
    stages: z.array(KeySchema),
    female: z.array(JewelSetSchema).min(1),
    male: z.array(JewelSetSchema).min(1),
  })
  .strict();

/** Un style : l'habit par sexe, les coiffures par classe d'âge et par sexe, barbes et bijoux. */
const StyleSchema = z
  .object({
    clothing: BySexSchema(OptionSchema),
    hairstyles: z.record(KeySchema, BySexSchema(WeightsSchema)),
    beards: WeightsSchema,
    jewels: JewelsSchema,
  })
  .strict();
export type PortraitStyle = z.infer<typeof StyleSchema>;

/** Ce qu'un rang ajoute au portrait : des accessoires, un habit. */
const RankSchema = z
  .object({
    accessories: z.array(OptionSchema).optional(),
    clothing: OptionSchema.optional(),
  })
  .strict();

export const PortraitsSchema = z
  .object({
    none: z.object({ beard: OptionSchema, wrinkles: OptionSchema, scar: OptionSchema }).strict(),
    bodies: z.record(KeySchema, BySexSchema(BodySchema)),
    lightWrinkles: z.object({ from: KeySchema, option: OptionSchema }).strict(),
    genes: z.record(
      KeySchema,
      z
        .object({
          /** Le champ de Portrait64 que règle l'allèle exprimé. */
          field: OptionSchema,
          alleles: z.record(KeySchema, OptionSchema),
        })
        .strict(),
    ),
    drawn: z.record(OptionSchema, BySexSchema(WeightsSchema)),
    style: StyleSchema,
    outfits: z.record(KeySchema, StyleSchema.partial()),
    baldness: z.object({ share: z.number().min(0).max(1), hairstyle: OptionSchema }).strict(),
    freckles: z.record(KeySchema, z.number().min(0).max(1)),
    ranks: z.record(KeySchema, RankSchema),
  })
  .strict()
  .superRefine((portraits, context) => {
    // Un même champ de Portrait64 ne se règle qu'une fois : par un gène ou par un tirage.
    const seen = new Map<string, string>();
    const claim = (field: string, by: string, path: (string | number)[]) => {
      const other = seen.get(field);
      if (other !== undefined) {
        context.addIssue({
          code: 'custom',
          message: `${field} réglé deux fois : ${other} et ${by}`,
          path,
        });
      }
      seen.set(field, by);
    };
    for (const [role, gene] of Object.entries(portraits.genes)) {
      claim(gene.field, `le gène ${role}`, ['genes', role, 'field']);
    }
    for (const field of Object.keys(portraits.drawn)) {
      claim(field, 'un tirage', ['drawn', field]);
    }
  });

export type Portraits = z.infer<typeof PortraitsSchema>;

/**
 * Les champs de Portrait64 que la configuration d'un individu règle elle-même, hors des tables
 * `genes` et `drawn` : un gène ou un tirage qui les nommerait se contredirait avec elle. Ce sont
 * des noms de l'interface du compositeur (Portrait64Config), non des options.
 */
export const DERIVED_FIELDS = [
  'age',
  'sex',
  'hairstyle',
  'beard',
  'wrinkles',
  'scar',
  'clothing',
] as const;

/** Le style d'une tenue : celui des données communes, champ par champ remplacé par le sien. */
export function styleOf(portraits: Portraits, outfit: string): PortraitStyle {
  const own = Object.hasOwn(portraits.outfits, outfit) ? portraits.outfits[outfit] : undefined;
  return { ...portraits.style, ...own };
}

/** Chaque option nommée par data/portraits.json, avec le champ de Portrait64 qui la prend. */
function* namedOptions(portraits: Portraits): Generator<[field: string, option: string]> {
  yield ['beard', portraits.none.beard];
  yield ['wrinkles', portraits.none.wrinkles];
  yield ['scar', portraits.none.scar];
  for (const bySex of Object.values(portraits.bodies)) {
    for (const body of [bySex.female, bySex.male]) {
      yield ['age', body.age];
      yield ['sex', body.sex];
      if (body.wrinkles !== undefined) yield ['wrinkles', body.wrinkles];
    }
  }
  yield ['wrinkles', portraits.lightWrinkles.option];
  for (const gene of Object.values(portraits.genes)) {
    for (const option of Object.values(gene.alleles)) yield [gene.field, option];
  }
  for (const [field, bySex] of Object.entries(portraits.drawn)) {
    for (const weights of [bySex.female, bySex.male]) {
      for (const option of Object.keys(weights)) yield [field, option];
    }
  }
  const styles = [portraits.style, ...Object.values(portraits.outfits)];
  for (const style of styles) {
    if (style.clothing !== undefined) {
      yield ['clothing', style.clothing.female];
      yield ['clothing', style.clothing.male];
    }
    for (const bySex of Object.values(style.hairstyles ?? {})) {
      for (const weights of [bySex.female, bySex.male]) {
        for (const option of Object.keys(weights)) yield ['hairstyle', option];
      }
    }
    for (const option of Object.keys(style.beards ?? {})) yield ['beard', option];
  }
  yield ['hairstyle', portraits.baldness.hairstyle];
  for (const rank of Object.values(portraits.ranks)) {
    if (rank.clothing !== undefined) yield ['clothing', rank.clothing];
  }
}

/** Chaque accessoire nommé par data/portraits.json : bijoux des styles, accessoires des rangs. */
function* namedAccessories(portraits: Portraits): Generator<string> {
  const styles = [portraits.style, ...Object.values(portraits.outfits)];
  for (const style of styles) {
    for (const set of [...(style.jewels?.female ?? []), ...(style.jewels?.male ?? [])]) {
      yield* set.items;
    }
  }
  for (const rank of Object.values(portraits.ranks)) yield* rank.accessories ?? [];
}

/** Ce que le contrôle lit de data/portrait64.json : choix, accessoires, règles et gabarits. */
export interface Portrait64Options {
  readonly choices: Readonly<Record<string, readonly string[]>>;
  readonly accessories: readonly string[];
  readonly select: readonly {
    readonly rig: string;
    readonly when: Readonly<Partial<Record<string, string>>>;
  }[];
  readonly rigs: Readonly<
    Record<
      string,
      {
        readonly defaults: object;
        readonly features: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
      }
    >
  >;
}

/** Le gabarit que choisissent les champs d'une classe d'âge (règles `select` de Portrait64). */
export function bodyRig(
  portraits: Portraits,
  options: Portrait64Options,
  body: PortraitBody,
): string | undefined {
  const fields: Readonly<Record<string, string>> = {
    age: body.age,
    sex: body.sex,
    wrinkles: body.wrinkles ?? portraits.none.wrinkles,
  };
  return options.select.find((rule) =>
    Object.entries(rule.when).every(([field, value]) => fields[field] === value),
  )?.rig;
}

/**
 * Les options et accessoires que data/portraits.json nomme et que Portrait64 n'a pas : une entrée
 * par problème, aucune si tout va bien. Une option doit être un choix de data/portrait64.json et,
 * pour un trait (yeux, sourcils, bouche, oreilles, nez), avoir son calque dans le gabarit de
 * chaque classe d'âge et de chaque sexe qui peut la tirer. L'extension de l'atlas le vérifie au
 * build (tools/portrait-atlas.ts).
 */
export function portraitOptionProblems(portraits: Portraits, options: Portrait64Options): string[] {
  const { choices, accessories } = options;
  const problems = new Set<string>();
  for (const [field, option] of namedOptions(portraits)) {
    const known = Object.hasOwn(choices, field) ? choices[field] : undefined;
    if (known === undefined) problems.add(`champ inconnu de Portrait64 : ${field}`);
    else if (!known.includes(option)) problems.add(`${field} : option inconnue « ${option} »`);
  }
  const derived: readonly string[] = DERIVED_FIELDS;
  for (const gene of Object.values(portraits.genes)) {
    if (derived.includes(gene.field)) {
      problems.add(`${gene.field} : champ réglé par la configuration, pas par un gène`);
    }
  }
  for (const field of Object.keys(portraits.drawn)) {
    if (derived.includes(field)) {
      problems.add(`${field} : champ réglé par la configuration, pas par un tirage`);
    }
  }
  for (const item of namedAccessories(portraits)) {
    if (!accessories.includes(item)) problems.add(`accessoire inconnu « ${item} »`);
  }
  // Chaque choix de Portrait64 se règle : par la configuration, un gène ou un tirage.
  const covered = new Set<string>([
    ...DERIVED_FIELDS,
    ...Object.values(portraits.genes).map((gene) => gene.field),
    ...Object.keys(portraits.drawn),
  ]);
  for (const field of Object.keys(choices)) {
    if (!covered.has(field)) problems.add(`${field} : choix de Portrait64 que rien ne règle`);
  }
  // Un trait tiré ou hérité a son calque dans le gabarit de qui peut le tirer.
  for (const [stage, bySex] of Object.entries(portraits.bodies)) {
    for (const sex of SEXES) {
      const rigName = bodyRig(portraits, options, bySex[sex]);
      const rig =
        rigName !== undefined && Object.hasOwn(options.rigs, rigName)
          ? options.rigs[rigName]
          : undefined;
      if (rigName === undefined || rig === undefined) {
        problems.add(`aucun gabarit pour la classe d’âge ${stage} (${sex})`);
        continue;
      }
      const defaults = rig.defaults as Readonly<Record<string, unknown>>;
      const wanted: [string, string][] = [
        ...Object.entries(portraits.drawn).flatMap(([field, weights]) =>
          Object.keys(weights[sex]).map((option): [string, string] => [field, option]),
        ),
        ...Object.values(portraits.genes).flatMap((gene) =>
          Object.values(gene.alleles).map((option): [string, string] => [gene.field, option]),
        ),
      ];
      for (const [field, option] of wanted) {
        if (!Object.hasOwn(rig.features, field) || defaults[field] === option) continue;
        if (!Object.hasOwn(rig.features[field] ?? {}, option)) {
          problems.add(
            `${field} « ${option} » : sans calque dans le gabarit ${rigName} (${stage})`,
          );
        }
      }
    }
  }
  return [...problems].map((problem) => `data/portraits.json : ${problem}`);
}
