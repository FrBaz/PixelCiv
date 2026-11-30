/**
 * Ce que le portrait d'un individu prend de lui (tâche 2b.9, ADR 0024 ; REN-07, REN-09) : sa
 * configuration de Portrait64, déduite de sa fiche par src/gen/portrait64/config.ts, et ses
 * palettes, celles de la carte (src/render/looks.ts) : la palette de peau de son code de teint,
 * les tons des cheveux de son allèle au cran de gris de la carte, le premier tissu de la tenue de
 * sa culture tel qu'il le porte, rechange compris, et les yeux de son allèle (data/appearance.json,
 * eyes, les palettes de l'auteur). Le même individu a ainsi, sur la carte et dans sa fiche, le
 * même teint, les mêmes cheveux et le même tissu.
 *
 * Les rampes du jeu vont de la lumière à l'ombre profonde ; Portrait64 range ses ancres base,
 * ombre, ombre profonde, lumière, et ses cheveux en trois tons (lumière, base, ombre) : les rampes
 * se réordonnent ici, sans qu'aucune couleur soit calculée. Les couleurs que crée Portrait64
 * (rampes des recettes, iris clair, ombre du chapeau, sous-peint du col) naissent de ces ancres,
 * dans le compositeur.
 */
import type { Appearance, BodyKind, Genetics, LocusRole, Ramp4, Species } from '../core/data';
import { geneRoles } from '../core/data/people';
import type { Portraits } from '../core/data/portraits';
import type { PersonView } from '../core/protocol';
import { portraitConfig } from '../gen/portrait64/config';
import type { Portrait64Config, Portrait64Palettes } from '../gen/portrait64/types';
import { parseColor } from './bake';
import {
  cultureOutfit,
  hairTones,
  outfitPieces,
  skinCode,
  skinPaletteOf,
  skinTones,
  wornFabric,
} from './looks';

/** Le rang que la simulation donne au meneur d'un groupe ; data/portraits.json dit son signe. */
export const LEADER_RANK = 'leader';

/** Les données que lit le portrait d'un individu. */
export interface PortraitContent {
  readonly species: readonly Species[];
  readonly genetics: Genetics;
  readonly appearance: Appearance;
  readonly portraits: Portraits;
}

/**
 * Les palettes d'un portrait par leurs identifiants dans les données : avec la configuration,
 * elles disent tout le portrait. La clé du cache (src/render/portraits.ts) prend leurs couleurs.
 */
export interface PortraitTones {
  /** Palette de peau (skinPalettes). */
  readonly skin: string;
  /** Allèle des cheveux, et cran de gris (0 à GREY_LEVELS − 1). */
  readonly hair: string;
  readonly grey: number;
  /** Tissu porté : le premier de la tenue, ou son tissu de rechange sur cette peau. */
  readonly fabric: string;
  /** Allèle des yeux (eyes). */
  readonly eyes: string;
}

/** Le portrait d'un individu, avant sa composition. */
export interface PortraitLook {
  readonly config: Portrait64Config;
  readonly tones: PortraitTones;
  readonly palettes: Portrait64Palettes;
}

/** Une rampe du jeu (lumière, base, ombre, ombre profonde) dans l'ordre des ancres de Portrait64. */
export function anchorsOfRamp(ramp: Ramp4): Portrait64Palettes['skin'] {
  return [ramp[1], ramp[2], ramp[3], ramp[0]].map(parseColor);
}

/** La sorte de corps dont la tenue habille l'individu. */
function bodyOf(person: PersonView): BodyKind {
  if (person.stage === 'baby' || person.stage === 'child') return person.stage;
  return person.sex === 0 ? 'female' : 'male';
}

/** Les palettes de Portrait64 de tons donnés par leurs identifiants ; undefined s'il en manque. */
export function portraitPalettes(
  appearance: Appearance,
  tones: PortraitTones,
): Portrait64Palettes | undefined {
  const skin = appearance.skinPalettes.find((palette) => palette.id === tones.skin)?.tones;
  const hair = hairTones(appearance, tones.hair, tones.grey, true);
  const cloth = appearance.fabrics.find((fabric) => fabric.id === tones.fabric)?.tones;
  const eyes = Object.hasOwn(appearance.eyes, tones.eyes) ? appearance.eyes[tones.eyes] : undefined;
  if (skin === undefined || hair === undefined || cloth === undefined || eyes === undefined) {
    return undefined;
  }
  return {
    skin: anchorsOfRamp(skin),
    // Les trois tons des cheveux de Portrait64 : lumière, base, ombre ; au premier cran de gris,
    // la lumière seule grise, d'un gris choisi par allèle (greying.portrait), pris dans la rampe
    // cendrée pour le noir et le brun (greying.portraitRamps), quand la carte grise aussi la base.
    hair: hair.slice(0, 3).map(parseColor),
    cloth: anchorsOfRamp(cloth),
    eye: { iris: parseColor(eyes[0]), dark: parseColor(eyes[1]) },
  };
}

/**
 * Le portrait d'un individu tel que sa fiche le décrit : sa configuration, ses tons et ses
 * palettes. Undefined si son espèce, l'un de ses allèles dessinés ou son teint manquent aux
 * données, ce que la relecture d'une sauvegarde empêche.
 */
export function portraitLook(
  person: PersonView,
  content: PortraitContent,
): PortraitLook | undefined {
  const { genetics, appearance } = content;
  const species = content.species.find((entry) => entry.id === person.species);
  if (species === undefined) return undefined;
  const roles = geneRoles(genetics);
  // L'allèle exprimé du locus qui tient chaque rôle, d'après la fiche.
  const genes: Partial<Record<LocusRole, string>> = {};
  for (const [role, index] of Object.entries(roles.loci) as [LocusRole, number][]) {
    const locus = genetics.loci.at(index);
    const allele = person.loci.find((entry) => entry.locus === locus?.id)?.allele;
    if (allele !== undefined) genes[role] = allele;
  }
  const skinTrait = genetics.traits.at(roles.traits.skin)?.id;
  const skinValue = person.traits.find((entry) => entry.trait === skinTrait)?.value;
  if (skinValue === undefined || genes.hair === undefined || genes.eyes === undefined) {
    return undefined;
  }
  const palette = skinPaletteOf(appearance, skinCode(skinValue));
  const skin = appearance.skinPalettes.at(palette)?.id;
  const outfitIndex = cultureOutfit(appearance, person.culture);
  const outfit = appearance.outfits.at(outfitIndex)?.id;
  const fabric = outfitPieces(appearance, outfitIndex, bodyOf(person)).at(0)?.fabric;
  if (skin === undefined || outfit === undefined || fabric === undefined) return undefined;
  if (skinTones(appearance, palette) === undefined) return undefined;
  const tones: PortraitTones = {
    skin,
    hair: genes.hair,
    grey: person.grey,
    fabric: wornFabric(appearance, fabric, palette, person.grey, genes.hair),
    eyes: genes.eyes,
  };
  const palettes = portraitPalettes(appearance, tones);
  if (palettes === undefined) return undefined;
  try {
    const config = portraitConfig(
      {
        sex: person.sex,
        age: person.age,
        stage: person.stage,
        genome: person.genome,
        genes,
        outfit,
        skin,
        ranks: person.leads ? [LEADER_RANK] : [],
      },
      content.portraits,
      species.ages,
    );
    return { config, tones, palettes };
  } catch {
    // Un allèle sans option : des données qu'une sauvegarde d'une autre version décrirait.
    return undefined;
  }
}
