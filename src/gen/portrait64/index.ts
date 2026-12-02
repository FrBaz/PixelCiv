/**
 * Portrait64 porté en TypeScript (tâche 2b.9, ADR 0023) : le compositeur des portraits, ses
 * types, et le décodage de son atlas.
 */
export { atlasFromBoxes, atlasFromLayers, BOX_FIELDS, entryOf, unfoldBox } from './atlas';
export { composeLayers, toBytes } from './canvas';
export {
  chooseRig,
  composePortrait,
  effectiveSeed,
  portraitKey,
  probePortrait,
  renderLayers,
  validateConfig,
  type PortraitProbe,
} from './compose';
export { genomeSeed, portraitConfig, type PortraitAges, type PortraitSubject } from './config';
export { anchorsOf, colorTable, evaluateRecipe, irisColors, parseColor } from './recipes';
export type {
  ComposeOptions,
  Layer,
  Portrait64Config,
  Portrait64Meta,
  Portrait64Palettes,
  PortraitAtlas,
  Rgb,
} from './types';
