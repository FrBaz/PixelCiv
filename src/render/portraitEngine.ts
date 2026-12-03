/**
 * Le moteur des portraits (tâche 2b.9, ADR 0024, § 3) : l'atlas de Portrait64 et son compositeur,
 * que src/render/portraits.ts charge par un import() dynamique, au repos une fois le monde
 * affiché ou à la première fiche. Ni l'un ni l'autre n'entre dans le paquet principal.
 *
 * L'atlas se déplie ici : le base64 en octets, puis les boîtes ; chaque calque se déplie de sa
 * boîte à son premier emploi (src/gen/portrait64/atlas.ts). Le moteur dit aussi les portraits de
 * sa chauffe, que le store compose au repos (src/gen/portrait64/warm.ts).
 */
import atlasModule from 'virtual:portrait-atlas';
import { atlasFromBoxes } from '../gen/portrait64/atlas';
import { composePortrait, portraitKey } from '../gen/portrait64/compose';
import type { Portrait64Config, Portrait64Palettes, PortraitAtlas } from '../gen/portrait64/types';
import { warmUpItems, type WarmUpItem } from '../gen/portrait64/warm';

export interface PortraitEngine {
  readonly atlas: PortraitAtlas;
  /** La clé canonique d'une configuration (portraitKey). */
  key(config: Portrait64Config): string;
  /** Le portrait, 64 × 64 pixels RGBA. */
  compose(config: Portrait64Config, palettes: Portrait64Palettes): Uint8ClampedArray<ArrayBuffer>;
  /** Les portraits à composer au repos, pour chauffer le code avant la première fiche. */
  readonly warmUp: readonly WarmUpItem[];
}

/** L'atlas déplié et son compositeur. */
export function createPortraitEngine(): PortraitEngine {
  const bytes = Uint8Array.from(atob(atlasModule.pixels), (char) => char.charCodeAt(0));
  const atlas = atlasFromBoxes(atlasModule.meta, atlasModule.boxes, bytes);
  return {
    atlas,
    key: (config) => portraitKey(atlas, config),
    compose: (config, palettes) => composePortrait(atlas, config, palettes),
    warmUp: warmUpItems(atlas),
  };
}
