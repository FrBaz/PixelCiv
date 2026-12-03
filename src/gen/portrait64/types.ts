/**
 * Types du compositeur de Portrait64 (tâche 2b.9, ADR 0023) : l'atlas, la configuration, les
 * palettes et les calques nommés.
 */
import type { Portrait64Data } from '../../core/data/portrait64';

/** Une couleur : rouge, vert, bleu, de 0 à 255. */
export type Rgb = readonly [number, number, number];

/**
 * Ce que le compositeur lit de data/portrait64.json : tout, sauf la provenance (crédit,
 * versions, SHA-256) et les fichiers des calques, que remplacent les calques décodés.
 */
export type Portrait64Meta = Omit<Portrait64Data, 'source' | 'layers'>;

/**
 * L'atlas des portraits : les données de Portrait64 et ses calques de rôles. Un calque est une
 * image de 64 × 64 octets, ligne par ligne : 0 transparent, un rôle de sa table sinon ; un
 * masque d'oreilles vaut 0 ou 255.
 */
export interface PortraitAtlas extends Portrait64Meta {
  readonly layerCount: number;
  layer(index: number): Uint8Array;
}

/**
 * La configuration d'un portrait, aux noms des choix de Portrait64 (portrait64/config.py), sans
 * ses palettes, qui passent à part : chaque champ nommé prend l'une des options que déclarent
 * les données.
 */
export interface Portrait64Config {
  readonly age: string;
  readonly sex: string;
  readonly jaw: string;
  readonly nose: string;
  readonly eyes: string;
  readonly eyebrows: string;
  readonly mouth: string;
  readonly ears: string;
  readonly hairstyle: string;
  readonly beard: string;
  readonly wrinkles: string;
  readonly scar: string;
  readonly freckles: boolean;
  readonly clothing: string;
  readonly accessories: readonly string[];
  /** Graine des taches tirées. */
  readonly seed: number;
}

/**
 * Les ancres des palettes, dans l'ordre de Portrait64 : peau (base, ombre, ombre profonde,
 * lumière), cheveux (trois tons), tissu (comme la peau), et les yeux (iris et son ombre). Le
 * contour est celui des données, sauf s'il est donné.
 */
export interface Portrait64Palettes {
  readonly skin: readonly Rgb[];
  readonly hair: readonly Rgb[];
  readonly cloth: readonly Rgb[];
  readonly eye: { readonly iris: Rgb; readonly dark: Rgb };
  readonly outline?: Rgb;
}

/** Un calque composé : son nom, son groupe, et ses pixels RGBA rangés en entiers de 32 bits. */
export interface Layer {
  readonly name: string;
  readonly group: string;
  readonly image: Uint32Array;
  /**
   * Le rôle de chaque pixel, pour les calques que le perfectionnement relit (yeux, cils,
   * sourcils) : l'image en est la recoloration exacte, cadrage compris.
   */
  readonly roles?: Uint8Array;
}

export interface ComposeOptions {
  /**
   * Faux : sans les taches tirées. Python les tire autrement (MT19937), et les cas de contrôle
   * qui en ont se comparent sans elles.
   */
  readonly freckles?: boolean;
}
