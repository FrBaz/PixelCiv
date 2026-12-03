/**
 * Le compositeur de Portrait64 (tâche 2b.9, ADR 0023 ; REN-07, REN-09) : une configuration et
 * des palettes donnent toujours les mêmes 64 × 64 pixels RGBA. Il suit, fonction par fonction,
 * le générateur Python d'AvatarGenerator au commit cf1ab81 (composer.render_layers, puis
 * framing.place_layers) : le gabarit choisi, ses calques et leurs groupes, les coiffures, habits,
 * barbes et traits de la bibliothèque qui remplacent ceux du gabarit, l'ordre des calques, la
 * mâchoire, le chapeau, les tracés cuits, puis le cadrage du bébé et du vieux. Tout ce qui est
 * contenu (options, repères, constantes, couleurs) vient de l'atlas, c'est-à-dire de
 * data/portrait64.json ; les taches tirées passent par un flux de src/core/rng.ts.
 *
 * Fonction pure, sans état : rien n'est gardé d'un appel à l'autre.
 */
import { CHOICE_FIELDS, type ChoiceField, type Portrait64Rig } from '../../core/data/portrait64';
import { RandomStream, streamSeed } from '../../core/rng';
import { roundHalfEven } from '../../core/dmath';
import {
  alphaOf,
  composeLayers,
  inSpans,
  overlayRoles,
  packRgb,
  PIXELS,
  renderIndexed,
  SIZE,
  toBytes,
  unpackRgb,
} from './canvas';
import { entryOf } from './atlas';
import { framedHatCut, placeLayers, UNDERPAINTING } from './framing';
import {
  beardClip,
  beardSkinClip,
  eyesOverHair,
  hairCleanup,
  holeFill,
  interiorOf,
  rolesKept,
  silhouette,
  skinInHair,
  yieldTo,
} from './polish';
import { anchorsOf, colorTable, type Anchors } from './recipes';
import { eyeLine, fitHair, jaw, warp } from './sampling';
import type {
  ComposeOptions,
  Layer,
  Portrait64Config,
  Portrait64Palettes,
  PortraitAtlas,
} from './types';

/** Un calque de rôles avant sa recoloration : son nom, son groupe et sa table. */
interface Ref {
  readonly name: string;
  readonly roles: Uint8Array;
  readonly table: number;
  readonly group: string;
}

/** La valeur nommée d'un champ de la configuration. */
function fieldOf(config: Portrait64Config, field: string): unknown {
  return (config as unknown as Readonly<Record<string, unknown>>)[field];
}

/**
 * Vérifie une configuration : chaque champ nommé prend une option des données, les accessoires
 * sont connus et distincts, les taches sont un booléen et la graine un entier. L'erreur nomme
 * ce qui ne va pas.
 */
export function validateConfig(atlas: PortraitAtlas, config: Portrait64Config): void {
  for (const field of CHOICE_FIELDS) {
    const value = fieldOf(config, field);
    const options = atlas.choices[field];
    if (typeof value !== 'string' || !options.includes(value)) {
      throw new Error(
        `${field} : option inconnue « ${String(value)} » (choix : ${options.join(', ')})`,
      );
    }
  }
  if (typeof config.freckles !== 'boolean') throw new Error('freckles : un booléen attendu');
  if (!Number.isInteger(config.seed)) throw new Error('seed : un entier attendu');
  const seen = new Set<string>();
  for (const item of config.accessories) {
    if (!atlas.accessories.includes(item)) {
      throw new Error(`accessoire inconnu « ${item} » (choix : ${atlas.accessories.join(', ')})`);
    }
    if (seen.has(item)) throw new Error(`accessoire en double « ${item} »`);
    seen.add(item);
  }
}

/** Le gabarit d'une configuration : celui de la première règle qui lui convient. */
export function chooseRig(atlas: PortraitAtlas, config: Portrait64Config): string {
  for (const rule of atlas.select) {
    const matches = Object.entries(rule.when).every(
      ([field, value]) => fieldOf(config, field as ChoiceField) === value,
    );
    if (matches) return rule.rig;
  }
  throw new Error('aucun gabarit ne convient à la configuration');
}

/**
 * Le compositeur tire-t-il des taches pour cette configuration ? Oui si elle en veut et que son
 * gabarit n'en a pas de dessinées : la femme et le bébé ont les leurs, que la graine ne change pas
 * (composer._details).
 */
function drawsFreckles(
  atlas: PortraitAtlas,
  rig: Portrait64Rig,
  config: Portrait64Config,
): boolean {
  const group = atlas.groups.freckles;
  const authored = rig.parts.some((part) => part.group === group) && !rig.cleared.includes(group);
  return config.freckles && !authored;
}

/**
 * La graine que le portrait emploie vraiment : celle de la configuration si le compositeur tire
 * des taches, 0 sinon (facultatif 3 de la critique de 2b.9). Deux configurations qui ne diffèrent
 * que par une graine sans emploi donnent le même portrait.
 */
export function effectiveSeed(atlas: PortraitAtlas, config: Portrait64Config): number {
  const rig = entryOf(atlas.rigs, chooseRig(atlas, config));
  return rig !== undefined && drawsFreckles(atlas, rig, config) ? config.seed : 0;
}

/**
 * La clé canonique d'une configuration : ses choix dans l'ordre des données, ses accessoires
 * triés, ses taches et sa graine effective. Deux configurations de même clé donnent le même
 * portrait, aux mêmes palettes ; le cache des portraits (src/render/portraits.ts) la prend, avec
 * les identifiants des palettes, sans recopier la règle des taches.
 */
export function portraitKey(atlas: PortraitAtlas, config: Portrait64Config): string {
  const choices = CHOICE_FIELDS.map((field) => String(fieldOf(config, field)));
  const accessories = [...config.accessories].sort();
  const freckles = config.freckles ? 1 : 0;
  return [...choices, accessories.join('+'), freckles, effectiveSeed(atlas, config)].join('|');
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** Une coiffure de la bibliothèque, ajustée au crâne du gabarit (composer._hair). */
function hairRefs(atlas: PortraitAtlas, style: string, rig: Portrait64Rig): Ref[] {
  const entry = entryOf(atlas.hair, style);
  if (entry === undefined || entry.fit === 'none') return [];
  const { back, front } = atlas.groups.hairLayers;
  return [
    { group: back, layer: entry.back },
    { group: front, layer: entry.front },
  ].map(({ group, layer }) => ({
    name: `${style}_${group}`,
    roles: fitHair(atlas, atlas.layer(layer), rig, entry.fit),
    table: entry.table,
    group,
  }));
}

/**
 * Un habit de la bibliothèque, son encolure posée sous le menton et son torse étiré jusqu'au
 * bas de la toile, resserré pour le bébé (composer._clothes).
 */
function clothesRefs(atlas: PortraitAtlas, style: string, rig: Portrait64Rig, chin: number): Ref[] {
  const entry = entryOf(atlas.clothes, style);
  if (entry === undefined) throw new Error(`habit sans calques : ${style}`);
  const neckline = atlas.clothesFit.neckline;
  const bottom = SIZE - 1;
  const { body, collar } = atlas.groups.clothesLayers;
  return [
    { group: body, layer: entry.body },
    { group: collar, layer: entry.collar },
  ].map(({ group, layer }) => {
    let roles = warp(atlas.layer(layer), [0, neckline, bottom], [chin - neckline, chin, bottom]);
    const squeeze = rig.clothesSqueeze;
    if (squeeze !== null) {
      roles = warp(roles, [0, bottom], [0, bottom], { from: squeeze.from, to: squeeze.to });
    }
    return { name: `${style}_${group}`, roles, table: entry.table, group };
  });
}

/** Une barbe de la bibliothèque, ajustée aux yeux, à la bouche et au menton (composer._beard). */
function beardRefs(atlas: PortraitAtlas, beard: string, rig: Portrait64Rig): Ref[] {
  const entry = entryOf(atlas.beards, beard);
  if (entry === undefined) return [];
  const { rows, eyes } = atlas.beardFit;
  const target = [rows[0], eyeLine(rig), rig.mouth[1], rig.chin + entry.tip, rows[4]];
  return entry.layers.map(([group, layer]) => {
    let roles = atlas.layer(layer);
    if (rig.beardWarp) {
      roles = warp(roles, rows, target, { from: eyes, to: [rig.eyes[0][0], rig.eyes[1][0]] });
    }
    return { name: `${beard}_${group}`, roles, table: entry.table, group };
  });
}

/**
 * Les rôles des tracés cuits choisis, empilés dans l'ordre où Python les dessine ; un tracé que
 * `keep` rogne (perfectionnement) ne se pose que là où son masque vaut 1.
 */
function drawnRoles(
  atlas: PortraitAtlas,
  entries: Readonly<Record<string, number>>,
  order: readonly string[],
  chosen: readonly string[],
  keep: (item: string) => Uint8Array | null = () => null,
): Uint8Array {
  const roles = new Uint8Array(PIXELS);
  for (const item of order) {
    const layer = entryOf(entries, item);
    if (!chosen.includes(item) || layer === undefined) continue;
    const mask = keep(item);
    if (mask === null) overlayRoles(roles, atlas.layer(layer));
    else {
      const source = atlas.layer(layer);
      for (let i = 0; i < PIXELS; i++) {
        const role = source[i] ?? 0;
        if (role !== 0 && mask[i] === 1) roles[i] = role;
      }
    }
  }
  return roles;
}

/**
 * Taches tirées autour de chaque œil (composer._details) : `count` points parmi ceux de la
 * zone, chacun de l'ombre profonde ou de l'ombre de la peau, par le flux `portrait.freckles`
 * que sème la graine de la configuration (et non par MT19937, comme Python).
 */
function freckleRoles(atlas: PortraitAtlas, rig: Portrait64Rig, seed: number, roles: Uint8Array) {
  const settings = atlas.details.freckles;
  const random = new RandomStream(streamSeed(String(seed), 'portrait.freckles'));
  const ey = Math.trunc(eyeLine(rig));
  for (const [ex] of rig.eyes) {
    const points: [number, number][] = [];
    for (let dx = settings.columns[0]; dx <= settings.columns[1]; dx++) {
      for (const dy of settings.rows) points.push([Math.trunc(ex) + dx, ey + dy]);
    }
    for (let k = 0; k < Math.min(settings.count, points.length); k++) {
      const j = k + random.nextInt(points.length - k);
      const chosen = points[j];
      points[j] = points[k];
      points[k] = chosen;
      const [x, y] = chosen;
      const role = random.nextFloat() < settings.deep ? settings.deepRole : settings.shadeRole;
      if (x >= 0 && x < SIZE && y >= 0 && y < SIZE) roles[y * SIZE + x] = role;
    }
  }
}

/** Le mode sonde : chaque groupe reçoit un code, rangé dans le vert des pixels. */
interface Probe {
  readonly codes: Map<string, number>;
  codeOf(group: string): number;
}

function createProbe(): Probe {
  const codes = new Map<string, number>();
  return {
    codes,
    codeOf(group) {
      let code = codes.get(group);
      if (code === undefined) {
        code = codes.size + 1;
        if (code > 255) throw new Error('trop de groupes pour la sonde');
        codes.set(group, code);
      }
      return code;
    },
  };
}

/** Le portrait en calques nommés, dans l'ordre, cadrage compris. */
function render(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
  options: ComposeOptions,
  probe: Probe | null,
): Layer[] {
  validateConfig(atlas, config);
  const anchors: Anchors = anchorsOf(atlas, palettes);
  const rigName = chooseRig(atlas, config);
  const rig = entryOf(atlas.rigs, rigName);
  if (rig === undefined) throw new Error(`gabarit absent : ${rigName}`);
  const groups = atlas.groups;
  const luts = new Map<number, Uint32Array>();
  /** La table de couleurs d'une table de rôles, calculée une fois par portrait. */
  const lut = (table: number, group: string): Uint32Array => {
    if (probe !== null) {
      const data = atlas.tables.at(table);
      if (data === undefined) throw new Error(`table de rôles absente : ${String(table)}`);
      const tags = new Uint32Array(256);
      const code = probe.codeOf(group);
      for (const [role] of data.roles) tags[role] = packRgb(role, code, 0);
      return tags;
    }
    let known = luts.get(table);
    if (known === undefined) {
      known = colorTable(atlas, table, palettes, anchors);
      luts.set(table, known);
    }
    return known;
  };

  const refs = new Map<string, Ref[]>();
  const push = (ref: Ref) => {
    const list = refs.get(ref.group);
    if (list === undefined) refs.set(ref.group, [ref]);
    else list.push(ref);
  };
  for (const part of rig.parts) {
    push({ name: part.name, roles: atlas.layer(part.layer), table: part.table, group: part.group });
  }
  const base = rig.defaults;
  const sameHair = config.hairstyle === base.hairstyle;
  if (!sameHair) {
    for (const group of groups.hair) refs.set(group, []);
    for (const ref of hairRefs(atlas, config.hairstyle, rig)) push(ref);
  }
  if (config.clothing !== base.clothing) {
    for (const group of groups.clothing) refs.set(group, []);
    for (const ref of clothesRefs(atlas, config.clothing, rig, rig.chin)) push(ref);
  }
  const clears: Uint8Array[] = [];
  for (const category of groups.features) {
    const value = fieldOf(config, category);
    if (value === fieldOf(base, category)) continue;
    const features = entryOf(rig.features, category);
    const feature =
      typeof value === 'string' && features !== undefined ? entryOf(features, value) : undefined;
    if (feature === undefined) {
      throw new Error(`trait absent du gabarit ${rigName} : ${category} ${String(value)}`);
    }
    refs.set(category, [
      {
        name: `${category}_${String(value)}`,
        roles: atlas.layer(feature.layer),
        table: feature.table,
        group: category,
      },
    ]);
    if (feature.clear !== undefined) clears.push(atlas.layer(feature.clear));
  }
  for (const group of rig.cleared) refs.set(group, []);
  for (const ref of beardRefs(atlas, config.beard, rig)) push(ref);
  if (!config.freckles) refs.set(groups.freckles, []);
  for (const [item, group] of Object.entries(groups.accessories)) {
    if (!config.accessories.includes(item)) refs.set(group, []);
  }

  const hat = config.accessories.includes(atlas.hat.accessory);
  const ey = Math.trunc(eyeLine(rig));
  const layers: Layer[] = [];
  const eyeRoles = new Map<string, Uint8Array>();
  const nameOf = (suffix: string) => `${pad2(layers.length)}_${suffix}`;
  const clearRows = (image: Uint32Array, last: number) => {
    image.fill(0, 0, Math.max(0, Math.min(PIXELS, (last + 1) * SIZE)));
  };

  /** L'ombre du bord du chapeau sur la peau du front (composer.render_layers). */
  const hatShadow = (image: Uint32Array, roles: Uint8Array) => {
    const brim = ey + atlas.hat.brim;
    const shadow = anchors.skin[atlas.hat.shadowSlot] ?? [0, 0, 0];
    for (const [offset, amount] of atlas.hat.shadow) {
      const y = brim + offset;
      if (y < 0 || y >= SIZE) continue;
      for (let x = 0; x < SIZE; x++) {
        const pixel = image[y * SIZE + x] ?? 0;
        if (!inSpans(roles[y * SIZE + x] ?? 0, atlas.roles.skin) || alphaOf(pixel) === 0) continue;
        const [r, g, b] = unpackRgb(pixel);
        image[y * SIZE + x] = packRgb(
          roundHalfEven(r * (1 - amount) + shadow[0] * amount),
          roundHalfEven(g * (1 - amount) + shadow[1] * amount),
          roundHalfEven(b * (1 - amount) + shadow[2] * amount),
        );
      }
    }
  };

  const kept = rolesKept(atlas);
  // Perfectionnement (tour 4) : les rôles des calques que relit le contour d'abord du cadrage, par
  // nom ; le cadrage les lit là où l'image a ses pixels (le chapeau coupe les cheveux).
  const contourGroups = atlas.contourFirst?.groups ?? [];
  const contourRoles = new Map<string, Uint8Array>();
  const addGroup = (group: string) => {
    for (const ref of refs.get(group) ?? []) {
      let image = renderIndexed(ref.roles, lut(ref.table, group));
      if (group === groups.skull) {
        image = jaw(image, atlas, rig, config.jaw);
        if (hat && probe === null) hatShadow(image, ref.roles);
        for (const clear of clears) {
          for (let i = 0; i < PIXELS; i++) if ((clear[i] ?? 0) !== 0) image[i] = 0;
        }
      }
      const cut = hat && groups.hatCut.includes(group);
      if (cut) clearRows(image, ey + atlas.hat.hairCut);
      const name = nameOf(ref.name);
      // Les rôles suivent l'image, pour les groupes que relit le perfectionnement.
      const exact = kept.has(group) && group !== groups.skull && !cut;
      layers.push({ name, group, image, ...(exact ? { roles: ref.roles } : {}) });
      if (group === groups.eyes) eyeRoles.set(name, ref.roles);
      if (contourGroups.includes(group)) contourRoles.set(name, ref.roles);
    }
  };

  const drawnTable = atlas.drawnTable;
  for (const step of atlas.order) {
    if (step.if === 'hairChanged' && sameHair) continue;
    if (step.if === 'hairKept' && !sameHair) continue;
    switch (step.drawn) {
      case undefined:
        addGroup(step.group);
        break;
      case 'eyelashes': {
        const lashes = rig.eyelashes;
        if (lashes !== null && config.sex === lashes.sex) {
          const roles = atlas.layer(lashes.layer);
          layers.push({
            name: nameOf(step.group),
            group: step.group,
            image: renderIndexed(roles, lut(drawnTable, step.group)),
            ...(kept.has(step.group) ? { roles } : {}),
          });
        }
        break;
      }
      case 'details': {
        // Le masque de la tête : les calques déjà posés dont le nom dit la tête ou un trait.
        const head = composeLayers(
          layers
            .filter(({ name }) => groups.headMask.some((term) => name.includes(term)))
            .map(({ image }) => image),
        );
        const drawFreckles = drawsFreckles(atlas, rig, config);
        const wrinkles = entryOf(rig.drawn.wrinkles, config.wrinkles);
        const scar = entryOf(rig.drawn.scar, config.scar);
        if (!drawFreckles && wrinkles === undefined && scar === undefined) break;
        const roles = new Uint8Array(PIXELS);
        for (const part of atlas.details.order) {
          if (part === 'freckles' && drawFreckles && options.freckles !== false) {
            freckleRoles(atlas, rig, config.seed, roles);
          } else if (part === 'wrinkles' && wrinkles !== undefined) {
            overlayRoles(roles, atlas.layer(wrinkles));
          } else if (part === 'scar' && scar !== undefined) {
            overlayRoles(roles, atlas.layer(scar));
          }
        }
        const image = renderIndexed(roles, lut(drawnTable, step.group));
        for (let i = 0; i < PIXELS; i++) if (alphaOf(head[i] ?? 0) === 0) image[i] = 0;
        layers.push({ name: nameOf(step.group), group: step.group, image });
        break;
      }
      case 'neck':
      case 'head': {
        const native = rig.frame?.native ?? {};
        const chosen = config.accessories.filter((item) => !(item in native));
        // Perfectionnement : un tracé rogné à la silhouette des groupes déjà posés (le diadème).
        const keep = (item: string): Uint8Array | null => {
          const within = atlas.drawnClip === undefined ? undefined : entryOf(atlas.drawnClip, item);
          return within === undefined ? null : silhouette(layers, within, 0);
        };
        // Perfectionnement (tour 2) : les tracés de la tête propres à la forme des oreilles.
        const byEars = entryOf(rig.drawn.headByEars ?? {}, config.ears);
        const head = byEars === undefined ? rig.drawn.head : { ...rig.drawn.head, ...byEars };
        const roles =
          step.drawn === 'neck'
            ? drawnRoles(atlas, rig.drawn.neck, atlas.drawnOrder.neck, chosen, keep)
            : drawnRoles(atlas, head, atlas.drawnOrder.head, chosen, keep);
        layers.push({
          name: nameOf(step.group),
          group: step.group,
          image: renderIndexed(roles, lut(drawnTable, step.group)),
        });
        // Perfectionnement (tour 4) : les bijoux tracés de la tête (boucles, diadème) dans leur
        // propre calque, posé juste au-dessus des autres tracés de la tête, que leurs pixels ne
        // croisent qu'au diadème sur le chapeau : le nettoyage des cheveux peut les ignorer seuls.
        const jewels = atlas.drawnOrder.jewels;
        const jewelGroup = groups.jewels;
        if (step.drawn === 'head' && jewels !== undefined && jewelGroup !== undefined) {
          const own = drawnRoles(atlas, head, jewels, chosen, keep);
          layers.push({
            name: nameOf(jewelGroup),
            group: jewelGroup,
            image: renderIndexed(own, lut(drawnTable, jewelGroup)),
          });
        }
        break;
      }
    }
  }

  /**
   * Le perfectionnement, une fois tout posé : la barbe rognée au visage, la peau des sourcils sous
   * l'encre des yeux, les yeux devant la mèche, les fragments de cheveux, la peau cernée de
   * cheveux, puis les trous bouchés.
   */
  const polished = (placed: Layer[]): Layer[] => {
    const frame = rig.frame;
    const place = (y: number) =>
      frame === null ? y : Math.floor(frame.chin + (y - rig.chin) * frame.scale + 0.5);
    const beards = beardSkinClip(atlas, rig, beardClip(atlas, placed));
    const eyed = eyesOverHair(atlas, yieldTo(atlas, beards));
    // Les fragments que laissent la mèche coupée par l'œil comme les autres.
    const cleaned = hairCleanup(atlas, eyed, {
      sameHair,
      sameClothes: config.clothing === base.clothing,
      scanline: !sameHair && entryOf(atlas.hair, config.hairstyle)?.fit === 'scanline',
      eyeRow: place(eyeLine(rig)),
      mouthRow: place(rig.mouth[1]),
    });
    // Puis la peau de l'oreille ou du cou cernée de cheveux (tour 3).
    const specks = skinInHair(atlas, cleaned);
    const holes = holeFill(atlas, rig, specks, lut, (group) => refs.get(group)?.[0]?.table);
    return holes === null ? specks : [...specks, holes];
  };

  const frame = rig.frame;
  if (frame === null) return polished(layers);
  // Les sommets des coiffures que l'ancienne toile coupait (framing._hair_extensions).
  const extensions = new Map<string, Uint32Array>();
  const entry = entryOf(atlas.hair, config.hairstyle);
  if (!sameHair && entry?.fit === 'volume') {
    const { back, front } = groups.hairLayers;
    for (const [group, layer] of [
      [front, entry.front],
      [back, entry.back],
    ] as const) {
      const roles = fitHair(atlas, atlas.layer(layer), rig, 'volume', frame);
      const image = renderIndexed(roles, lut(entry.table, group));
      if (hat) clearRows(image, framedHatCut(atlas, rig, frame));
      extensions.set(group, image);
    }
  }
  const clothes = frame.rebuildClothes
    ? new Map(
        clothesRefs(atlas, config.clothing, rig, Math.trunc(frame.chin)).map((ref) => [
          ref.group,
          renderIndexed(ref.roles, lut(ref.table, ref.group)),
        ]),
      )
    : null;
  const native: Layer[] = Object.entries(frame.native)
    .filter(([item]) => config.accessories.includes(item))
    .map(([item, layer]) => ({
      name: `native_${item}`,
      group: `native_${item}`,
      image: renderIndexed(atlas.layer(layer), lut(drawnTable, `native_${item}`)),
    }));
  // Perfectionnement : les yeux et les cils tracés à la taille finale, au lieu des réduits.
  const eyeLayer = frame.eyes === undefined ? undefined : entryOf(frame.eyes, config.eyes);
  const eyeTable = refs.get(groups.eyes)?.[0]?.table;
  const nativeEyes: Layer | null =
    eyeLayer === undefined || eyeTable === undefined
      ? null
      : {
          name: 'native_eyes',
          group: groups.eyes,
          image: renderIndexed(atlas.layer(eyeLayer), lut(eyeTable, groups.eyes)),
          roles: atlas.layer(eyeLayer),
        };
  const lashGroup = atlas.order.find((step) => step.drawn === 'eyelashes')?.group;
  const lashLayer =
    frame.eyelashes === undefined ? undefined : entryOf(frame.eyelashes, config.eyes);
  // Perfectionnement (tour 3) : sous les accessoires natifs portés (les lunettes), les cils ne
  // gardent que leurs pixels intérieurs aux verres ; les pointes hors de la monture grise s'y
  // lisaient comme des charnières.
  const lenses = new Uint8Array(PIXELS);
  for (const [item, layer] of Object.entries(frame.native)) {
    if (!config.accessories.includes(item)) continue;
    const inside = interiorOf(atlas.layer(layer));
    for (let i = 0; i < PIXELS; i++) if (inside[i] === 1) lenses[i] = 1;
  }
  const lashRoles =
    lashLayer === undefined
      ? undefined
      : lenses.includes(1)
        ? atlas.layer(lashLayer).map((role, i) => (lenses[i] === 1 ? role : 0))
        : atlas.layer(lashLayer);
  const nativeLashes: Layer | null =
    lashRoles === undefined || lashGroup === undefined
      ? null
      : {
          name: 'native_eyelashes',
          group: lashGroup,
          image: renderIndexed(lashRoles, lut(drawnTable, lashGroup)),
          roles: lashRoles,
        };
  /**
   * Un trait tracé à la taille finale, dans la table du calque du trait qu'il remplace, ou null si
   * l'option choisie n'en a pas. Le groupe d'un trait est son choix (groups.features).
   */
  const nativeFeature = (
    field: ChoiceField,
    byOption: Readonly<Record<string, number>> | undefined,
  ): Layer | null => {
    const index =
      byOption === undefined ? undefined : entryOf(byOption, String(fieldOf(config, field)));
    const table = refs.get(field)?.[0]?.table;
    if (index === undefined || table === undefined) return null;
    const roles = atlas.layer(index);
    return {
      name: `native_${field}`,
      group: field,
      image: renderIndexed(roles, lut(table, field)),
      roles,
    };
  };
  // Perfectionnement (tour 2) : les sourcils tracés à la taille finale ; (tour 4) les bouches dont
  // la réduction ramenait le trait à deux points.
  const nativeBrows = nativeFeature('eyebrows', frame.eyebrows);
  const nativeMouth = nativeFeature('mouth', frame.mouth);
  return polished(
    placeLayers(layers, {
      atlas,
      rig,
      frame,
      accessories: config.accessories,
      anchors,
      eyeRoles,
      extensions,
      clothes,
      native,
      nativeEyes,
      nativeLashes,
      nativeBrows,
      nativeMouth,
      contourRoles,
      probe: probe === null ? null : packRgb(0, probe.codeOf(UNDERPAINTING), 0),
    }),
  );
}

/** render_layers de composer.py, puis place_layers de framing.py : les calques nommés. */
export function renderLayers(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
  options: ComposeOptions = {},
): Layer[] {
  return render(atlas, config, palettes, options, null);
}

/** Le portrait : 64 × 64 pixels RGBA, ligne par ligne. */
export function composePortrait(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
  options: ComposeOptions = {},
): Uint8ClampedArray<ArrayBuffer> {
  return toBytes(composeLayers(render(atlas, config, palettes, options, null).map((l) => l.image)));
}

/** Le rôle et le groupe propriétaire de chaque pixel d'un portrait. */
export interface PortraitProbe {
  /** Le rôle de chaque pixel, 0 où le portrait est transparent. */
  readonly roles: Uint8Array;
  /** Le groupe de chaque pixel : son rang dans `names` plus un, 0 où il est transparent. */
  readonly groups: Uint8Array;
  readonly names: readonly string[];
  /**
   * Les calques en mode sonde, dans l'ordre, cadrage compris : chaque pixel opaque porte le rôle
   * dans son rouge et le code de son groupe (rang dans `names` plus un) dans son vert.
   */
  readonly layers: readonly Layer[];
}

/**
 * Le portrait en rôles et en groupes (requis 4 de la critique de 2b.9) : les mêmes calques, les
 * mêmes rééchantillonnages et le même ordre que composePortrait, chaque pixel portant le rôle et
 * le groupe du calque qui l'a posé ; l'ombre du chapeau ne change pas les rôles, le sous-peint du
 * col a le rôle 0. De quoi mesurer les yeux, les lunettes et les mèches.
 */
export function probePortrait(
  atlas: PortraitAtlas,
  config: Portrait64Config,
  palettes: Portrait64Palettes,
  options: ComposeOptions = {},
): PortraitProbe {
  const probe = createProbe();
  const layers = render(atlas, config, palettes, options, probe);
  const image = composeLayers(layers.map((l) => l.image));
  const roles = new Uint8Array(PIXELS);
  const groups = new Uint8Array(PIXELS);
  for (let i = 0; i < PIXELS; i++) {
    const pixel = image[i] ?? 0;
    if (alphaOf(pixel) === 0) continue;
    roles[i] = pixel & 255;
    groups[i] = (pixel >>> 8) & 255;
  }
  const names: string[] = [];
  for (const [group, code] of probe.codes) names[code - 1] = group;
  return { roles, groups, names, layers };
}
