/**
 * Schémas des espèces et de la génétique (tâche 2.2 ; IND-05, IND-06, ESP-01 à ESP-04,
 * ADR 0011) : data/species.json et data/genetics.json.
 *
 * Le génome d'un individu tient en GENOME_WORDS mots de 32 bits : huit locus discrets à
 * deux allèles de 4 bits (dominants ou récessifs), puis huit traits continus de 8 bits
 * (moyenne des parents et variation). Les données ne peuvent donc pas décrire plus de
 * huit locus, de seize allèles chacun, ni plus de huit traits.
 *
 * Le code ne nomme aucun locus, aucun trait ni aucun allèle (D-6, A-10, W-12) : ce que
 * dessinent les portraits et les mini-sprites se désigne dans les données, par le rôle
 * d'un locus ou d'un trait, et chaque allèle d'un rôle porte ce qu'il en faut dessiner,
 * sa couleur ou sa forme.
 */
import { z } from 'zod';
import { MAX_OUTFITS, MAX_SKIN_PALETTES, OutfitSchema, Ramp3Schema, Ramp4Schema } from './humans';
import { GREY_LEVELS } from '../visual';
import { DataError } from './catalog';
import { IdSchema, MessageKeySchema, ShareSchema, uniqueIds } from './schemas';

export const MAX_LOCI = 8;
export const MAX_ALLELES = 16;
export const MAX_TRAITS = 8;
/** Sous-espèces d'une espèce, au plus : autant que de parts d'ascendance. */
export const MAX_SUBSPECIES = 4;

const ColorSchema = z.string().regex(/^#[0-9a-f]{6}$/, 'couleur #rrggbb');

/**
 * Rôles d'un locus : la couleur des yeux, celle des cheveux, la forme du visage et celle du
 * nez. Chacun est tenu par un locus, et un seul ; un locus sans rôle se lit dans la fiche,
 * sans se dessiner. Les tons des yeux et des cheveux de chaque allèle sont dans
 * data/appearance.json (eyes, hair) ; ce que le portrait fait du visage et du nez, dans
 * data/portraits.json (genes).
 */
export const LOCUS_ROLES = ['eyes', 'hair', 'face', 'nose'] as const;
export type LocusRole = (typeof LOCUS_ROLES)[number];

/**
 * Rôles d'un trait continu : le teint, qui parcourt la rampe de data/appearance.json ; la
 * taille, entre les deux bouts de `height` de l'espèce ; la rapidité, entre les deux bouts
 * de `pace.speed` de l'espèce, qui règle l'allure de la marche (ADR 0014). Chacun est tenu
 * par un trait, et un seul.
 */
export const TRAIT_ROLES = ['skin', 'height', 'speed'] as const;
export type TraitRole = (typeof TRAIT_ROLES)[number];

/**
 * Rôles des traits qui se montrent autrement qu'en niveau dans la fiche : le teint au
 * portrait, la taille en centimètres. La rapidité, elle, se lit en niveau, comme les traits
 * sans rôle.
 */
export const DRAWN_TRAIT_ROLES: readonly TraitRole[] = ['skin', 'height'];

/**
 * Allèle d'un locus discret : le plus dominant des deux s'exprime. Il ne porte aucun paramètre de
 * dessin : les tons des yeux et des cheveux sont dans data/appearance.json, et ce que montrent le
 * visage et le nez, dans data/portraits.json (ADR 0016, ADR 0024).
 */
const AlleleSchema = z
  .object({
    id: IdSchema,
    name: MessageKeySchema,
    /** Rang de dominance : à rang égal, l'allèle qui vient d'abord dans la liste l'emporte. */
    dominance: z.number().int().min(0),
  })
  .strict();

const LocusSchema = z
  .object({
    id: IdSchema,
    name: MessageKeySchema,
    role: z.enum(LOCUS_ROLES).optional(),
    alleles: uniqueIds(AlleleSchema).min(2).max(MAX_ALLELES),
  })
  .strict();

/** Trait continu, de 0 à 1, stocké sur 8 bits. */
const TraitSchema = z
  .object({
    id: IdSchema,
    name: MessageKeySchema,
    role: z.enum(TRAIT_ROLES).optional(),
    /** Écart type de la variation autour de la moyenne des parents. */
    variation: ShareSchema,
  })
  .strict();

/**
 * Relève les rôles que ne tient aucune entrée, ou que plusieurs tiennent ; `kind` nomme les
 * entrées, au singulier puis au pluriel.
 */
function eachRoleOnce(
  roles: readonly string[],
  entries: readonly { readonly role?: string | undefined }[],
  kind: readonly [one: string, many: string],
  context: z.core.$RefinementCtx,
  path: string,
): void {
  for (const role of roles) {
    const holders = entries.filter((entry) => entry.role === role).length;
    if (holders === 1) continue;
    context.addIssue({
      code: 'custom',
      message:
        holders === 0
          ? `aucun ${kind[0]} ne tient le rôle ${role}`
          : `plusieurs ${kind[1]} tiennent le rôle ${role}`,
      path: [path],
    });
  }
}

export const GeneticsSchema = z
  .object({
    loci: uniqueIds(LocusSchema).max(MAX_LOCI),
    traits: uniqueIds(TraitSchema).max(MAX_TRAITS),
    mutation: z
      .object({
        /**
         * Probabilité, par locus et par naissance, qu'un allèle transmis soit remplacé par un
         * allèle tiré au hasard parmi ceux du locus, parfois le même.
         */
        allele: ShareSchema,
        /** Probabilité, par trait et par naissance, d'un écart tiré au sort, et sa largeur. */
        trait: ShareSchema,
        jump: ShareSchema,
      })
      .strict(),
  })
  .strict()
  .superRefine((genetics, context) => {
    eachRoleOnce(LOCUS_ROLES, genetics.loci, ['locus', 'locus'], context, 'loci');
    eachRoleOnce(TRAIT_ROLES, genetics.traits, ['trait', 'traits'], context, 'traits');
  });

export type Genetics = z.infer<typeof GeneticsSchema>;
export type Locus = z.infer<typeof LocusSchema>;
export type Allele = Locus['alleles'][number];
export type Trait = z.infer<typeof TraitSchema>;

/**
 * Rang, dans data/genetics.json, du locus et du trait qui tiennent chaque rôle : ce que
 * les portraits, les mini-sprites et les fiches dessinent ou montrent à part.
 */
export interface GeneRoles {
  readonly loci: Readonly<Record<LocusRole, number>>;
  readonly traits: Readonly<Record<TraitRole, number>>;
}

const rolesOf = new WeakMap<object, GeneRoles>();

/**
 * Rôles d'une génétique validée, calculés une fois par objet. Le schéma garantit que chaque
 * rôle est tenu une fois : une génétique qui ne l'a pas traversé et en manque lève une
 * DataError.
 */
export function geneRoles(genetics: {
  readonly loci: readonly { readonly id: string; readonly role?: LocusRole | undefined }[];
  readonly traits: readonly { readonly id: string; readonly role?: TraitRole | undefined }[];
}): GeneRoles {
  let roles = rolesOf.get(genetics);
  if (roles !== undefined) return roles;
  const holder = <R extends string>(
    entries: readonly { readonly role?: R | undefined }[],
    role: R,
  ): number => {
    const index = entries.findIndex((entry) => entry.role === role);
    if (index < 0) throw new DataError(`data/genetics.json : aucun gène ne tient le rôle ${role}`);
    return index;
  };
  roles = {
    loci: {
      eyes: holder(genetics.loci, 'eyes'),
      hair: holder(genetics.loci, 'hair'),
      face: holder(genetics.loci, 'face'),
      nose: holder(genetics.loci, 'nose'),
    },
    traits: {
      skin: holder(genetics.traits, 'skin'),
      height: holder(genetics.traits, 'height'),
      speed: holder(genetics.traits, 'speed'),
    },
  };
  rolesOf.set(genetics, roles);
  return roles;
}

/** Répartition d'un trait continu dans une sous-espèce : moyenne et écart type. */
const DistributionSchema = z.object({ mean: ShareSchema, sd: ShareSchema }).strict();

/** Adaptations d'une sous-espèce (ESP-02), de 0 à 1 : jamais ses capacités mentales. */
const AdaptationSchema = z
  .object({
    /** Résistance au froid et à la chaleur : elle tempère la surmortalité des mois extrêmes. */
    cold: ShareSchema,
    heat: ShareSchema,
    /** Endurance : elle allonge la marche et la recherche de nourriture. */
    endurance: ShareSchema,
  })
  .strict();

/**
 * Caractère acquis (IND-07, ADR 0014), hors du génome : chacun reçoit le sien à la
 * naissance ou à l'apparition, tiré de la répartition des sous-espèces de son ascendance.
 * La grégarité règle, chez les nomades, le jour du départ, la place au camp et l'allure.
 */
const TemperamentSchema = z.object({ gregariousness: DistributionSchema }).strict();

const SubspeciesSchema = z
  .object({
    id: IdSchema,
    name: MessageKeySchema,
    adaptation: AdaptationSchema,
    /** Biomes de prédilection, où la cueillette et la chasse rendent davantage. */
    biomes: z.array(IdSchema),
    /** Apparence : fréquence de chaque allèle par locus, répartition de chaque trait. */
    appearance: z
      .object({
        alleles: z.record(IdSchema, z.record(IdSchema, z.number().min(0))),
        traits: z.record(IdSchema, DistributionSchema),
      })
      .strict(),
    temperament: TemperamentSchema,
  })
  .strict();

/** Courbe par morceaux : des points (âge en années, valeur), d'âges strictement croissants. */
const CurveSchema = (value: z.ZodNumber) =>
  z
    .array(z.tuple([z.number().min(0), value]))
    .min(1)
    .max(32)
    .refine(
      (points) =>
        points.every((point, index) => index === 0 || point[0] > (points[index - 1]?.[0] ?? 0)),
      {
        message: 'des âges strictement croissants',
      },
    );

/**
 * Taille d'un individu à l'écran (ADR 0014), en cases : `stature` est la hauteur debout de
 * l'adulte de taille moyenne de l'espèce ; `growth` donne, selon l'âge, la part de sa
 * stature adulte qu'atteint un individu, de façon linéaire entre deux points, jusqu'à 1 ;
 * `carry` est l'écart de côté, en cases, d'un nourrisson porté contre sa mère.
 */
const DisplaySchema = z
  .object({
    stature: z.number().positive(),
    growth: CurveSchema(z.number().gt(0).max(1)).refine((points) => points.at(-1)?.[1] === 1, {
      message: 'la croissance finit à 1, la stature adulte',
    }),
    carry: z.number().min(0).max(0.5),
  })
  .strict();

/**
 * Allure de la marche (ADR 0014) : chacun parcourt chaque jour nomads.walk / 30 cases de
 * plaine, fois son endurance, fois sa rapidité (le trait du rôle « speed », de `speed[0]` à
 * `speed[1]`), fois le facteur de son âge (`age`, linéaire entre deux points, constant
 * au-delà des bouts), fois `carrying` s'il porte un nourrisson et `pregnant` si elle est
 * enceinte.
 */
const PaceSchema = z
  .object({
    speed: z
      .tuple([z.number().positive(), z.number().positive()])
      .refine(([low, high]) => low <= high, { message: 'speed[0] ≤ speed[1]' }),
    age: CurveSchema(z.number().gt(0).max(2)),
    carrying: z.number().gt(0).max(1),
    pregnant: z.number().gt(0).max(1),
  })
  .strict();

/**
 * Stature la plus grande que l'image des groupes puisse dire : elle part en 1/128 de case,
 * sur un octet (ADR 0014).
 */
export const MAX_STATURE = 255 / 128;

/**
 * Mortalité de Siler, par an, à l'âge x en années : infant.level × e^(−infant.decay × x)
 * + background + senescence.level × e^(senescence.growth × x).
 */
const MortalitySchema = z
  .object({
    infant: z.object({ level: z.number().min(0), decay: z.number().positive() }).strict(),
    background: z.number().min(0),
    senescence: z.object({ level: z.number().min(0), growth: z.number().positive() }).strict(),
    /** Part de la mortalité de fond due aux maladies ; le reste, aux accidents. */
    diseaseShare: ShareSchema,
    /**
     * Nourrisson orphelin de mère : son risque d'enfance est multiplié par `factor` tant
     * qu'il a moins de `months` mois, l'âge où il ne dépend plus d'elle.
     */
    orphan: z.object({ factor: z.number().min(1), months: z.number().int().min(0) }).strict(),
  })
  .strict();

const FertilitySchema = z
  .object({
    /** Âges de la fécondité féminine, en années : début, sommet, fin. */
    from: z.number().positive(),
    peak: z.number().positive(),
    to: z.number().positive(),
    /**
     * Forme de la fécondité relative : `onset` au premier âge fécond, puis une croissance
     * jusqu'à 1 au sommet ; elle reste entière sur la part `plateau` de la période qui suit
     * le sommet, et décline enfin jusqu'à 0 à la fin de la période féconde.
     */
    onset: ShareSchema,
    plateau: ShareSchema,
    /** Âge au-delà duquel un homme n'a plus d'enfant. */
    maleTo: z.number().positive(),
    /** Probabilité mensuelle de conception au sommet, pour une femme en couple, nourrie. */
    monthly: ShareSchema,
    /** Mois sans conception après un accouchement (allaitement). */
    postpartum: z.number().int().min(0),
    /** Durée de la grossesse, en mois. */
    gestation: z.number().int().positive(),
    /** Probabilité, par accouchement, que la mère en meure. */
    childbirthDeath: ShareSchema,
  })
  .strict()
  .refine((fertility) => fertility.from < fertility.peak && fertility.peak < fertility.to, {
    message: 'la fécondité commence, culmine puis cesse',
  });

/**
 * Âges de la vie et de l'apparence, en années (REN-04, REN-07 ; D-6, A-10, U-12), que
 * lisent les mini-sprites, les fiches et les portraits (src/core/life.ts) : nourrisson
 * jusqu'à `baby` ans, enfant jusqu'à la maturité de l'espèce, adulte, puis aîné dès
 * `elder` ans. Les cheveux grisonnent de `grey[0]` à `grey[1]` ans. Chez un adulte, la
 * barbe paraît à `beard` ans et la calvitie à `bald` ; les rides viennent au front à
 * `wrinkles.forehead`, au coin des yeux à `wrinkles.eyes`, autour de la bouche à
 * `wrinkles.mouth`, et le front se creuse à `wrinkles.deep`.
 */
const AgesSchema = z
  .object({
    baby: z.number().positive(),
    elder: z.number().positive(),
    grey: z.tuple([z.number().min(0), z.number().min(0)]).refine(([from, to]) => from < to, {
      message: 'les cheveux grisonnent de grey[0] à grey[1]',
    }),
    beard: z.number().min(0),
    bald: z.number().min(0),
    wrinkles: z
      .object({
        forehead: z.number().min(0),
        eyes: z.number().min(0),
        mouth: z.number().min(0),
        deep: z.number().min(0),
      })
      .strict(),
  })
  .strict();

export type SpeciesAges = z.infer<typeof AgesSchema>;

export const SpeciesSchema = z
  .object({
    id: IdSchema,
    name: MessageKeySchema,
    /** Âge adulte, en années : couple, travail, besoin entier de nourriture. */
    maturity: z.number().positive(),
    /** Âge au-delà duquel nul ne survit, en années. */
    longevity: z.number().positive(),
    ages: AgesSchema,
    mortality: MortalitySchema,
    fertility: FertilitySchema,
    /** Couple : âge minimal et plus grand écart d'âge, en années. */
    couple: z.object({ minAge: z.number().positive(), maxGap: z.number().positive() }).strict(),
    /** Besoin de nourriture d'un enfant, en part de celui d'un adulte. */
    childNeed: ShareSchema,
    /**
     * Rigueurs (SAI-03), en risque annuel de mort. Le froid et la chaleur sont nuls entre
     * `comfort[0]` et `comfort[1]` °C au mois ; au-delà, ils croissent d'un trait jusqu'à
     * leur plein, `cold` à `extremes[0]` °C et au-dessous, `heat` à `extremes[1]` °C et
     * au-dessus. Une faim complète vaut `famine`. Le froid et la chaleur frappent les plus
     * fragiles, les enfants (avant `frail[0]` ans) et les vieux (dès `frail[1]` ans) ; les
     * autres n'en reçoivent que `adults`. L'adaptation de la sous-espèce tempère le froid et
     * la chaleur ; la faim ne dépend que de la nutrition. C'est aussi dès `frail[1]` ans que
     * la vieillesse tue : avant, les morts de la sénescence comptent parmi les maladies.
     */
    hardship: z
      .object({
        cold: z.number().min(0),
        heat: z.number().min(0),
        comfort: z.tuple([z.number(), z.number()]),
        extremes: z.tuple([z.number(), z.number()]),
        famine: z.number().min(0),
        frail: z.tuple([z.number().min(0), z.number().min(0)]),
        adults: ShareSchema,
      })
      .strict()
      .refine(
        ({ comfort, extremes }) =>
          extremes[0] < comfort[0] && comfort[0] <= comfort[1] && comfort[1] < extremes[1],
        { message: 'le froid extrême, le confort puis la chaleur extrême se suivent' },
      ),
    /** Probabilité mensuelle qu'une femme seule, en âge, trouve un conjoint dans son groupe. */
    pairing: ShareSchema,
    /** Taille adulte, en centimètres, aux deux bouts du trait « taille ». */
    height: z.tuple([z.number().positive(), z.number().positive()]),
    display: DisplaySchema,
    pace: PaceSchema,
    /**
     * Part du caractère de la mère que reçoit l'enfant (ADR 0014) : sa grégarité vaut
     * upbringing × celle de sa mère + (1 − upbringing) × un tirage de son ascendance.
     */
    upbringing: ShareSchema,
    subspecies: uniqueIds(SubspeciesSchema).min(1).max(MAX_SUBSPECIES),
  })
  .strict()
  .refine(
    ({ display, height }) =>
      (display.stature * 2 * Math.max(height[0], height[1])) / (height[0] + height[1]) <=
      MAX_STATURE,
    { message: 'la stature du plus grand adulte tient sur un octet, en 1/128 de case' },
  )
  .refine((species) => species.maturity < species.longevity, {
    message: "l'âge adulte précède la longévité",
  })
  .refine(
    ({ ages, maturity, longevity }) =>
      ages.baby < maturity && maturity < ages.elder && ages.elder < longevity,
    {
      message:
        'les âges de la vie se suivent : nourrisson, enfant jusqu’à la maturité, adulte, puis aîné avant la longévité',
    },
  )
  .refine(
    (species) => {
      const [youngest, eldest] = spawnAdultAges(species);
      return youngest <= eldest;
    },
    { message: "l'âge du couple précède la fin de la fécondité et la dernière année de vie" },
  );

export type Species = z.infer<typeof SpeciesSchema>;
export type Subspecies = z.infer<typeof SubspeciesSchema>;
export const SpeciesListSchema = uniqueIds(SpeciesSchema).min(1).max(255);

/**
 * Âges, en mois entiers, des adultes d'un groupe qui apparaît (CRE-03) : de l'âge du
 * couple à la fin de la fécondité féminine, et au plus tard un an avant la longévité. Le
 * schéma garantit que l'intervalle n'est pas vide.
 */
export function spawnAdultAges(species: {
  readonly couple: { readonly minAge: number };
  readonly fertility: { readonly to: number };
  readonly longevity: number;
}): readonly [youngest: number, eldest: number] {
  return [
    Math.ceil(species.couple.minAge * 12),
    Math.floor(Math.min(species.fertility.to, species.longevity - 1) * 12),
  ];
}

/**
 * Cultures embryonnaires (C2, D4) : fréquence de chaque règle de nommage (IND-08) parmi
 * les cultures qui naissent avec un groupe. Le nom de famille vient du père, de la mère,
 * des deux (celui du père, puis celui de la mère), d'aucun, ou bien chacun reçoit un nom
 * obtenu, un surnom qui lui est propre (`earned`) ; le métier et le lieu attendent la
 * phase 3 (C2, D6).
 */
export const CulturesSchema = z
  .object({
    naming: z
      .object({
        father: ShareSchema,
        mother: ShareSchema,
        both: ShareSchema,
        none: ShareSchema,
        earned: ShareSchema,
      })
      .strict()
      .refine((weights) => Object.values(weights).some((weight) => weight > 0), {
        message: 'une règle de nommage au moins',
      }),
  })
  .strict();

export type Cultures = z.infer<typeof CulturesSchema>;

/**
 * Groupes nomades (C2, D4 et D13 ; tâches 2.4 et 2.5) : marche, scission, aire, recherche
 * de nourriture, réserves et stocks de nourriture des cases.
 */
export const NomadsSchema = z
  .object({
    /** Cases de plaine parcourues à pied en un mois (C2, D13). */
    walk: z.number().positive(),
    /** Taille au-delà de laquelle un groupe se scinde (C2, D4). */
    split: z.number().int().min(4),
    /** Rayon de l'aire d'un groupe autour de son centre, en cases. */
    range: z.number().positive(),
    /**
     * Distance du mariage, en coût de marche, compté comme `walk` en cases de plaine : deux
     * groupes sont voisins quand l'un atteint l'autre à pied pour ce coût au plus, et non à
     * vol d'oiseau ; avec 30, un mois de marche (MON-16 ; C2, D13). Un célibataire y trouve
     * un conjoint, faute d'en trouver dans son groupe : les bandes échangent leurs conjoints.
     */
    marriage: z.number().min(0),
    /**
     * Probabilité qu'une femme seule qui cherche un conjoint ce mois-ci (`pairing` de son
     * espèce), sans en trouver ni dans son groupe ni dans les groupes voisins de sa culture,
     * en cherche un dans un groupe voisin d'une autre culture : le métissage (ESP-04). Avec
     * 0,25, elle le fait quatre fois moins souvent que dans sa culture.
     */
    intermarriage: ShareSchema,
    /** Un groupe de moins de membres rejoint un groupe voisin, à la distance du mariage. */
    merge: z.number().int().min(0),
    /** Rayon, en cases, où le groupe cherche sa nourriture, et part des stocks qu'il prend. */
    forage: z.object({ radius: z.number().int().min(1).max(8), share: ShareSchema }).strict(),
    /** Réserves pour l'hiver (SAI-03) : en mois de besoin du groupe, et pertes par mois. */
    reserve: z.object({ months: z.number().min(0), spoilage: ShareSchema }).strict(),
    /**
     * Stocks d'une case : leur plafond (`capacity`), en mois de son rendement du moment ;
     * plafond et repousse suivent tous deux la saison.
     */
    stocks: z
      .object({
        plants: z.object({ capacity: z.number().positive() }).strict(),
        game: z
          .object({
            capacity: z.number().positive(),
            /**
             * Le gibier se raréfie dans le froid (SAI-03) : sa part, entière jusqu'à `from`
             * °C au mois, décroît d'un trait jusqu'à `share` à `to` °C, et reste à `share`
             * au-dessous.
             */
            cold: z
              .object({ from: z.number(), to: z.number(), share: ShareSchema })
              .strict()
              .refine((cold) => cold.to < cold.from, {
                message: 'le froid du gibier va de `from` à `to`, plus froid',
              }),
          })
          .strict(),
        fish: z
          .object({
            capacity: z.number().positive(),
            /**
             * Part de la pêche qui reste sous une couverture pleine : glace, banquise ou
             * neige, qui couvrent la case comme sur la carte (core/seasons.ts).
             */
            covered: ShareSchema,
          })
          .strict(),
      })
      .strict(),
    /**
     * Pêche qu'une rivière ajoute à la case de terre qu'elle traverse, par classe (aucune,
     * ruisseau, rivière, fleuve), en besoins mensuels d'un adulte au sommet de la saison,
     * comme `forage.fish` des biomes ; elle gèle comme l'eau douce. Une eau, dont le lit
     * d'un fleuve, ne porte que la pêche de son biome.
     */
    river: z.tuple([z.number().min(0), z.number().min(0), z.number().min(0), z.number().min(0)]),
    /**
     * Le camp et le mouvement de chacun (ADR 0014), en cases et en jours :
     * - `cohesion` : la cohésion d'un groupe nomade, qui porte la grégarité effective à
     *   g' = 1 − (1 − g) × (1 − cohesion) ;
     * - `gap` : l'écart, au repos, que chacun garde avec les autres ;
     * - les places au camp, tirées dans un disque autour d'une ancre : le guide dans le
     *   rayon `guide` autour du centre du camp ; le chef d'un foyer autour du guide, dans le
     *   rayon (band[0] + band[1] × (1 − g')) × max(1, spread × √n), n membres ; les autres
     *   autour de leur conjoint, de leur mère ou, mineurs, de leur père, dans le rayon
     *   kin[0] + kin[1] × (1 − g') ;
     * - `lag` : le jour du départ vaut ⌊lag × (1 − g') × u⌋, u tiré au sort ;
     * - `hurry` : qui marche encore au pas mensuel presse le pas d'autant ;
     * - `wean` : le nourrisson sevré se pose à cette distance de sa mère ;
     * - `wait` : un guide ne lève pas le camp tant qu'un membre venu d'un autre groupe se
     *   tient à plus de `wait` cases du camp ;
     * - `field` : le demi-côté, en cases, du champ de distances d'un camp (les détours).
     */
    camp: z
      .object({
        cohesion: ShareSchema,
        gap: z.number().gt(0).lt(1),
        guide: z.number().min(0).max(1),
        kin: z
          .tuple([z.number().min(0), z.number().min(0)])
          .refine(([inner, outer]) => inner + outer <= 4, { message: 'kin[0] + kin[1] ≤ 4' }),
        band: z
          .tuple([z.number().min(0), z.number().min(0)])
          .refine(([inner, outer]) => inner + outer <= 8, { message: 'band[0] + band[1] ≤ 8' }),
        spread: z.number().min(0).max(1),
        lag: z.number().int().min(0).max(29),
        hurry: z.number().min(1).max(2),
        wean: z.number().gt(0).max(1),
        wait: z.number().min(0).max(30),
        field: z.number().int().min(8).max(128),
      })
      .strict(),
    /**
     * Les marcheurs (ADR 0014) : tous les `every` jours, le second d'une paire de marcheurs
     * d'un même groupe à moins de `gap` case l'un de l'autre, qui le seraient encore le
     * lendemain, s'écarte de côté, de `aside` case au plus.
     */
    walkers: z
      .object({
        gap: z.number().gt(0).lt(1),
        aside: z.number().gt(0).max(0.5),
        every: z.number().int().min(1).max(30),
      })
      .strict(),
  })
  .strict()
  .refine(({ camp, walkers }) => walkers.gap < camp.gap, {
    message: "l'écart des marcheurs est plus petit que celui du repos",
  });

export type Nomads = z.infer<typeof NomadsSchema>;

/** Crans du grisonnement après le premier (aucun gris) : un par cran (core/visual.ts). */
const GREYING_STEPS = GREY_LEVELS - 1;

/** Rangs d'une rampe de quatre tons : lumière, base, ombre, ombre profonde. */
const RankSchema = z.number().int().min(0).max(3);
/** Un ton d'une rampe de gris (Ramp3Schema) : lumière, base, ombre. */
const GreyToneSchema = z.number().int().min(0).max(2);

/**
 * Couleurs des individus (REN-04, REN-07, REN-09 ; ADR 0016, ADR 0024) : le contour des humains
 * et des icônes de la carte ; le fond des portraits, qui doit se détacher des contours et des
 * cheveux les plus sombres ; puis celles des humains des planches, que le portrait reprend : les
 * palettes de peau, de la plus claire à la plus foncée, chacune jusqu'au code de teint `upTo` ;
 * les tons des cheveux, par allèle du locus du rôle « hair », et des cheveux gris ; le
 * grisonnement, cran par cran ; les yeux du portrait, par allèle du rôle « eyes » ; les tissus,
 * avec leur tissu de rechange sur une peau dont ils ne se détachent pas ; les tenues ; et celle
 * de chaque culture embryonnaire, à tour de rôle. Toutes ces rampes sont des palettes de
 * l'auteur (sprites/sprite_converter.ipynb, et Portrait64), que vérifie
 * tools/author-palettes.test.ts ; la carte n'en calcule aucune couleur, le portrait en tire les
 * siennes par les recettes de Portrait64 (ADR 0023).
 */
export const AppearanceSchema = z
  .object({
    outline: ColorSchema,
    backdrop: ColorSchema,
    skinPalettes: uniqueIds(
      z
        .object({
          id: IdSchema,
          tones: Ramp4Schema,
          /** Dernier code de teint (0 à 15, core/visual.ts) que prend cette palette. */
          upTo: z.number().int().min(0).max(15),
        })
        .strict(),
    )
      .min(1)
      .max(MAX_SKIN_PALETTES)
      .refine((p) => p.every((e, i) => i === 0 || e.upTo > (p[i - 1]?.upTo ?? -1)), {
        message: 'des teints croissants',
      })
      .refine((p) => p.at(-1)?.upTo === 15, { message: 'la dernière palette va au teint 15' }),
    /** Trois tons par allèle : lumière, base, ombre ; l'ombre profonde prend le dernier. */
    hair: z.record(IdSchema, Ramp3Schema),
    greyRamps: z.record(IdSchema, Ramp3Schema),
    /**
     * Grisonnement, un cran après l'autre : les rangs des cheveux que prend une rampe de gris ;
     * les autres gardent la couleur de l'allèle.
     */
    greying: z
      .array(
        z
          .object({
            ramp: IdSchema,
            ranks: z.array(RankSchema).min(1).max(4),
            /**
             * Le grisonnement du portrait (tâche 2b.9, perfectionnement : défaut 17 du premier
             * tour, défaut 8 du second), s'il diffère de celui de la carte : pour chaque allèle,
             * le ton de la rampe de gris (0 à 2) que prend chacun des rangs grisés. Sur mille
             * pixels de cheveux, la lumière et la base grises contre l'ombre de l'allèle font des
             * mèches zébrées de noir, et la lumière seule, du gris le plus clair, des mèches
             * blanches, qu'un sprite de quelques pixels ne montre pas.
             */
            portrait: z
              .record(IdSchema, z.record(z.string().regex(/^[0-3]$/u), GreyToneSchema))
              .optional(),
            /**
             * La rampe de gris d'où le portrait tire ces tons, par allèle, si ce n'est pas celle
             * du cran (perfectionnement, défaut 6 du troisième tour) : au premier cran, le gris
             * de l'auteur, un gris beige de teinte 91°, posé seul en lumière sur une base brune
             * ou noire, se lisait kaki ; le noir et le brun prennent le gris cendré du lin.
             */
            portraitRamps: z.record(IdSchema, IdSchema).optional(),
          })
          .strict(),
      )
      .length(GREYING_STEPS),
    /**
     * Yeux du portrait (ADR 0024, § 2), par allèle du locus du rôle « eyes » : l'iris et son
     * ombre, les palettes EYES de Portrait64, comme les cheveux ont leur rampe ici.
     */
    eyes: z.record(IdSchema, z.tuple([ColorSchema, ColorSchema])),
    fabrics: uniqueIds(
      z
        .object({
          id: IdSchema,
          tones: Ramp4Schema,
          /**
           * Tissu de rechange, par palette de peau : celui que prend une pièce de ce tissu sur
           * une peau dont il ne se détache pas (tools/author-palettes.test.ts, contraste).
           */
          onSkin: z.record(IdSchema, IdSchema).optional(),
          /**
           * Tissu de rechange des cheveux gris (tâche 2b.9, défaut 18 du perfectionnement) : à
           * partir du cran de gris `from`, celui que prend ce tissu, dont des cheveux gris ou
           * blancs ne se détacheraient pas ; son rechange par peau s'applique ensuite.
           */
          onGrey: z
            .object({ from: z.number().int().min(1).max(GREYING_STEPS), fabric: IdSchema })
            .strict()
            .optional(),
          /**
           * Tissu de rechange des cheveux (tâche 2b.9, défaut 4 du tour 4 du perfectionnement), par
           * allèle des cheveux : celui que prend ce tissu, dont ces cheveux ne se détacheraient pas
           * (le brun sur le cuir) ; le rechange par peau de ce tissu, puis celui des cheveux gris,
           * s'appliquent ensuite.
           */
          onHair: z.record(IdSchema, IdSchema).optional(),
        })
        .strict(),
    ).min(1),
    outfits: uniqueIds(OutfitSchema).min(1).max(MAX_OUTFITS),
    cultureOutfits: z.array(IdSchema).min(1),
  })
  .strict()
  .superRefine((a, context) => {
    const issue = (message: string, path: (string | number)[]) => {
      context.addIssue({ code: 'custom', message, path });
    };
    const outfits = new Set(a.outfits.map((outfit) => outfit.id));
    a.cultureOutfits.forEach((id, index) => {
      if (!outfits.has(id)) issue(`tenue inconnue : ${id}`, ['cultureOutfits', index]);
    });
    a.greying.forEach((step, index) => {
      if (!Object.hasOwn(a.greyRamps, step.ramp)) {
        issue(`rampe de gris inconnue : ${step.ramp}`, ['greying', index, 'ramp']);
      }
      if (new Set(step.ranks).size !== step.ranks.length) {
        issue('des rangs distincts', ['greying', index, 'ranks']);
      }
      // Le portrait grisonne chaque allèle à sa façon, ou aucun : un allèle oublié prendrait sans
      // bruit le grisonnement de la carte.
      if (step.portrait !== undefined) {
        for (const allele of Object.keys(step.portrait)) {
          if (!Object.hasOwn(a.hair, allele)) {
            issue(`allèle inconnu : ${allele}`, ['greying', index, 'portrait', allele]);
          }
        }
        for (const allele of Object.keys(a.hair)) {
          if (!Object.hasOwn(step.portrait, allele)) {
            issue(`allèle sans grisonnement : ${allele}`, ['greying', index, 'portrait']);
          }
        }
      }
      // La rampe propre du portrait : un allèle connu, une rampe de gris connue.
      for (const [allele, ramp] of Object.entries(step.portraitRamps ?? {})) {
        const path = ['greying', index, 'portraitRamps', allele];
        if (!Object.hasOwn(a.hair, allele)) issue(`allèle inconnu : ${allele}`, path);
        if (!Object.hasOwn(a.greyRamps, ramp)) issue(`rampe de gris inconnue : ${ramp}`, path);
      }
    });
    const fabrics = new Map(a.fabrics.map((fabric) => [fabric.id, fabric]));
    const skins = new Set(a.skinPalettes.map((palette) => palette.id));
    a.fabrics.forEach((fabric, index) => {
      for (const [skin, spare] of Object.entries(fabric.onSkin ?? {})) {
        const path = ['fabrics', index, 'onSkin', skin];
        if (!skins.has(skin)) issue(`palette de peau inconnue : ${skin}`, path);
        const replacement = fabrics.get(spare);
        if (replacement === undefined) issue(`tissu inconnu : ${spare}`, path);
        else if (replacement.onSkin !== undefined && Object.hasOwn(replacement.onSkin, skin)) {
          issue(`${spare} se remplace lui-même sur ${skin}`, path);
        }
      }
      if (fabric.onGrey !== undefined) {
        const path = ['fabrics', index, 'onGrey', 'fabric'];
        const replacement = fabrics.get(fabric.onGrey.fabric);
        if (replacement === undefined) issue(`tissu inconnu : ${fabric.onGrey.fabric}`, path);
        else if (replacement.id === fabric.id || replacement.onGrey !== undefined) {
          issue(
            `${fabric.onGrey.fabric} ne peut pas remplacer ${fabric.id} aux cheveux gris`,
            path,
          );
        }
      }
      // Le rechange des cheveux (tour 4) : un allèle connu, un tissu connu, qui ne se remplace
      // pas lui-même pour ces cheveux.
      for (const [allele, spare] of Object.entries(fabric.onHair ?? {})) {
        const path = ['fabrics', index, 'onHair', allele];
        if (!Object.hasOwn(a.hair, allele)) issue(`allèle inconnu : ${allele}`, path);
        const replacement = fabrics.get(spare);
        if (replacement === undefined) issue(`tissu inconnu : ${spare}`, path);
        else if (
          replacement.id === fabric.id ||
          (replacement.onHair !== undefined && Object.hasOwn(replacement.onHair, allele))
        ) {
          issue(`${spare} se remplace lui-même pour les cheveux ${allele}`, path);
        }
      }
    });
    a.outfits.forEach((outfit, index) => {
      for (const body of ['female', 'male', 'child', 'baby'] as const) {
        outfit[body].forEach((piece, at) => {
          if (!fabrics.has(piece.fabric)) {
            issue(`tissu inconnu : ${piece.fabric}`, ['outfits', index, body, at, 'fabric']);
          }
        });
      }
    });
  });

export type Appearance = z.infer<typeof AppearanceSchema>;
