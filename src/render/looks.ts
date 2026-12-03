/**
 * Tons d'un individu (tâche 2b.5, ADR 0016 ; REN-09) : sa palette de peau, ses cheveux au cran
 * de leur grisonnement, sa tenue et ses tissus, tirés des palettes de l'auteur que range
 * data/appearance.json. La carte (src/render/humans.ts) et le portrait (src/render/portraitLooks.ts,
 * depuis 2b.9 celui de Portrait64) les prennent ici, pour s'accorder : même palette de peau au
 * même code de teint, mêmes cheveux, même premier tissu porté. Aucune couleur n'est calculée ici :
 * chaque ton est un ton des données.
 */
import type { Appearance, BodyKind, Piece, Ramp4 } from '../core/data';
import { GREY_LEVELS } from '../core/visual';

export { skinCode } from '../core/visual';

/** Palette de peau d'un code de teint (0 à 15) : la première dont `upTo` l'atteint. */
export function skinPaletteOf(appearance: Appearance, skin: number): number {
  const index = appearance.skinPalettes.findIndex((palette) => skin <= palette.upTo);
  return index < 0 ? appearance.skinPalettes.length - 1 : index;
}

/** Les quatre tons d'une palette de peau, par rang. */
export function skinTones(appearance: Appearance, palette: number): Ramp4 | undefined {
  return appearance.skinPalettes.at(palette)?.tones;
}

/**
 * Tons des cheveux de l'allèle `allele` au cran de gris `grey` (0 à GREY_LEVELS − 1), un par
 * rang, de la lumière à l'ombre profonde : la rampe de l'allèle a trois tons, l'ombre profonde
 * prend le dernier ; chaque cran de data/appearance.json (greying) remplace ses rangs par ceux
 * d'une rampe de gris. Le portrait (`portrait`) prend, au cran qui le dit, son grisonnement
 * propre : pour l'allèle, le ton de gris de chaque rang grisé (au premier cran, la lumière seule,
 * du gris le plus sombre qui reste plus clair que la base de l'allèle), pris dans sa rampe propre
 * s'il en a une (portraitRamps : le gris cendré du lin pour le noir et le brun, que le gris beige
 * de l'auteur faisait paraître kaki). Undefined pour un allèle sans tons, ce que checkContent
 * empêche.
 */
export function hairTones(
  appearance: Appearance,
  allele: string,
  grey: number,
  portrait = false,
): readonly string[] | undefined {
  if (!Object.hasOwn(appearance.hair, allele)) return undefined;
  const ramp = appearance.hair[allele];
  const tones = [0, 1, 2, 3].map((rank) => ramp[Math.min(rank, 2)] ?? ramp[2]);
  const step = appearance.greying.at(Math.min(grey, GREY_LEVELS - 1) - 1);
  if (grey <= 0 || step === undefined || !Object.hasOwn(appearance.greyRamps, step.ramp)) {
    return tones;
  }
  const greys = appearance.greyRamps[step.ramp];
  // Le portrait grise ses propres rangs s'ils sont donnés (portrait), d'un ton choisi par allèle,
  // pris dans la rampe propre de l'allèle s'il en a une (portraitRamps) ; la carte, les siens,
  // rang pour rang.
  const own =
    portrait && step.portrait !== undefined && Object.hasOwn(step.portrait, allele)
      ? step.portrait[allele]
      : undefined;
  if (own !== undefined) {
    const ramp =
      step.portraitRamps !== undefined && Object.hasOwn(step.portraitRamps, allele)
        ? step.portraitRamps[allele]
        : undefined;
    const from =
      ramp !== undefined && Object.hasOwn(appearance.greyRamps, ramp)
        ? appearance.greyRamps[ramp]
        : greys;
    for (const [rank, tone] of Object.entries(own)) tones[Number(rank)] = from[tone] ?? from[2];
    return tones;
  }
  for (const rank of step.ranks) tones[rank] = greys[Math.min(rank, 2)] ?? greys[2];
  return tones;
}

/** Tenue d'une culture : les cultures embryonnaires prennent à tour de rôle celles des données. */
export function cultureOutfit(appearance: Appearance, culture: number): number {
  const ids = appearance.cultureOutfits;
  const id = ids[(Math.max(1, culture) - 1) % ids.length];
  return Math.max(
    0,
    appearance.outfits.findIndex((outfit) => outfit.id === id),
  );
}

/** Les pièces d'une tenue pour une sorte de corps. */
export function outfitPieces(
  appearance: Appearance,
  outfit: number,
  body: BodyKind,
): readonly Piece[] {
  return appearance.outfits.at(outfit)?.[body] ?? [];
}

/** Le tissu de rechange de `fabric` sur la peau `skin` (onSkin), ou lui-même. */
function onSkin(appearance: Appearance, fabric: string, skin: string): string {
  const entry = appearance.fabrics.find((candidate) => candidate.id === fabric);
  const spare =
    entry?.onSkin !== undefined && Object.hasOwn(entry.onSkin, skin)
      ? entry.onSkin[skin]
      : undefined;
  return spare !== undefined && appearance.fabrics.some((candidate) => candidate.id === spare)
    ? spare
    : fabric;
}

/**
 * Les cheveux montrent-ils encore un ton de leur allèle au cran de gris `grey` ? Oui sans gris, et
 * tant que le grisonnement de ce cran (greying) laisse un rang des cheveux à l'allèle.
 */
function alleleShows(appearance: Appearance, grey: number): boolean {
  if (grey <= 0) return true;
  const step = appearance.greying.at(Math.min(grey, GREY_LEVELS - 1) - 1);
  return step === undefined || [0, 1, 2, 3].some((rank) => !step.ranks.includes(rank));
}

/**
 * Le tissu que porte vraiment, sur la palette de peau `palette`, au cran de gris `grey` et aux
 * cheveux de l'allèle `hair`, qui porte le tissu `fabric` : lui-même, ou son tissu de rechange sur
 * cette peau (onSkin), dont il ne se détacherait pas ; puis, si ce tissu a un rechange pour ces
 * cheveux (onHair, tour 4 du perfectionnement de 2b.9) et qu'ils en montrent encore un ton
 * (alleleShows), celui-ci, à son tour remplacé sur cette peau ; enfin, si le tissu a un rechange
 * pour les cheveux gris (onGrey) et que le cran l'atteint, celui-ci, à son tour remplacé sur cette
 * peau.
 */
export function wornFabric(
  appearance: Appearance,
  fabric: string,
  palette: number,
  grey = 0,
  hair?: string,
): string {
  const skin = appearance.skinPalettes.at(palette)?.id ?? '';
  let worn = onSkin(appearance, fabric, skin);
  const forHair = appearance.fabrics.find((candidate) => candidate.id === worn)?.onHair;
  const spare =
    hair !== undefined &&
    forHair !== undefined &&
    Object.hasOwn(forHair, hair) &&
    alleleShows(appearance, grey)
      ? forHair[hair]
      : undefined;
  if (spare !== undefined && appearance.fabrics.some((candidate) => candidate.id === spare)) {
    worn = onSkin(appearance, spare, skin);
  }
  const rule = appearance.fabrics.find((candidate) => candidate.id === worn)?.onGrey;
  if (rule === undefined || grey < rule.from) return worn;
  if (!appearance.fabrics.some((candidate) => candidate.id === rule.fabric)) return worn;
  return onSkin(appearance, rule.fabric, skin);
}

/**
 * Les tons d'un tissu sur la palette de peau `palette`, au cran de gris `grey` et aux cheveux de
 * l'allèle `hair` : ceux du tissu porté (wornFabric).
 */
export function fabricTones(
  appearance: Appearance,
  fabric: string,
  palette: number,
  grey = 0,
  hair?: string,
): Ramp4 | undefined {
  const worn = wornFabric(appearance, fabric, palette, grey, hair);
  return appearance.fabrics.find((candidate) => candidate.id === worn)?.tones;
}

/**
 * Le tissu qui porte la couleur d'une tenue : celui de sa première pièce, pour une femme, sur la
 * palette de peau `palette` (sans les rechanges des cheveux), ou tel quel sans palette. La
 * bannière d'un groupe le prend, tel que le porte le plus grand nombre de ses membres
 * (bannerFabric) ; le portrait prend le premier tissu de la tenue de son corps, tel qu'il le porte
 * (src/render/portraitLooks.ts).
 */
export function outfitColor(
  appearance: Appearance,
  outfit: number,
  body: BodyKind,
  palette?: number,
): Ramp4 | undefined {
  const fabric = outfitPieces(appearance, outfit, body).at(0)?.fabric;
  if (fabric === undefined) return undefined;
  if (palette === undefined) return appearance.fabrics.find((entry) => entry.id === fabric)?.tones;
  return fabricTones(appearance, fabric, palette);
}

/** Un membre d'un groupe, tel que le compte sa bannière : son code de teint, ses cheveux. */
export interface BannerMember {
  /** Code de teint, de 0 à 15. */
  readonly skin: number;
  /** Allèle exprimé des cheveux, s'il est connu. */
  readonly hair?: string;
}

/**
 * Le tissu de la bannière d'un groupe de la culture `culture`, de membres `members` : le premier
 * tissu de sa tenue (outfitColor), tel que le porte chacun sur sa palette de peau et à ses
 * cheveux, rechanges compris (wornFabric) ; celui que porte le plus grand nombre. À égalité, et
 * sans membre, celui de la culture. La couleur de loin est ainsi celle que porte de près le plus
 * grand nombre (ADR 0016, § 3). Le rechange des cheveux gris n'y entre pas : la bannière d'un
 * groupe ne change pas de couleur à mesure que ses membres vieillissent.
 */
export function bannerFabric(
  appearance: Appearance,
  culture: number,
  members: Iterable<BannerMember>,
): string {
  const fabric =
    outfitPieces(appearance, cultureOutfit(appearance, culture), 'female').at(0)?.fabric ?? '';
  const counts = new Map<string, number>([[fabric, 0]]);
  for (const { skin, hair } of members) {
    const worn = wornFabric(appearance, fabric, skinPaletteOf(appearance, skin), 0, hair);
    counts.set(worn, (counts.get(worn) ?? 0) + 1);
  }
  let best = fabric;
  for (const [id, count] of counts) {
    if (count > (counts.get(best) ?? 0)) best = id;
  }
  return best;
}
