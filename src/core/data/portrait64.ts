/**
 * Portrait64 (tâche 2b.9, ADR 0023) : ce que le compositeur des portraits lit de
 * data/portrait64.json, versé par tools/portrait64-import/import.py depuis AvatarGenerator. Les
 * choix et les gabarits de Portrait64, ses bibliothèques (coiffures, habits, barbes, traits), ses
 * tables de rôles et leurs recettes de couleur, l'ordre de ses calques, et les réglages que son
 * code écrit en dur, transcrits par l'import : le compositeur (src/gen/portrait64/) n'écrit ni
 * nom d'option, ni repère, ni constante de gabarit, ni couleur.
 *
 * Les noms des options sont ceux de Portrait64 (« chauve », « barbe_longue », « bridés ») : les
 * cas de contrôle de Python les emploient tels quels. Ce schéma vérifie chaque renvoi : un calque,
 * une table ou une recette qui n'existe pas, une option qu'aucun choix ne déclare, une ancre hors
 * de sa palette. Que chaque calque n'emploie que les rôles de sa table, l'extension de l'atlas le
 * vérifie au build, une fois les PNG décodés (tools/portrait-atlas.ts).
 *
 * Ce module n'importe que zod : l'extension de Vite qui range l'atlas le charge avec la
 * configuration, dont le chargeur exige l'extension des imports relatifs. D'où son propre schéma
 * de couleur. Son nom le distingue de celui de data/portraits.json, la configuration d'un
 * individu (ADR 0024).
 */
import { z } from 'zod';

/** Une couleur #rrggbb, en minuscules (comme schemas.ts). */
const ColorSchema = z.string().regex(/^#[0-9a-f]{6}$/u, 'couleur #rrggbb');

/** Le côté de la toile de Portrait64, celui de chaque calque. */
export const PORTRAIT64_SIZE = 64;

/**
 * Nombre d'ancres de chaque matière des palettes de Portrait64 (portrait64/palettes.py) : peau
 * (base, ombre, ombre profonde, lumière), cheveux (trois), tissu (comme la peau), contour.
 */
export const MATERIAL_ANCHORS = { skin: 4, hair: 3, cloth: 4, outline: 1 } as const;
export type Material = keyof typeof MATERIAL_ANCHORS;

/** Profondeur la plus grande d'une recette, celle qu'admet Portrait64 (runtime.evaluate_recipe). */
export const MAX_RECIPE_DEPTH = 32;

/** Recette de couleur d'un rôle, sur les ancres des palettes (runtime.evaluate_recipe). */
export type Recipe =
  | { op: 'anchor'; material: Material; slot: number }
  | { op: 'literal'; value: string }
  | { op: 'scale'; factor: number; value: Recipe }
  | { op: 'mix'; amount: number; a: Recipe; b: Recipe };

export const RecipeSchema: z.ZodType<Recipe> = z.lazy(() =>
  z.discriminatedUnion('op', [
    z
      .object({
        op: z.literal('anchor'),
        material: z.enum(['skin', 'hair', 'cloth', 'outline']),
        slot: z.number().int().min(0),
      })
      .strict()
      .refine((anchor) => anchor.slot < MATERIAL_ANCHORS[anchor.material], {
        message: 'ancre hors de sa palette',
        path: ['slot'],
      }),
    z.object({ op: z.literal('literal'), value: ColorSchema }).strict(),
    z.object({ op: z.literal('scale'), factor: z.number().min(0), value: RecipeSchema }).strict(),
    z
      .object({
        op: z.literal('mix'),
        amount: z.number().min(0).max(1),
        a: RecipeSchema,
        b: RecipeSchema,
      })
      .strict(),
  ]),
);

/** Profondeur d'une recette : 1 pour une ancre ou une couleur. */
export function recipeDepth(recipe: Recipe): number {
  switch (recipe.op) {
    case 'anchor':
    case 'literal':
      return 1;
    case 'scale':
      return 1 + recipeDepth(recipe.value);
    case 'mix':
      return 1 + Math.max(recipeDepth(recipe.a), recipeDepth(recipe.b));
  }
}

const IndexSchema = z.number().int().min(0);
const RoleSchema = z.number().int().min(1).max(255);
const PointSchema = z.tuple([z.number(), z.number()]);
const NameSchema = z.string().min(1);
const NamesSchema = z
  .array(NameSchema)
  .min(1)
  .refine((names) => new Set(names).size === names.length, { message: 'des noms distincts' });

/**
 * Une règle de trous du perfectionnement : les trous enclos de `maxSize` pixels au plus qui
 * bordent un groupe de chacune des listes de `needs`, et seulement des groupes de `within`.
 */
const HoleRuleSchema = z
  .object({
    needs: z.array(NamesSchema).min(1),
    within: NamesSchema,
    maxSize: z.number().int().min(1),
  })
  .strict();

/**
 * Table de rôles d'un calque : la recette de chaque rôle, et la couleur d'yeux témoin des
 * calques qui ont un iris (une autre couleur d'yeux ne change que les rôles de l'iris).
 */
const TableSchema = z
  .object({
    eye: z.object({ iris: ColorSchema, dark: ColorSchema }).strict().nullable(),
    /** Couleurs écrites de l'iris et de son reflet bas, d'où se déduit l'iris clair. */
    irisBase: ColorSchema.nullable(),
    irisLight: ColorSchema.nullable(),
    /** Rôle et numéro de sa recette, par rôle croissant. */
    roles: z.array(z.tuple([RoleSchema, IndexSchema])).min(1),
  })
  .strict()
  .refine((table) => table.roles.every(([role], i) => i === 0 || role > table.roles[i - 1][0]), {
    message: 'des rôles distincts, croissants',
    path: ['roles'],
  });

/** Les champs de la configuration que lit le compositeur ; les palettes passent à part. */
const ConfigSchema = z
  .object({
    age: NameSchema,
    sex: NameSchema,
    jaw: NameSchema,
    nose: NameSchema,
    eyes: NameSchema,
    eyebrows: NameSchema,
    mouth: NameSchema,
    ears: NameSchema,
    hairstyle: NameSchema,
    beard: NameSchema,
    wrinkles: NameSchema,
    scar: NameSchema,
    freckles: z.boolean(),
    clothing: NameSchema,
    accessories: z.array(NameSchema),
    seed: z.number().int(),
  })
  .strict();

/** Les choix de la configuration qui prennent une option nommée. */
export const CHOICE_FIELDS = [
  'age',
  'sex',
  'jaw',
  'nose',
  'eyes',
  'eyebrows',
  'mouth',
  'ears',
  'hairstyle',
  'beard',
  'wrinkles',
  'scar',
  'clothing',
] as const;
export type ChoiceField = (typeof CHOICE_FIELDS)[number];

const ChoicesSchema = z
  .object(Object.fromEntries(CHOICE_FIELDS.map((field) => [field, NamesSchema])))
  .strict() as unknown as z.ZodType<Record<ChoiceField, string[]>>;

const PartSchema = z
  .object({ name: NameSchema, group: NameSchema, layer: IndexSchema, table: IndexSchema })
  .strict();

const FeatureSchema = z
  .object({
    layer: IndexSchema,
    table: IndexSchema,
    /** Masque gris des oreilles : ce qu'il couvre s'efface de la tête. */
    clear: IndexSchema.optional(),
  })
  .strict();

/** Cadrage d'un gabarit à la tête réduite (framing.py) : le bébé et le vieux. */
const FrameSchema = z
  .object({
    /** Facteur de la tête, et rangée où tombe le menton réduit. */
    scale: z.number().gt(0).max(1),
    chin: z.number(),
    /** Axes du corps : rangées de la source et rangées du cadrage. */
    body: z
      .object({
        source: z.tuple([z.number(), z.number(), z.number()]),
        target: z.tuple([z.number(), z.number(), z.number()]),
      })
      .strict(),
    /** Base du cou dans la source, et rangée qui borne le sous-peint du col. */
    neck: z.number(),
    underpainting: z.number(),
    /** L'habit refait à la tête réduite au lieu d'être cadré (le bébé). */
    rebuildClothes: z.boolean(),
    /** Accessoires tracés à la taille finale, après le cadrage : le calque de chacun. */
    native: z.record(NameSchema, IndexSchema),
    /**
     * Perfectionnement (ADR 0023, § 4), absent de l'import fidèle : les yeux tracés à la taille
     * finale, un calque par forme (rôles de la table de cette forme), au lieu des yeux réduits par
     * la carte de la tête ; et les cils à la taille finale, posés au coin de chaque forme.
     */
    eyes: z.record(NameSchema, IndexSchema).optional(),
    eyelashes: z.record(NameSchema, IndexSchema).optional(),
    /**
     * Perfectionnement (tour 2), absent de l'import fidèle : les sourcils tracés à la taille
     * finale, un calque par style (le contexte de peau réduit et le poil redessiné, de niveau et
     * à écart égal des yeux natifs), au lieu des sourcils réduits.
     */
    eyebrows: z.record(NameSchema, IndexSchema).optional(),
    /**
     * Perfectionnement (tour 4), absent de l'import fidèle : les bouches tracées à la taille
     * finale, un calque par option (le contexte de peau réduit et le trait redessiné, dans les
     * rôles de la table du calque de bouche qu'elles remplacent), au lieu des bouches réduites.
     */
    mouth: z.record(NameSchema, IndexSchema).optional(),
  })
  .strict();

const RigSchema = z
  .object({
    /** Repères : centres des yeux, bout du nez, bouche, menton, oreilles. */
    eyes: z.tuple([PointSchema, PointSchema]),
    nose: PointSchema,
    mouth: PointSchema,
    chin: z.number().int(),
    ears: z.tuple([PointSchema, PointSchema]),
    /** La configuration que dessinent ses propres calques. */
    defaults: ConfigSchema,
    parts: z.array(PartSchema).min(1),
    /** Traits de la bibliothèque, par choix et par option (le défaut n'y est pas). */
    features: z.record(NameSchema, z.record(NameSchema, FeatureSchema)),
    /** Mâchoire : décalage de la demi-largeur, rangée par rangée, de `start` au menton. */
    jaw: z
      .object({
        start: z.number().int(),
        chin: z.number().int(),
        deltas: z.record(NameSchema, z.array(z.number().int())),
      })
      .strict()
      .refine(
        (jaw) => Object.values(jaw.deltas).every((row) => row.length === jaw.chin - jaw.start + 1),
        { message: 'une valeur par rangée, du début au menton' },
      ),
    /** Demi-largeur des épaules où se posent les mèches longues. */
    shoulderHalf: z.number().positive(),
    /** Habit resserré entre deux abscisses (le bébé), ou tel quel. */
    clothesSqueeze: z
      .object({ from: z.tuple([z.number(), z.number()]), to: z.tuple([z.number(), z.number()]) })
      .strict()
      .nullable(),
    /** Barbes de la bibliothèque ajustées au visage, ou posées telles quelles. */
    beardWarp: z.boolean(),
    /** Groupes de ses calques que remplace toujours le choix de la configuration. */
    cleared: z.array(NameSchema),
    frame: FrameSchema.nullable(),
    /** Tracés cuits : rides, cicatrices, accessoires du cou et de la tête. */
    drawn: z
      .object({
        wrinkles: z.record(NameSchema, IndexSchema),
        scar: z.record(NameSchema, IndexSchema),
        neck: z.record(NameSchema, IndexSchema),
        head: z.record(NameSchema, IndexSchema),
        /**
         * Perfectionnement (tour 2), absent de l'import fidèle : les tracés de la tête propres à
         * une forme d'oreilles, qui remplacent ceux de `head` (les boucles d'oreilles de l'homme
         * aux oreilles « petites », pendues à un lobe plus court).
         */
        headByEars: z.record(NameSchema, z.record(NameSchema, IndexSchema)).optional(),
      })
      .strict(),
    /** Cils, tracés pour un sexe. */
    eyelashes: z.object({ sex: NameSchema, layer: IndexSchema }).strict().nullable(),
  })
  .strict();

const HairSchema = z.discriminatedUnion('fit', [
  /** Aucun cheveu (le crâne nu). */
  z.object({ fit: z.literal('none') }).strict(),
  /** Coiffure ajustée au crâne : en volume, ou rangée par rangée (le ras). */
  z
    .object({
      fit: z.enum(['volume', 'scanline']),
      table: IndexSchema,
      back: IndexSchema,
      front: IndexSchema,
    })
    .strict(),
]);

const OrderStepSchema = z
  .object({
    group: NameSchema,
    /** Seulement quand la coiffure diffère du défaut du gabarit, ou qu'elle est la sienne. */
    if: z.enum(['hairChanged', 'hairKept']).optional(),
    /** Un tracé cuit, rangé dans le groupe de l'étape. */
    drawn: z.enum(['eyelashes', 'details', 'neck', 'head']).optional(),
  })
  .strict();

const SourceSchema = z
  .object({
    title: NameSchema,
    author: NameSchema,
    url: z.url(),
    commit: z.string().regex(/^[0-9a-f]{7,40}$/u),
    python: NameSchema,
    pillow: NameSchema,
    /** SHA-256 de chaque JSON source lu par l'import. */
    files: z.record(NameSchema, z.string().regex(/^[0-9a-f]{64}$/u)),
  })
  .strict();

const SpanSchema = z.tuple([z.number().int(), z.number().int()]);

export const Portrait64Schema = z
  .object({
    /** Le générateur d'origine, crédité dans CREDITS.md (AST-02, ADR 0008). */
    source: SourceSchema,
    size: z.literal(PORTRAIT64_SIZE),
    outline: ColorSchema,
    /** Reflet de l'iris clair d'une table sans tons d'iris écrits. */
    highlight: ColorSchema,
    choices: ChoicesSchema,
    accessories: NamesSchema,
    /** La première règle dont chaque champ vaut l'option donnée choisit le gabarit. */
    select: z
      .array(
        z
          .object({
            rig: NameSchema,
            when: z.partialRecord(z.enum(CHOICE_FIELDS), NameSchema),
          })
          .strict(),
      )
      .min(1),
    /** Contrat des indices de rôles. */
    roles: z
      .object({
        skin: z.array(SpanSchema).min(1),
        glint: RoleSchema,
        eye: z.array(RoleSchema).min(1),
        iris: z.object({ base: RoleSchema, dark: RoleSchema, light: RoleSchema }).strict(),
      })
      .strict(),
    /** Iris clair sans tons écrits : iris × a + reflet × b. */
    irisLight: z.tuple([z.number(), z.number()]),
    groups: z
      .object({
        hair: z.array(NameSchema),
        clothing: z.array(NameSchema),
        features: z.array(NameSchema),
        freckles: NameSchema,
        accessories: z.record(NameSchema, NameSchema),
        headMask: z.array(NameSchema),
        framedHead: z.array(NameSchema),
        framedNeck: z.array(NameSchema),
        garment: z.array(NameSchema),
        coverage: z.array(NameSchema),
        underpaintingBefore: NameSchema,
        collarAfter: NameSchema,
        nativeBefore: NameSchema,
        skull: NameSchema,
        hatCut: z.array(NameSchema),
        /**
         * Perfectionnement, absent de l'import fidèle : un groupe ne pose pas sa peau là où un
         * calque des groupes nommés, déjà posé, a un rôle hors de la peau (l'encre des yeux).
         */
        yieldsTo: z.record(NameSchema, z.array(NameSchema)).optional(),
        /**
         * Perfectionnement (tour 4), absent de l'import fidèle : le groupe du calque des bijoux
         * tracés de la tête (drawnOrder.jewels), posé juste au-dessus des autres tracés de la tête.
         */
        jewels: NameSchema.optional(),
        eyes: NameSchema,
        hairLayers: z.object({ back: NameSchema, front: NameSchema }).strict(),
        clothesLayers: z.object({ body: NameSchema, collar: NameSchema }).strict(),
      })
      .strict(),
    order: z.array(OrderStepSchema).min(1),
    drawnOrder: z
      .object({
        neck: z.array(NameSchema),
        head: z.array(NameSchema),
        /**
         * Perfectionnement (tour 4), absent de l'import fidèle : les bijoux tracés de la tête
         * (boucles, diadème), retirés de `head` et dessinés dans leur propre calque, du groupe
         * groups.jewels.
         */
        jewels: z.array(NameSchema).optional(),
      })
      .strict(),
    details: z
      .object({
        order: z.array(z.enum(['freckles', 'wrinkles', 'scar'])).length(3),
        freckles: z
          .object({
            columns: SpanSchema,
            rows: z.array(z.number().int()).min(1),
            count: z.number().int().min(0),
            deep: z.number().min(0).max(1),
            deepRole: RoleSchema,
            shadeRole: RoleSchema,
          })
          .strict(),
      })
      .strict(),
    hat: z
      .object({
        accessory: NameSchema,
        brim: z.number().int(),
        shadow: z.array(z.tuple([z.number().int(), z.number().min(0).max(1)])),
        shadowSlot: z
          .number()
          .int()
          .min(0)
          .max(MATERIAL_ANCHORS.skin - 1),
        hairCut: z.number().int(),
      })
      .strict(),
    jawCore: z.number().min(0),
    hairFit: z
      .object({
        rows: z.tuple([z.number(), z.number(), z.number(), z.number()]),
        columns: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
        skull: z.number(),
        templeTop: z.number(),
        templeBottom: z.number(),
        templeMargin: z.number(),
        blend: z.number(),
        scanline: z
          .object({
            layer: IndexSchema,
            rows: SpanSchema,
            /** Rangée lue : round(source[0] + (y − rows[0]) × source[1] / source[2]). */
            source: z.tuple([z.number(), z.number(), z.number().positive()]),
            columns: SpanSchema,
          })
          .strict(),
      })
      .strict(),
    clothesFit: z.object({ neckline: z.number() }).strict(),
    beardFit: z
      .object({
        rows: z.tuple([z.number(), z.number(), z.number(), z.number(), z.number()]),
        eyes: z.tuple([z.number(), z.number()]),
      })
      .strict(),
    glints: z
      .object({ existing: z.number().int().min(0), search: z.number().int().min(0) })
      .strict(),
    underpainting: z
      .object({
        above: z.number().int(),
        end: z.number().int(),
        columns: SpanSchema,
        width: z.number(),
        minHalf: z.number(),
        fallbackHalf: z.number(),
        skinRows: z.number(),
        shade: z.number(),
        lightFrom: z.number(),
        mix: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]),
        slots: z
          .object({
            shade: z
              .number()
              .int()
              .min(0)
              .max(MATERIAL_ANCHORS.skin - 1),
            base: z
              .number()
              .int()
              .min(0)
              .max(MATERIAL_ANCHORS.skin - 1),
            light: z
              .number()
              .int()
              .min(0)
              .max(MATERIAL_ANCHORS.skin - 1),
            lining: z
              .number()
              .int()
              .min(0)
              .max(MATERIAL_ANCHORS.cloth - 1),
          })
          .strict(),
      })
      .strict(),
    /**
     * Perfectionnement (ADR 0023, § 4), absent de l'import fidèle : les trous enclos des raccords,
     * de `maxSize` pixels au plus, qui bordent au moins un groupe de `face` et seulement des
     * groupes de `face` ou de `hair`, se bouchent du rôle `role` de la table du crâne.
     */
    /**
     * Perfectionnement, absent de l'import fidèle : l'encre (rôles hors de la peau) des calques
     * de `groups` se repose au-dessus des calques de `over` (la mèche avant), là où elle serait
     * visible sans eux.
     */
    eyesOverHair: z.object({ groups: NamesSchema, over: NamesSchema }).strict().optional(),
    /**
     * Perfectionnement, absent de l'import fidèle : les fragments de cheveux détachés de la masse
     * (composantes visibles à huit voisins de `hair`, que les groupes de `joins` relient), retirés
     * une fois tout posé : ceux de moins de `minSize` pixels ; ceux d'une coiffure de la
     * bibliothèque tout entiers sous la ligne des yeux, de `belowEyes.maxSize` pixels au plus (un
     * pan de cheveux longs que l'oreille sépare de la masse reste) ; ceux de la coiffure du gabarit
     * tout entiers sous la bouche, de `foreignClothes.maxSize` pixels au plus, quand l'habit n'est
     * pas celui du gabarit. Le ras, ajusté rangée par rangée, n'est pas nettoyé. Les composantes se
     * comptent sans les calques des groupes de `ignore` (tour 3 : les accessoires, qu'une boucle
     * d'oreille ne coupe plus une mèche qui passe derrière elle).
     */
    hairCleanup: z
      .object({
        hair: NamesSchema,
        joins: z.array(NameSchema),
        ignore: z.array(NameSchema).optional(),
        minSize: z.number().int().min(1),
        belowEyes: z.object({ maxSize: z.number().int().min(1) }).strict(),
        foreignClothes: z.object({ maxSize: z.number().int().min(1) }).strict(),
      })
      .strict()
      .optional(),
    /**
     * Perfectionnement (tour 3), absent de l'import fidèle : un pixel visible d'un calque de
     * `groups` (l'oreille, le cou) dont les huit voisins sont des cheveux visibles (calques de
     * `hair`) prend la couleur la plus fréquente de ses voisins, posée dans le dernier calque des
     * cheveux : la peau de l'oreille passait, seule, entre les boucles du bébé.
     */
    skinInHair: z.object({ groups: NamesSchema, hair: NamesSchema }).strict().optional(),
    /**
     * Perfectionnement (tour 4), absent de l'import fidèle : le contour d'abord. Au cadrage du bébé
     * et du vieux, le pixel du bord d'un calque des groupes de `groups` (les cheveux), au sommet ou à
     * un flanc, prend le contour (rôle `role`) que la carte de la tête a sauté entre lui et le fond.
     */
    contourFirst: z.object({ groups: NamesSchema, role: RoleSchema }).strict().optional(),
    /**
     * Perfectionnement, absent de l'import fidèle : les calques des groupes de `groups` (moustache,
     * favoris) rognés à la silhouette des groupes de `within` (tête, oreilles) déjà posés, élargie de
     * `grow` pixels.
     */
    beardClip: z
      .object({
        groups: NamesSchema,
        within: NamesSchema,
        grow: z.number().int().min(0),
      })
      .strict()
      .optional(),
    /**
     * Perfectionnement (tour 2), absent de l'import fidèle : chez les gabarits dont la barbe est
     * ajustée au visage (`beardWarp`), les pixels de peau des calques de `groups` (la barbe pleine)
     * qu'aucun calque ne porte dessous et qui touchent le fond extérieur (quatre voisins) s'ôtent,
     * puis les pixels de contour (rôle `contour`) voisins qui ne bordent plus aucun autre pixel de
     * la barbe : la barbe
     * longue, dessinée pour le vieux, faisait des bosses de peau sur le fond à côté des joues de
     * l'homme.
     */
    beardSkinClip: z.object({ groups: NamesSchema, contour: RoleSchema }).strict().optional(),
    /**
     * Perfectionnement, absent de l'import fidèle : les tracés cuits nommés (le diadème) rognés à
     * la silhouette des groupes donnés, déjà posés.
     */
    drawnClip: z.record(NameSchema, NamesSchema).optional(),
    holeFill: z
      .object({
        face: NamesSchema,
        hair: NamesSchema,
        maxSize: z.number().int().min(1),
        role: RoleSchema,
        /**
         * Perfectionnement (tour 3) : les trous se cherchent sans les calques de ces groupes (les
         * accessoires), et le bouchage ne se peint jamais sur eux : un trou que bordait une boucle
         * d'oreille restait ouvert.
         */
        ignore: z.array(NameSchema).optional(),
        /**
         * Perfectionnement (tours 2 et 3) : les trous du menton, de `maxSize` pixels au plus, qui
         * bordent un groupe de chacune des listes de `needs` et seulement des groupes de `within`,
         * se bouchent du même rôle, règle par règle : la mâchoire « pointu » resserrait la tête
         * au-dessus d'un cou (tour 2) ou d'une capuche (tour 3) qui ne la suivait pas, et le fond
         * se voyait sous le menton.
         */
        chin: z.array(HoleRuleSchema).min(1).optional(),
        /**
         * Perfectionnement (tour 3) : les jours enclos dans l'habit, de `maxSize` pixels au plus,
         * qui bordent un groupe de chacune des listes de `needs` et seulement des groupes de
         * `within`, se bouchent du rôle `role` de la table du calque du groupe `group` (l'ombre du
         * tissu) : le fond se voyait à travers la capuche et la robe.
         */
        clothes: HoleRuleSchema.extend({ group: NameSchema, role: RoleSchema }).strict().optional(),
        /**
         * Perfectionnement (tour 5) : les trous des raccords de la barbe à travers l'habit. Les
         * trous enclos que l'on trouve sans les calques des groupes de `groups` (l'habit, posé sous
         * la tête), de `maxSize` pixels au plus, qui bordent un groupe de chacune des listes de
         * `needs` et seulement des groupes de `within`, se bouchent du même rôle là où l'habit s'y
         * montre : chez l'homme à moustache en capuche, le tissu se voyait dans la barbe, en
         * (40, 38), où la tunique laisse un trou bouché de peau.
         */
        seeThrough: HoleRuleSchema.extend({ groups: NamesSchema }).strict().optional(),
      })
      .strict()
      .optional(),
    /** Chaque calque, sous assets/portraits/, et la SHA-256 de son fichier. */
    layers: z
      .array(
        z
          .object({
            file: z.string().regex(/^(?:portrait64|drawn|retouched)\/[\w./-]+\.png$/u),
            sha256: z.string().regex(/^[0-9a-f]{64}$/u),
          })
          .strict()
          .refine((layer) => !layer.file.split('/').includes('..'), { message: 'chemin sorti' }),
      )
      .min(1),
    tables: z.array(TableSchema).min(1),
    drawnTable: IndexSchema,
    recipes: z.array(RecipeSchema).min(1),
    hair: z.record(NameSchema, HairSchema),
    clothes: z.record(
      NameSchema,
      z.object({ table: IndexSchema, body: IndexSchema, collar: IndexSchema }).strict(),
    ),
    beards: z.record(
      NameSchema,
      z
        .object({
          table: IndexSchema,
          /** Pointe de la barbe, en rangées sous le menton. */
          tip: z.number(),
          layers: z.array(z.tuple([NameSchema, IndexSchema])).min(1),
        })
        .strict(),
    ),
    rigs: z.record(NameSchema, RigSchema),
  })
  .strict()
  .superRefine((data, context) => {
    const issue = (path: (string | number)[], message: string) => {
      context.addIssue({ code: 'custom', path, message });
    };
    const layer = (path: (string | number)[], index: number) => {
      if (index >= data.layers.length) issue(path, `calque ${String(index)} absent`);
    };
    const table = (path: (string | number)[], index: number) => {
      if (index >= data.tables.length) issue(path, `table ${String(index)} absente`);
    };
    const option = (path: (string | number)[], field: ChoiceField, value: string) => {
      if (!data.choices[field].includes(value)) issue(path, `option inconnue : ${field} ${value}`);
    };
    const accessory = (path: (string | number)[], name: string) => {
      if (!data.accessories.includes(name)) issue(path, `accessoire inconnu : ${name}`);
    };
    data.tables.forEach((entry, t) => {
      entry.roles.forEach(([, recipe], r) => {
        if (recipe >= data.recipes.length) {
          issue(['tables', t, 'roles', r], `recette ${String(recipe)} absente`);
        }
      });
    });
    data.recipes.forEach((recipe, r) => {
      if (recipeDepth(recipe) > MAX_RECIPE_DEPTH) issue(['recipes', r], 'recette trop profonde');
    });
    table(['drawnTable'], data.drawnTable);
    layer(['hairFit', 'scanline', 'layer'], data.hairFit.scanline.layer);
    if (new Set(data.details.order).size !== 3) issue(['details', 'order'], 'trois détails');
    accessory(['hat', 'accessory'], data.hat.accessory);
    const jewels = data.drawnOrder.jewels ?? [];
    for (const name of [...data.drawnOrder.neck, ...data.drawnOrder.head, ...jewels]) {
      accessory(['drawnOrder'], name);
    }
    // Les bijoux de la tête (tour 4) : leur groupe nommé, aucun tracé dessiné deux fois.
    if ((data.drawnOrder.jewels === undefined) !== (data.groups.jewels === undefined)) {
      issue(
        ['drawnOrder', 'jewels'],
        'les bijoux de la tête vont avec leur groupe (groups.jewels)',
      );
    }
    for (const name of jewels) {
      if (data.drawnOrder.head.includes(name)) {
        issue(['drawnOrder', 'jewels'], `tracé à la fois bijou et tête : ${name}`);
      }
    }
    for (const name of Object.keys(data.groups.accessories)) accessory(['groups'], name);
    for (const name of Object.keys(data.drawnClip ?? {})) accessory(['drawnClip'], name);
    data.select.forEach((rule, i) => {
      if (!(rule.rig in data.rigs)) issue(['select', i, 'rig'], `gabarit inconnu : ${rule.rig}`);
      for (const [field, value] of Object.entries(rule.when)) {
        option(['select', i, 'when', field], field as ChoiceField, value);
      }
    });
    const last = data.select.at(-1);
    if (last !== undefined && Object.keys(last.when).length > 0) {
      issue(['select'], 'la dernière règle choisit le gabarit sans condition');
    }
    // Chaque coiffure, chaque habit a son entrée ; une barbe sans entrée n'a pas de calques.
    for (const style of data.choices.hairstyle) {
      if (!(style in data.hair)) issue(['hair'], `coiffure sans entrée : ${style}`);
    }
    for (const style of data.choices.clothing) {
      if (!(style in data.clothes)) issue(['clothes'], `habit sans entrée : ${style}`);
    }
    for (const [style, entry] of Object.entries(data.hair)) {
      option(['hair', style], 'hairstyle', style);
      if (entry.fit !== 'none') {
        table(['hair', style, 'table'], entry.table);
        layer(['hair', style, 'back'], entry.back);
        layer(['hair', style, 'front'], entry.front);
        // Le rôle du contour d'abord (perfectionnement, tour 4) existe dans la table de la coiffure.
        const contour = data.contourFirst?.role;
        const roles = data.tables.at(entry.table)?.roles;
        if (contour !== undefined && roles?.some(([known]) => known === contour) !== true) {
          issue(['contourFirst', 'role'], `rôle ${String(contour)} absent de la coiffure ${style}`);
        }
      }
    }
    for (const [style, entry] of Object.entries(data.clothes)) {
      option(['clothes', style], 'clothing', style);
      table(['clothes', style, 'table'], entry.table);
      layer(['clothes', style, 'body'], entry.body);
      layer(['clothes', style, 'collar'], entry.collar);
      // Le rôle des jours de l'habit (perfectionnement, tour 3) existe dans la table de l'habit.
      const clothes = data.holeFill?.clothes;
      const roles = data.tables.at(entry.table)?.roles;
      if (clothes !== undefined && roles?.some(([known]) => known === clothes.role) !== true) {
        issue(['holeFill', 'clothes', 'role'], `rôle ${String(clothes.role)} absent de ${style}`);
      }
    }
    for (const [beard, entry] of Object.entries(data.beards)) {
      option(['beards', beard], 'beard', beard);
      table(['beards', beard, 'table'], entry.table);
      entry.layers.forEach(([, index], i) => {
        layer(['beards', beard, 'layers', i], index);
      });
    }
    for (const [name, rig] of Object.entries(data.rigs)) {
      const at = (...path: (string | number)[]) => ['rigs', name, ...path];
      for (const field of CHOICE_FIELDS) option(at('defaults', field), field, rig.defaults[field]);
      for (const item of rig.defaults.accessories) accessory(at('defaults', 'accessories'), item);
      rig.parts.forEach((part, i) => {
        layer(at('parts', i, 'layer'), part.layer);
        table(at('parts', i, 'table'), part.table);
      });
      for (const [category, values] of Object.entries(rig.features)) {
        if (!data.groups.features.includes(category)) {
          issue(at('features', category), `choix sans bibliothèque : ${category}`);
          continue;
        }
        for (const [value, feature] of Object.entries(values)) {
          option(at('features', category, value), category as ChoiceField, value);
          layer(at('features', category, value, 'layer'), feature.layer);
          table(at('features', category, value, 'table'), feature.table);
          if (feature.clear !== undefined) layer(at('features', category, value), feature.clear);
        }
      }
      for (const shape of data.choices.jaw) {
        if (!(shape in rig.jaw.deltas))
          issue(at('jaw', 'deltas'), `mâchoire sans décalages : ${shape}`);
      }
      const drawn: ['wrinkles' | 'scar' | 'neck' | 'head', ChoiceField | null][] = [
        ['wrinkles', 'wrinkles'],
        ['scar', 'scar'],
        ['neck', null],
        ['head', null],
      ];
      for (const [kind, field] of drawn) {
        for (const [key, index] of Object.entries(rig.drawn[kind])) {
          if (field === null) accessory(at('drawn', kind, key), key);
          else option(at('drawn', kind, key), field, key);
          layer(at('drawn', kind, key), index);
        }
      }
      for (const [ears, items] of Object.entries(rig.drawn.headByEars ?? {})) {
        option(at('drawn', 'headByEars', ears), 'ears', ears);
        for (const [key, index] of Object.entries(items)) {
          accessory(at('drawn', 'headByEars', ears, key), key);
          layer(at('drawn', 'headByEars', ears, key), index);
        }
      }
      if (rig.eyelashes !== null) {
        option(at('eyelashes', 'sex'), 'sex', rig.eyelashes.sex);
        layer(at('eyelashes', 'layer'), rig.eyelashes.layer);
      }
      if (rig.frame !== null) {
        for (const [item, index] of Object.entries(rig.frame.native)) {
          accessory(at('frame', 'native', item), item);
          layer(at('frame', 'native', item), index);
        }
        for (const [shape, index] of Object.entries(rig.frame.eyes ?? {})) {
          option(at('frame', 'eyes', shape), 'eyes', shape);
          layer(at('frame', 'eyes', shape), index);
        }
        for (const [shape, index] of Object.entries(rig.frame.eyelashes ?? {})) {
          option(at('frame', 'eyelashes', shape), 'eyes', shape);
          layer(at('frame', 'eyelashes', shape), index);
        }
        for (const [style, index] of Object.entries(rig.frame.eyebrows ?? {})) {
          option(at('frame', 'eyebrows', style), 'eyebrows', style);
          layer(at('frame', 'eyebrows', style), index);
        }
        for (const [shape, index] of Object.entries(rig.frame.mouth ?? {})) {
          option(at('frame', 'mouth', shape), 'mouth', shape);
          layer(at('frame', 'mouth', shape), index);
        }
      }
      // Le rôle qui bouche les trous existe dans la table du crâne de chaque gabarit, celui des
      // jours de l'habit dans la table de son calque.
      if (data.holeFill !== undefined) {
        const role = data.holeFill.role;
        const skull = rig.parts.find((part) => part.group === data.groups.skull);
        const roles = skull === undefined ? undefined : data.tables.at(skull.table)?.roles;
        if (roles?.some(([known]) => known === role) !== true) {
          issue(['holeFill', 'role'], `rôle ${String(role)} absent du crâne de ${name}`);
        }
        const clothes = data.holeFill.clothes;
        const garments =
          clothes === undefined ? [] : rig.parts.filter((part) => part.group === clothes.group);
        for (const part of garments) {
          const own = data.tables.at(part.table)?.roles;
          if (own?.some(([known]) => known === clothes?.role) !== true) {
            issue(
              ['holeFill', 'clothes', 'role'],
              `rôle ${String(clothes?.role)} absent de l'habit de ${name}`,
            );
          }
        }
      }
    }
  });

export type Portrait64Data = z.infer<typeof Portrait64Schema>;
export type Portrait64Rig = Portrait64Data['rigs'][string];
export type Portrait64Table = Portrait64Data['tables'][number];
