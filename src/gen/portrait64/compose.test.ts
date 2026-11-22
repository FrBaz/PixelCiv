import { describe, expect, it } from 'vitest';
import portrait64Raw from '../../../data/portrait64.json?raw';
import { Portrait64Schema } from '../../core/data/portrait64';
import { atlasFromLayers } from './atlas';
import { chooseRig, validateConfig } from './compose';
import type { Portrait64Config } from './types';

const {
  source: _source,
  layers: _layers,
  ...meta
} = Portrait64Schema.parse(JSON.parse(portrait64Raw));
const atlas = atlasFromLayers(meta, []);
const adult: Portrait64Config = meta.rigs.adult.defaults;

describe('configuration de Portrait64', () => {
  it('admet le défaut de chaque gabarit', () => {
    for (const rig of Object.values(meta.rigs)) {
      expect(() => {
        validateConfig(atlas, rig.defaults);
      }).not.toThrow();
    }
  });

  it('refuse une option inconnue en nommant le champ, la valeur et les choix', () => {
    expect(() => {
      validateConfig(atlas, { ...adult, hairstyle: 'perruque' });
    }).toThrow(/hairstyle : option inconnue « perruque » \(choix : court, herisse/);
    expect(() => {
      validateConfig(atlas, { ...adult, eyes: 'brides' });
    }).toThrow(/eyes : option inconnue « brides »/);
  });

  it('refuse un accessoire inconnu ou en double, des taches et une graine mal typées', () => {
    expect(() => {
      validateConfig(atlas, { ...adult, accessories: ['couronne'] });
    }).toThrow(/accessoire inconnu « couronne »/);
    expect(() => {
      validateConfig(atlas, { ...adult, accessories: ['lunettes', 'lunettes'] });
    }).toThrow(/accessoire en double « lunettes »/);
    expect(() => {
      validateConfig(atlas, { ...adult, freckles: 1 as unknown as boolean });
    }).toThrow(/freckles : un booléen/);
    expect(() => {
      validateConfig(atlas, { ...adult, seed: 1.5 });
    }).toThrow(/seed : un entier/);
  });

  it('choisit le gabarit par la première règle des données (composer.choose_rig)', () => {
    const rig = (changes: Partial<Portrait64Config>) => chooseRig(atlas, { ...adult, ...changes });
    expect(rig({ age: '0-3', sex: 'female', wrinkles: 'marquees' })).toBe('toddler');
    expect(rig({ age: '3-15' })).toBe('youth');
    expect(rig({ sex: 'female', wrinkles: 'marquees' })).toBe('woman');
    expect(rig({ wrinkles: 'marquees' })).toBe('elder');
    expect(rig({ wrinkles: 'legeres' })).toBe('adult');
    // Les règles sont des données : en retirer une change le choix, sans code.
    const noElder = { ...atlas, select: atlas.select.filter((rule) => rule.rig !== 'elder') };
    expect(chooseRig(noElder, { ...adult, wrinkles: 'marquees' })).toBe('adult');
  });
});
