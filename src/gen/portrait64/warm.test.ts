// La chauffe du compositeur (relecture 2b.9, problème 5 ; ADR 0024, § 3) : chaque gabarit, à son
// défaut puis à ses choix décalés (coiffure, habit, barbe, traits), composé sans erreur ; la même
// liste à chaque appel.
import atlasModule from 'virtual:portrait-atlas';
import { describe, expect, it } from 'vitest';
import { atlasFromBoxes, entryOf } from './atlas';
import { chooseRig, composePortrait } from './compose';
import { WARM_UP_ROUNDS, warmUpItems } from './warm';

const bytes = Uint8Array.from(atob(atlasModule.pixels), (char) => char.charCodeAt(0));
const atlas = atlasFromBoxes(atlasModule.meta, atlasModule.boxes, bytes);

describe('chauffe du compositeur', () => {
  const items = warmUpItems(atlas);
  const rigs = Object.keys(atlas.rigs);

  it('passe par chaque gabarit à chaque tour, au défaut puis à la bibliothèque', () => {
    expect(items).toHaveLength(WARM_UP_ROUNDS * rigs.length);
    items.forEach(({ config }, index) => {
      const name = rigs[index % rigs.length] ?? '';
      expect(chooseRig(atlas, config)).toBe(name);
      const rig = entryOf(atlas.rigs, name);
      if (rig === undefined) throw new Error(`gabarit absent : ${name}`);
      if (index < rigs.length) expect(config).toEqual(rig.defaults);
      else {
        // Coiffure, habit, barbe et traits autres que ceux du gabarit : leurs ajustements chauffent.
        for (const field of ['hairstyle', 'clothing', 'beard', 'jaw', 'eyes', 'mouth'] as const) {
          expect(config[field]).not.toBe(rig.defaults[field]);
        }
        expect(config.freckles).toBe(true);
      }
    });
    expect(warmUpItems(atlas)).toEqual(items);
  });

  it('compose chaque portrait sans erreur', () => {
    for (const { config, palettes } of items) {
      expect(composePortrait(atlas, config, palettes)).toHaveLength(64 * 64 * 4);
    }
  });
});
