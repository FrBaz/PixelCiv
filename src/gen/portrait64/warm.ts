/**
 * La chauffe du compositeur (relecture de 2b.9, problème 5 ; ADR 0024, § 3) : les portraits que le
 * fil principal compose au repos, une fois le moteur chargé, pour que le premier portrait d'une
 * fiche ne paie plus le code froid. Composé à froid, un portrait coûte cinq à dix fois plus qu'à
 * chaud (Node, moteur construit : 19 à 31 ms au lieu de 2 à 5) ; après la chauffe, le premier de la
 * fiche coûte comme les suivants.
 *
 * Chaque gabarit, à son défaut, puis chacun de ses choix décalé d'un cran par tour, taches
 * comprises, sauf ceux qui choisissent le gabarit (`select` : l'âge, le sexe, les rides du vieux) :
 * de quoi passer par les coiffures, habits, barbes et traits de la bibliothèque, leurs ajustements
 * et le cadrage du bébé et du vieux. Tout vient de l'atlas ; les couleurs n'importent pas (le résultat est jeté),
 * elles sont le contour et le reflet des données.
 */
import { CHOICE_FIELDS, type ChoiceField } from '../../core/data/portrait64';
import { parseColor } from './recipes';
import type { Portrait64Config, Portrait64Palettes, PortraitAtlas } from './types';

/**
 * Tours de la chauffe : le premier aux défauts des gabarits, les suivants à la bibliothèque. Trois
 * tours, quinze portraits : le premier portrait d'une fiche coûte ensuite comme les suivants (Node,
 * moteur construit : 3 à 7 ms au lieu de 19 à 31).
 */
export const WARM_UP_ROUNDS = 3;

/** Un portrait de la chauffe. */
export interface WarmUpItem {
  readonly config: Portrait64Config;
  readonly palettes: Portrait64Palettes;
}

/** L'option à `step` crans de `value` dans la liste, en boucle. */
function shifted(options: readonly string[], value: string, step: number): string {
  const index = options.indexOf(value);
  return options[(index + step) % options.length] ?? value;
}

/** Les portraits de la chauffe, dans l'ordre où les composer. */
export function warmUpItems(atlas: PortraitAtlas, rounds = WARM_UP_ROUNDS): WarmUpItem[] {
  const ink = parseColor(atlas.outline);
  const light = parseColor(atlas.highlight);
  const palettes: Portrait64Palettes = {
    skin: [light, ink, ink, light],
    hair: [light, ink, ink],
    cloth: [light, ink, ink, light],
    eye: { iris: light, dark: ink },
  };
  // Les choix qui font le gabarit restent ceux de son défaut.
  const kept = new Set(atlas.select.flatMap((rule) => Object.keys(rule.when)));
  const items: WarmUpItem[] = [];
  for (let round = 0; round < rounds; round++) {
    for (const rig of Object.values(atlas.rigs)) {
      const base = rig.defaults;
      if (round === 0) {
        items.push({ config: base, palettes });
        continue;
      }
      const choices: Partial<Record<ChoiceField, string>> = {};
      for (const field of CHOICE_FIELDS) {
        if (!kept.has(field)) choices[field] = shifted(atlas.choices[field], base[field], round);
      }
      items.push({ config: { ...base, ...choices, freckles: true }, palettes });
    }
  }
  return items;
}
