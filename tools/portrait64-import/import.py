"""Import de Portrait64 dans PixelCiv (tâche 2b.9, ADR 0023).

Lancé à la main, une fois, hors du build et de l'intégration continue, sur un clone de lecture
d'AvatarGenerator au commit cf1ab81 :

    python3 -I -B tools/portrait64-import/import.py <clone d'AvatarGenerator> <racine de PixelCiv>

Il exige Python 3.10 ou plus et Pillow (de 10 à 13, comme Portrait64), n'écrit rien dans le clone
(ni bytecode, ni fichier) et appelle les chargeurs mêmes de Portrait64 : les détours de ses données
(table propre au bébé, défauts des gabarits, repères par défaut) sont résolus par Python, jamais
réécrits. Il refuse de travailler si le clone n'est pas au commit attendu, ou si Python n'y
retrouve pas les 411 empreintes de review/rendered-cases.json.

Il écrit, dans la racine de PixelCiv :
- assets/portraits/portrait64/<chemin> : les PNG que lit le rendu, copiés octet pour octet ;
- assets/portraits/drawn/<gabarit>/<tracé>.png : les tracés de Pillow (rides, cicatrices,
  accessoires, chapeau, lunettes natives, cils), dessinés par Pillow lui-même puis rangés en
  calques indexés de rôles ;
- data/portrait64.json : ce que le compositeur lit (src/gen/portrait64/) : choix, gabarits
  résolus (repères, défauts, calques et groupes, mâchoires tabulées, cadrage), bibliothèques,
  tables de rôles et recettes, ordre des calques, et les réglages que le code de Portrait64 écrit
  en dur (ici transcrits, chacun avec sa ligne d'origine) ; le crédit, les versions et la SHA-256
  des JSON sources ;
- tools/portrait64/reference.json : les 411 cas de contrôle et leurs empreintes ; l'extension
  (1 185 configurations rangées par leur écart au défaut de leur gabarit) ; l'oracle libre
  (configurations sur des ancres hors des palettes de l'auteur, ancres comprises).

Il n'écrit jamais dans assets/portraits/retouched/ ni dans tools/portrait64/divergences.json : les
retouches du perfectionnement et leur registre y vivent (ADR 0023, § 4). Il lit le registre et
l'applique à ce que donne Python : chaque calque retouché remplace son calque d'origine (qui reste
copié), chaque calque ajouté se range à la fin, chaque valeur changée prend sa valeur corrigée,
après vérification de sa valeur d'origine. Défait, le registre rend l'import fidèle ; le test de
fidélité le vérifie.
"""
import sys

sys.dont_write_bytecode = True

if sys.version_info < (3, 10):
    raise SystemExit('Python 3.10 ou plus est nécessaire.')
if len(sys.argv) != 3:
    raise SystemExit(__doc__)

import hashlib
import itertools
import json
import math
import platform
import random
import shutil
import subprocess
from dataclasses import replace
from pathlib import Path

CLONE = Path(sys.argv[1]).resolve()
REPO = Path(sys.argv[2]).resolve()
COMMIT = 'cf1ab81'
URL = 'https://github.com/FrBaz/AvatarGenerator'

# --- Garde-fous ---------------------------------------------------------------------------------

package = REPO / 'package.json'
if not package.is_file() or json.loads(package.read_text(encoding='utf-8')).get('name') != 'pixelciv':
    raise SystemExit(f'{REPO} : pas la racine de PixelCiv.')
head = subprocess.run(['git', '-C', str(CLONE), 'rev-parse', 'HEAD'], capture_output=True, text=True,
                      check=True).stdout.strip()
if not head.startswith(COMMIT):
    raise SystemExit(f'Le clone est au commit {head[:7]}, {COMMIT} attendu.')

sys.path.insert(0, str(CLONE))

import PIL
from PIL import Image, ImageDraw

pillow_major = int(PIL.__version__.split('.')[0])
if not 10 <= pillow_major <= 13:
    raise SystemExit(f'Pillow {PIL.__version__} : Portrait64 admet les versions 10 à 13.')

import portrait64.config as p64config
import portrait64.native.composer as comp
import portrait64.native.framing as fr
import portrait64.native.runtime as rt
import portrait64.palettes as pal
from portrait64.config import ACCESSORIES, CHOICES, PortraitConfig
from portrait64.native import feature_assets as fa
from portrait64.renderer import render

ROOT = (CLONE / 'portrait64' / 'assets').resolve()

# Les JSON que lisent les chargeurs : leur SHA-256 dit d'où viennent les données importées.
json_read = set()
_read_text = Path.read_text


def _tracked_read_text(self, *args, **kwargs):
    path = Path(self).resolve()
    if path.suffix == '.json' and path.is_relative_to(ROOT):
        json_read.add(path)
    return _read_text(self, *args, **kwargs)


Path.read_text = _tracked_read_text


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def rendered_sha(config):
    return sha256_bytes(render(config).tobytes())


class NoFreckles:
    """Remplace le tirage des taches : aucune tache, pour comparer sans elles."""

    def sample(self, population, k):
        return []

    def random(self):
        return 0.0


def sha_without_freckles(config):
    saved = comp._rng
    comp._rng = lambda c, name: NoFreckles()
    try:
        return rendered_sha(config)
    finally:
        comp._rng = saved


def draws_freckles(config):
    """Python tire-t-il les taches de cette configuration (gabarit sans taches dessinées) ?"""
    rig = comp.load_rig(comp.choose_rig(config))
    return config.freckles and not any(part.group == 'freckles' for part in rig.parts)


# --- 1. Auto-contrôle : Python retrouve les 411 empreintes ------------------------------------

control = json.loads((CLONE / 'review' / 'rendered-cases.json').read_text(encoding='utf-8'))
mismatch = [case['label'] for case in control['cases']
            if rendered_sha(PortraitConfig.from_dict(case['config'])) != case['rgba_sha256']]
if mismatch:
    raise SystemExit(f'Python ne retrouve pas {len(mismatch)} empreintes de contrôle '
                     f'(Pillow {PIL.__version__}) : {", ".join(mismatch[:5])}…')
print(f'auto-contrôle : {len(control["cases"])} empreintes retrouvées (Pillow {PIL.__version__})')

# --- 2. Calques, tables et recettes ---------------------------------------------------------------


def hex_of(rgb):
    return '#%02x%02x%02x' % tuple(rgb)


def hex_norm(value):
    return hex_of(rt._rgb(value))


layers = []          # {'file': chemin sous assets/portraits/, 'source': Path | None}
layer_index = {}


def png_layer(path):
    rel = str(Path(path).resolve().relative_to(ROOT))
    key = 'portrait64/' + rel
    if key not in layer_index:
        layer_index[key] = len(layers)
        layers.append({'file': key, 'source': ROOT / rel})
    return layer_index[key]


recipes = []
recipe_index = {}


def convert_recipe(recipe):
    """Une recette de Portrait64, ses couleurs littérales écrites en #rrggbb."""
    op = recipe['op']
    if op == 'anchor':
        return {'op': 'anchor', 'material': recipe['material'], 'slot': recipe['slot']}
    if op == 'literal':
        return {'op': 'literal', 'value': hex_norm(recipe['value'])}
    if op == 'scale':
        return {'op': 'scale', 'factor': recipe['factor'], 'value': convert_recipe(recipe['value'])}
    if op == 'mix':
        return {'op': 'mix', 'amount': recipe['amount'], 'a': convert_recipe(recipe['a']),
                'b': convert_recipe(recipe['b'])}
    raise SystemExit(f'recette inconnue : {op}')


def recipe_id(recipe):
    converted = convert_recipe(recipe)
    key = json.dumps(converted, sort_keys=True)
    if key not in recipe_index:
        recipe_index[key] = len(recipes)
        recipes.append(converted)
    return recipe_index[key]


tables = []
table_index = {}


def add_table(entry):
    key = json.dumps(entry, sort_keys=True)
    if key not in table_index:
        table_index[key] = len(tables)
        tables.append(entry)
    return table_index[key]


def table(meta):
    """La table de rôles d'un calque (runtime.normalize_metadata), et sa couleur d'yeux témoin."""
    specs = rt.normalize_metadata(meta)
    witness = rt._default_eye_colour(meta, specs)
    roles = []
    for index in sorted(specs):
        if index == 0:
            continue
        spec = specs[index]
        recipe = spec.recipe if spec.recipe is not None else {'op': 'literal', 'value': list(spec.rgb)}
        roles.append([index, recipe_id(recipe)])
    iris, light = specs.get(44), specs.get(46)
    return add_table({
        # Couleur d'yeux témoin, en couleurs : une autre couleur d'yeux ne change que les rôles
        # de l'iris (runtime.role_table).
        'eye': {'iris': hex_norm(pal.EYES[witness][0]), 'dark': hex_norm(pal.EYES[witness][1])},
        'irisBase': hex_of(iris.rgb) if iris is not None and iris.rgb else None,
        'irisLight': hex_of(light.rgb) if light is not None and light.rgb else None,
        'roles': roles,
    })


def jaw_table(rig):
    """Décalages de la mâchoire par rangée (composer._jaw), calculés par Python : math.sin et
    round au pair restent dans Python."""
    start = int(rig.nose[1] + 2)
    chin = rig.chin
    deltas = {}
    for shape in CHOICES['jaw']:
        row = []
        for y in range(start, chin + 1):
            progress = (y - start) / max(1, chin - start)
            if shape == 'carre':
                delta = round(progress * 3)
            elif shape == 'large':
                delta = 1 + round(progress * 3)
            elif shape == 'rond':
                delta = round(math.sin(progress * math.pi) * 2 + progress)
            elif shape == 'ovale':
                delta = -round(math.sin(progress * math.pi / 2))
            else:
                delta = -round(progress * 2)
            row.append(delta)
        deltas[shape] = row
    return {'start': start, 'chin': chin, 'deltas': deltas}


def number(value):
    """Un repère : entier s'il l'est, sinon le flottant de Python."""
    return int(value) if float(value).is_integer() else float(value)


def point(value):
    return [number(value[0]), number(value[1])]


COMPOSER_FIELDS = ('age', 'sex', 'jaw', 'nose', 'eyes', 'eyebrows', 'mouth', 'ears', 'hairstyle',
                   'beard', 'wrinkles', 'scar', 'freckles', 'clothing', 'accessories', 'seed')


def composer_config(config):
    """Les champs que lit le compositeur ; les palettes passent à part."""
    data = config.to_dict()
    return {key: data[key] for key in COMPOSER_FIELDS}


# Réglages des gabarits que le code de Portrait64 écrit en dur, transcrits ici.
SHOULDER_HALF = {'toddler': 12}                       # hair_fit.fit_hair : 12 pour le bébé, 14 sinon
CLOTHES_SQUEEZE = {'toddler': {'from': [4, 60], 'to': [8, 56]}}   # composer._clothes
BEARD_WARP = {'elder': False}                         # composer._beard : barbes dessinées sur le vieux
CLEARED = {'elder': ['sideburns', 'moustache', 'beard']}          # composer.render_layers
NO_DRAWN_WRINKLES = {'elder'}                         # composer._details : rides dessinées sur le vieux
EYELASHES = {'youth', 'toddler'}                      # composer.render_layers : cils des filles
FRAME_EXTRA = {                                       # framing.body_axes, neck_map, _collar_underpainting
    'elder': {'neck': 56, 'underpainting': 53, 'rebuildClothes': False},
    'toddler': {'neck': 60, 'underpainting': None, 'rebuildClothes': True},
}

rigs = {}
for name in comp.RIG_PATHS:
    rig = comp.load_rig(name)
    directory = comp.ROOT / comp.RIG_PATHS[name]
    manifest = comp._json(directory / 'manifest.json')
    entries = manifest.get('layers', manifest.get('layer_order', []))
    files = {item['name']: directory / item['file'] for item in entries}
    rig_table = table(rig.metadata)
    parts = [{'name': part.name, 'group': part.group, 'layer': png_layer(files[part.name]),
              'table': rig_table} for part in rig.parts]
    features = {}
    registry = fa._registry()['rigs'][name]['features']
    for category, values in registry.items():
        features[category] = {}
        for value, entry in values.items():
            if value == getattr(rig.defaults, category):
                continue  # le défaut du gabarit vient de ses propres calques : jamais lu
            meta = json.loads((fa.LIBRARY / entry['metadata']).read_text(encoding='utf-8'))
            item = {'layer': png_layer(fa.LIBRARY / entry['file']), 'table': table(meta)}
            if category == 'ears':
                item['clear'] = png_layer(fa.LIBRARY / entry['clear_mask'])
            features[category][value] = item
    frame = fr.FRAMES.get(name)
    framing = None
    if frame is not None:
        source, target = fr.body_axes(rig, frame)
        extra = FRAME_EXTRA[name]
        framing = {
            'scale': frame.scale,
            'chin': number(frame.chin),
            'body': {'source': [number(v) for v in source], 'target': [number(v) for v in target]},
            'neck': extra['neck'],
            'underpainting': extra['underpainting'] if extra['underpainting'] is not None
            else number(frame.neck_base),
            'rebuildClothes': extra['rebuildClothes'],
            'native': {},  # rempli avec les tracés
        }
    rigs[name] = {
        'eyes': [point(p) for p in rig.eyes],
        'nose': point(rig.nose),
        'mouth': point(rig.mouth),
        'chin': rig.chin,
        'ears': [point(p) for p in rig.ears],
        'defaults': composer_config(rig.defaults),
        'parts': parts,
        'features': features,
        'jaw': jaw_table(rig),
        'shoulderHalf': SHOULDER_HALF.get(name, 14),
        'clothesSqueeze': CLOTHES_SQUEEZE.get(name),
        'beardWarp': BEARD_WARP.get(name, True),
        'cleared': CLEARED.get(name, []),
        'frame': framing,
        'drawn': {},
        'eyelashes': None,
    }

# Bibliothèques : coiffures, habits, barbes (composer._hair, _clothes, _beard).
HAIR_FIT = {'rase': 'scanline', 'chauve': 'none'}    # hair_fit.fit_hair : le ras suit le crâne
hair = {}
for style in CHOICES['hairstyle']:
    fit = HAIR_FIT.get(style, 'volume')
    if fit == 'none':
        hair[style] = {'fit': 'none'}
        continue
    directory = comp.ROOT / 'prototypes/hair-library' / style
    meta = comp._json(directory / 'metadata.json')
    hair[style] = {'fit': fit, 'table': table(meta), 'back': png_layer(directory / 'back-roles.png'),
                   'front': png_layer(directory / 'front-roles.png')}

clothes = {}
for style in CHOICES['clothing']:
    directory = comp.ROOT / 'prototypes/clothes-library' / style
    meta = comp._json(directory / 'metadata.json')
    clothes[style] = {'table': table(meta), 'body': png_layer(directory / 'body-roles.png'),
                      'collar': png_layer(directory / 'collar-roles.png')}

BEARD_TIP = {'barbe_longue': 10, 'bouc': 5}          # composer._beard : pointe sous le menton, 1 sinon
beards = {}
beard_dir = comp.ROOT / 'prototypes/elder/decomposition'
beard_manifest = comp._json(beard_dir / 'manifest.json')
beard_table = table(comp._json(comp.ROOT / 'masters/elder/metadata.json'))
for beard, variant in beard_manifest['variants'].items():
    if beard == 'aucune':
        continue
    beards[beard] = {'table': beard_table, 'tip': BEARD_TIP.get(beard, 1),
                     'layers': [[group, png_layer(beard_dir / f)] for group, f in variant['files'].items()]}

buzz_reference = png_layer(comp.ROOT / 'prototypes/adult/decomposition/layers/20_barehead.png')

# --- 3. Tracés de Pillow, cuits en calques de rôles ------------------------------------------
# Chaque tracé est dessiné seul par Pillow, pour chaque gabarit, avec une peau témoin dont les
# quatre tons ne servent à rien d'autre : chaque pixel retrouve ainsi son rôle (contour, une ancre
# de la peau, ou une couleur fixe des accessoires).

SENTINEL = ('#010203', '#040506', '#070809', '#0A0B0C')
SENT_RGB = [rt._rgb(s) for s in SENTINEL]
OUT_RGB = rt._rgb(pal.OUTLINE)
light_skin = [rt._rgb(s) for s in pal.SKIN['claire']]
original_skin = comp.SKIN
comp.SKIN = dict(pal.SKIN)
comp.SKIN['claire'] = SENTINEL

DRAWN_LITERAL_FIRST = 200
drawn_literals = {}
drawn_roles = {1: {'op': 'anchor', 'material': 'outline', 'slot': 0}}
for slot in range(4):
    drawn_roles[10 + slot] = {'op': 'anchor', 'material': 'skin', 'slot': slot}
preview = {0: (0, 0, 0), 1: OUT_RGB}
for slot in range(4):
    preview[10 + slot] = light_skin[slot]


def role_of(rgb):
    if rgb == OUT_RGB:
        return 1
    if rgb in SENT_RGB:
        return 10 + SENT_RGB.index(rgb)
    if rgb not in drawn_literals:
        index = DRAWN_LITERAL_FIRST + len(drawn_literals)
        if index > 255:
            raise SystemExit('trop de couleurs littérales dessinées')
        drawn_literals[rgb] = index
        drawn_roles[index] = {'op': 'literal', 'value': list(rgb)}
        preview[index] = rgb
    return drawn_literals[rgb]


DRAWN_DIR = REPO / 'assets' / 'portraits' / 'drawn'
cooked = []  # (chemin relatif, image P)


def cook(image, rel):
    roles = []
    pixels = image.get_flattened_data() if hasattr(image, 'get_flattened_data') else image.getdata()
    for r, g, b, a in pixels:
        if a not in (0, 255):
            raise SystemExit(f'alpha partiel dans {rel}')
        roles.append(0 if a == 0 else role_of((r, g, b)))
    if not any(roles):
        return None
    out = Image.new('P', (64, 64), 0)
    out.putdata(roles)
    cooked.append((rel, out))
    key = 'drawn/' + rel
    layer_index[key] = len(layers)
    layers.append({'file': key, 'source': None})
    return layer_index[key]


opaque = Image.new('RGBA', (64, 64), (255, 255, 255, 255))
NECK_ITEMS = ('foulard', 'collier')                   # composer._accessories, dans l'ordre du tracé
HEAD_ITEMS = ('boucles', 'lunettes', 'cache_oeil', 'chapeau', 'diademe')
NATIVE = ('lunettes',)                                # composer.render_layers : tracées après le cadrage
for name in comp.RIG_PATHS:
    rig = comp.load_rig(name)
    base = replace(rig.defaults, skin='claire', freckles=False, wrinkles='aucune', scar='aucune',
                   accessories=())
    drawn = {'wrinkles': {}, 'scar': {}, 'neck': {}, 'head': {}}
    if name not in NO_DRAWN_WRINKLES:
        for wrinkles in ('legeres', 'marquees'):
            if comp.choose_rig(replace(base, wrinkles=wrinkles)) != name:
                continue  # l'homme aux rides marquées est le gabarit du vieux
            layer = cook(comp._details(replace(base, wrinkles=wrinkles), rig, opaque, False),
                         f'{name}/wrinkles-{wrinkles}.png')
            if layer is not None:
                drawn['wrinkles'][wrinkles] = layer
    for scar in ('joue', 'sourcil', 'nez'):
        layer = cook(comp._details(replace(base, scar=scar), rig, opaque, False), f'{name}/scar-{scar}.png')
        if layer is not None:
            drawn['scar'][scar] = layer
    for item in NECK_ITEMS:
        layer = cook(comp._accessories(replace(base, accessories=(item,)), rig, True), f'{name}/neck-{item}.png')
        if layer is not None:
            drawn['neck'][item] = layer
    framed = name in fr.FRAMES
    for item in HEAD_ITEMS:
        if framed and item in NATIVE:
            continue
        layer = cook(comp._accessories(replace(base, accessories=(item,)), rig, False),
                     f'{name}/head-{item}.png')
        if layer is not None:
            drawn['head'][item] = layer
    if framed:
        rigs[name]['frame']['native']['lunettes'] = cook(fr._native_glasses(rig, fr.FRAMES[name]),
                                                          f'{name}/native-lunettes.png')
    if name in EYELASHES:
        # composer.render_layers : deux traits de contour au coin extérieur de chaque œil.
        lashes = comp.empty()
        pen = ImageDraw.Draw(lashes)
        for side, (x, y) in zip((-1, 1), rig.eyes):
            outside = int(round(x)) + side * 3
            pen.line([(outside - side, int(round(y)) - 2), (outside, int(round(y)) - 3)], fill=pal.OUTLINE)
        rigs[name]['eyelashes'] = {'sex': 'female', 'layer': cook(lashes, f'{name}/eyelashes.png')}
    rigs[name]['drawn'] = drawn
comp.SKIN = original_skin

drawn_table = add_table({
    'eye': None, 'irisBase': None, 'irisLight': None,
    'roles': [[index, recipe_id(drawn_roles[index])] for index in sorted(drawn_roles)],
})

# --- 4. Écriture des calques -------------------------------------------------------------------

PORTRAIT_DIR = REPO / 'assets' / 'portraits' / 'portrait64'
for directory in (PORTRAIT_DIR, DRAWN_DIR):
    if directory.exists():
        shutil.rmtree(directory)
for entry in layers:
    if entry['source'] is None:
        continue
    target = REPO / 'assets' / 'portraits' / entry['file']
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(entry['source'], target)
palette = []
for index in range(256):
    palette.extend(preview.get(index, (0, 0, 0)))
for rel, image in cooked:
    image.putpalette(palette)
    target = DRAWN_DIR / rel
    target.parent.mkdir(parents=True, exist_ok=True)
    image.save(target, transparency=0)
layer_list = [{'file': entry['file'],
               'sha256': sha256_bytes((REPO / 'assets' / 'portraits' / entry['file']).read_bytes())}
              for entry in layers]

# --- 5. data/portrait64.json -----------------------------------------------------------------------

data = {
    'source': {
        'title': 'Portrait64',
        'author': 'FrBaz',
        'url': URL,
        'commit': COMMIT,
        'python': platform.python_version(),
        'pillow': PIL.__version__,
        'files': {},  # rempli à la fin : tous les JSON lus
    },
    'size': 64,
    'outline': hex_norm(pal.OUTLINE),
    # Reflet de l'iris clair d'une table sans tons d'iris écrits (runtime.role_table).
    'highlight': hex_norm('#FFF4D9'),
    'choices': {key: list(values) for key, values in CHOICES.items()
                if key not in ('skin', 'hair_color', 'eye_color', 'clothing_color')},
    'accessories': list(ACCESSORIES),
    # composer.choose_rig : la première règle qui convient donne le gabarit.
    'select': [
        {'rig': 'toddler', 'when': {'age': '0-3'}},
        {'rig': 'youth', 'when': {'age': '3-15'}},
        {'rig': 'woman', 'when': {'sex': 'female'}},
        {'rig': 'elder', 'when': {'wrinkles': 'marquees'}},
        {'rig': 'adult', 'when': {}},
    ],
    # Contrat des indices de rôles (runtime.py, framing.py, hair_fit.py).
    'roles': {
        'skin': [[10, 13], [100, 113]],
        'glint': 42,
        'eye': [40, 44, 45, 46],
        'iris': {'base': 44, 'dark': 45, 'light': 46},
    },
    # Iris clair sans tons écrits : round(iris × 0,7 + reflet × 0,3) (runtime.role_table).
    'irisLight': [0.7, 0.3],
    'groups': {
        # Groupes vidés quand la coiffure ou l'habit diffèrent du défaut du gabarit.
        'hair': ['hair_front', 'hair_back', 'hair_shadow'],
        'clothing': ['body', 'clasp'],
        # Traits pris à la bibliothèque quand ils diffèrent du défaut.
        'features': ['eyes', 'nose', 'mouth', 'eyebrows', 'ears'],
        'freckles': 'freckles',
        # Groupes dessinés qui n'existent qu'avec leur accessoire.
        'accessories': {'boucles': 'earrings', 'collier': 'necklace'},
        # Masque de la tête qui borne les détails : calques dont le nom contient l'un de ces mots.
        'headMask': ['head', 'eye', 'nose', 'mouth', 'brow'],
        # Cadrage : groupes échantillonnés par la carte de la tête, et par celle du cou.
        'framedHead': sorted(fr.HEAD_GROUPS),
        'framedNeck': ['neck', 'neck_accessories', 'necklace'],
        # Sous-peint du col : l'habit, puis ce qui borne son ouverture ; l'habit refait du bébé
        # remplace ses groupes, et son col se pose après le cou s'il n'en a pas.
        'garment': ['body', 'collar'],
        'coverage': ['head', 'neck'],
        'underpaintingBefore': 'neck',
        'collarAfter': 'neck',
        # Accessoires natifs des gabarits cadrés, tracés avant les accessoires de la tête.
        'nativeBefore': 'head_accessories',
        # Le crâne reçoit la mâchoire, l'ombre du chapeau et le masque des oreilles ; le chapeau
        # coupe les cheveux ; les reflets des yeux se reposent après le cadrage.
        'skull': 'head',
        'hatCut': ['hair_front', 'hair_back'],
        'eyes': 'eyes',
        # Groupes des deux calques des bibliothèques.
        'hairLayers': {'back': 'hair_back', 'front': 'hair_front'},
        'clothesLayers': {'body': 'body', 'collar': 'collar'},
    },
    # composer.render_layers : l'ordre des calques ; « drawn » désigne les tracés cuits, rangés
    # dans le groupe que nomme l'étape.
    'order': [
        {'group': 'hair_back', 'if': 'hairChanged'},
        {'group': 'body'},
        {'group': 'hair_back', 'if': 'hairKept'},
        {'group': 'neck'}, {'group': 'collar'}, {'group': 'head'}, {'group': 'ears'},
        {'group': 'hair_shadow'},
        {'group': 'eyes'}, {'group': 'nose'}, {'group': 'mouth'}, {'group': 'eyebrows'},
        {'group': 'freckles'},
        {'group': 'eyelashes', 'drawn': 'eyelashes'},
        {'group': 'clasp'},
        {'group': 'details', 'drawn': 'details'},
        {'group': 'neck_accessories', 'drawn': 'neck'},
        {'group': 'necklace'}, {'group': 'sideburns'}, {'group': 'moustache'}, {'group': 'beard'},
        {'group': 'hair_front'}, {'group': 'earrings'},
        {'group': 'head_accessories', 'drawn': 'head'},
        {'group': 'extra'},
    ],
    'drawnOrder': {'neck': list(NECK_ITEMS), 'head': list(HEAD_ITEMS)},
    # composer._details : taches tirées autour de chaque œil (5 des 21 points), puis rides et
    # cicatrice ; rôles de la table des tracés (12 ombre profonde, 11 ombre).
    'details': {
        'order': ['freckles', 'wrinkles', 'scar'],
        'freckles': {'columns': [-3, 3], 'rows': [5, 6, 7], 'count': 5, 'deep': 0.25,
                     'deepRole': 12, 'shadeRole': 11},
    },
    # composer.render_layers : bord du chapeau à int(yeux) - 10, ombre sur la peau aux rangées
    # +4 et +5, cheveux coupés jusqu'à int(yeux) - 8.
    'hat': {'accessory': 'chapeau', 'brim': -10, 'shadow': [[4, 0.28], [5, 0.15]], 'shadowSlot': 1,
            'hairCut': -8},
    # composer._jaw : la bande centrale de ±3 garde ses pixels.
    'jawCore': 3,
    # hair_fit.fit_hair : rangées de la bibliothèque (sommet du crâne, yeux, menton, bas) et ses
    # colonnes (bord, tempes, milieu) ; le crâne commence 5 rangées au-dessus des yeux ; les
    # tempes vont du crâne + 5 aux yeux − 3, élargies d'un pixel ; les mèches longues rejoignent
    # les épaules sous les yeux + 2. Le ras suit chaque rangée du crâne de l'homme : rangées 5 à 25,
    # lues à round(8 + (y − 5) × 19 / 24), colonnes 17 à 47.
    'hairFit': {
        'rows': [5, 29, 48, 63],
        'columns': [0, 18, 32, 46, 63],
        'skull': 5, 'templeTop': 5, 'templeBottom': 3, 'templeMargin': 1, 'blend': 2,
        'scanline': {'layer': buzz_reference, 'rows': [5, 25], 'source': [8, 19, 24],
                     'columns': [17, 47]},
    },
    # composer._clothes : encolure de la bibliothèque à la rangée 48.
    'clothesFit': {'neckline': 48},
    # composer._beard : rangées de la bibliothèque (haut, yeux, bouche, pointe, bas), abscisses
    # de ses yeux.
    'beardFit': {'rows': [0, 23, 35, 52, 63], 'eyes': [24, 38]},
    # framing._restore_eye_glints : reflet cherché à ±2, reposé à ±1.
    'glints': {'existing': 2, 'search': 1},
    # framing._collar_underpainting.
    'underpainting': {
        'above': 2, 'end': 61, 'columns': [16, 48], 'width': 12, 'minHalf': 4, 'fallbackHalf': 6,
        'skinRows': 1, 'shade': 0.6, 'lightFrom': 34, 'mix': [0.18, 0.08],
        'slots': {'shade': 1, 'base': 0, 'light': 3, 'lining': 2},
    },
    'layers': layer_list,
    'tables': tables,
    'drawnTable': drawn_table,
    'recipes': recipes,
    'hair': hair,
    'clothes': clothes,
    'beards': beards,
    'rigs': rigs,
}

# --- 6. Références : contrôle, extension, oracle libre --------------------------------------------

# Les palettes de l'auteur (portrait64/palettes.py) : celles des cas de contrôle et de
# l'extension, que le test de fidélité donne au compositeur.
reference = {'commit': COMMIT, 'pillow': PIL.__version__,
             'palettes': {'skin': {k: [hex_norm(c) for c in v] for k, v in pal.SKIN.items()},
                          'hair': {k: [hex_norm(c) for c in v] for k, v in pal.HAIR.items()},
                          'cloth': {k: [hex_norm(c) for c in v] for k, v in pal.CLOTH.items()},
                          'eyes': {k: [hex_norm(c) for c in v] for k, v in pal.EYES.items()}},
             'cases': [], 'bases': {}, 'extension': [], 'free': []}
for case in control['cases']:
    config = PortraitConfig.from_dict(case['config'])
    item = {'label': case['label'], 'group': case['group'], 'config': case['config'],
            'sha256': case['rgba_sha256']}
    if draws_freckles(config):
        item['sha256WithoutFreckles'] = sha_without_freckles(config)
    reference['cases'].append(item)

# Extension : les 128 jeux d'accessoires de chaque gabarit, rides × cicatrices, coiffures ×
# chapeau et lunettes, habits × collier et foulard, formes × couleurs d'yeux ; barbes × coiffures
# chez l'homme et le vieux. Chaque cas est écrit par son écart au défaut de son gabarit.
extension = []
for name in comp.RIG_PATHS:
    defaults = comp.load_rig(name).defaults
    reference['bases'][name] = defaults.to_dict()
    base = replace(defaults, accessories=())
    variants = []
    for n in range(len(ACCESSORIES) + 1):
        for subset in itertools.combinations(ACCESSORIES, n):
            variants.append(('accessoires', {'accessories': subset}))
    for wrinkles in CHOICES['wrinkles']:
        for scar in CHOICES['scar']:
            variants.append(('rides', {'wrinkles': wrinkles, 'scar': scar}))
    for style in CHOICES['hairstyle']:
        for items in ((), ('chapeau',), ('lunettes',), ('chapeau', 'lunettes')):
            variants.append(('coiffures', {'hairstyle': style, 'accessories': items}))
    for clothing in CHOICES['clothing']:
        for items in ((), ('collier',), ('foulard',)):
            variants.append(('habits', {'clothing': clothing, 'accessories': items}))
    for eyes in CHOICES['eyes']:
        for colour in CHOICES['eye_color']:
            variants.append(('yeux', {'eyes': eyes, 'eye_color': colour}))
    if name in ('adult', 'elder'):
        for beard in CHOICES['beard']:
            for style in CHOICES['hairstyle']:
                variants.append(('barbes', {'beard': beard, 'hairstyle': style}))
    for kind, changes in variants:
        config = replace(base, **changes)
        full = config.to_dict()
        diff = {key: value for key, value in full.items() if value != reference['bases'][name][key]}
        item = {'rig': name, 'kind': kind, 'changes': diff, 'sha256': rendered_sha(config)}
        if draws_freckles(config):
            item['sha256WithoutFreckles'] = sha_without_freckles(config)
        extension.append(item)
reference['extension'] = extension

# Oracle libre : des ancres hors des palettes de l'auteur (crans de gris du jeu, tons tirés au
# hasard), ajoutées aux palettes de Portrait64 le temps du rendu, et rangées avec chaque cas.
rnd = random.Random(20261122)
added = {'skin': pal.SKIN, 'hair_color': pal.HAIR, 'clothing_color': pal.CLOTH, 'eye_color': pal.EYES}
counts = {key: 0 for key in added}


def add_palette(kind, values):
    counts[kind] += 1
    name = f'libre_{kind}_{counts[kind]}'
    added[kind][name] = tuple(values)
    return name


def random_hex():
    return '#%02X%02X%02X' % tuple(rnd.randrange(256) for _ in range(3))


grey, white = pal.HAIR['gris'], pal.HAIR['blanc']
game_hair = []
for allele in ('noir', 'chatain', 'blond', 'roux'):
    tones = pal.HAIR[allele]
    game_hair += [allele, add_palette('hair_color', (grey[0], grey[1], tones[2]))]
game_hair += ['gris', 'blanc']
free_skin = [add_palette('skin', [random_hex() for _ in range(4)]) for _ in range(6)]
free_hair = [add_palette('hair_color', [random_hex() for _ in range(3)]) for _ in range(6)]
free_cloth = [add_palette('clothing_color', [random_hex() for _ in range(4)]) for _ in range(6)]
free_eyes = [add_palette('eye_color', [random_hex() for _ in range(2)]) for _ in range(6)]
for key in added:
    p64config.CHOICES[key] = tuple(added[key])

free = []
for index in range(120):
    age = rnd.choice(('0-3', '3-15', '15+', '15+', '15+'))
    sex = rnd.choice(('male', 'female'))
    config = PortraitConfig(
        age=age, sex=sex,
        skin=rnd.choice(tuple(pal.SKIN)[:6] + tuple(free_skin)),
        hair_color=rnd.choice(game_hair + free_hair),
        eye_color=rnd.choice(('marron', 'vert', 'bleu') + tuple(free_eyes)),
        jaw=rnd.choice(CHOICES['jaw']), nose=rnd.choice(CHOICES['nose']),
        eyes=rnd.choice(CHOICES['eyes']), eyebrows=rnd.choice(CHOICES['eyebrows']),
        mouth=rnd.choice(CHOICES['mouth']), ears=rnd.choice(CHOICES['ears']),
        hairstyle=rnd.choice(CHOICES['hairstyle']),
        beard='aucune' if age != '15+' or sex == 'female' else rnd.choice(CHOICES['beard']),
        wrinkles='aucune' if age != '15+' else rnd.choice(CHOICES['wrinkles']),
        scar=rnd.choice(CHOICES['scar']), freckles=rnd.random() < 0.3,
        clothing=rnd.choice(CHOICES['clothing']),
        clothing_color=rnd.choice(tuple(pal.CLOTH)[:8] + tuple(free_cloth)),
        accessories=tuple(rnd.sample(ACCESSORIES, rnd.randrange(4))),
        seed=rnd.randrange(1 << 30))
    free.append(('jeu', config))
for index in range(80):
    config = replace(PortraitConfig.random(7000 + index), skin=rnd.choice(free_skin),
                     hair_color=rnd.choice(free_hair), clothing_color=rnd.choice(free_cloth),
                     eye_color=rnd.choice(free_eyes))
    free.append(('hasard', config))
for kind, config in free:
    item = {'kind': kind, 'config': config.to_dict(),
            'anchors': {'skin': [hex_norm(v) for v in pal.SKIN[config.skin]],
                        'hair': [hex_norm(v) for v in pal.HAIR[config.hair_color]],
                        'cloth': [hex_norm(v) for v in pal.CLOTH[config.clothing_color]],
                        'eye': [hex_norm(v) for v in pal.EYES[config.eye_color]]},
            'sha256': rendered_sha(config)}
    if draws_freckles(config):
        item['sha256WithoutFreckles'] = sha_without_freckles(config)
    reference['free'].append(item)

data['source']['files'] = {str(path.relative_to(CLONE)): sha256_bytes(path.read_bytes())
                           for path in sorted(json_read)}

# --- 7. Registre des écarts (ADR 0023, § 4) --------------------------------------------------------

# Le perfectionnement corrige Portrait64 par le registre, que l'import lit sans l'écrire. Une valeur
# d'origine qui n'est plus celle de Python, un calque retouché dont la SHA-256 n'est plus celle du
# registre : l'import refuse, plutôt que d'appliquer une correction à autre chose que ce qu'elle
# corrige.
MISSING = object()
registry = json.loads((REPO / 'tools' / 'portrait64' / 'divergences.json').read_text(encoding='utf-8'))
for entry in registry['entries']:
    for layer in entry.get('layers', []):
        digest = sha256_bytes((REPO / 'assets' / 'portraits' / layer['file']).read_bytes())
        if digest != layer['after']:
            raise SystemExit(f'{layer["file"]} : SHA-256 {digest}, le registre dit {layer["after"]}.')
        if layer['from'] is None:
            data['layers'].append({'file': layer['file'], 'sha256': digest})
            continue
        matches = [item for item in data['layers'] if item['file'] == layer['from']]
        if len(matches) != 1 or matches[0]['sha256'] != layer['before']:
            raise SystemExit(f'{layer["from"]} : calque d’origine absent, ou changé depuis le registre.')
        matches[0].update(file=layer['file'], sha256=digest)
    for change in entry.get('data', []):
        node = data
        for key in change['path'][:-1]:
            node = node[key]
        last = change['path'][-1]
        present = isinstance(node, list) or last in node
        current = node[last] if present else MISSING
        if current != change.get('from', MISSING):
            raise SystemExit(f'{".".join(map(str, change["path"]))} : la valeur d’origine a changé '
                             f'(correction « {entry["name"]} »).')
        node[last] = change['to']

(REPO / 'data' / 'portrait64.json').write_text(
    json.dumps(data, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
# Mise en forme de Prettier, comme les autres fichiers de data/ : un import refait donne les
# mêmes octets.
formatted = subprocess.run(['npx', 'prettier', '--write', 'data/portrait64.json'], cwd=REPO,
                           capture_output=True, text=True)
if formatted.returncode != 0:
    print('Prettier n’a pas tourné : lancer « npx prettier --write data/portrait64.json ».')


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


# Une entrée par ligne : un cas qui change ne change que sa ligne.
lines = ['{']
scalars = [key for key, value in reference.items() if not isinstance(value, (list, dict))]
for key in scalars:
    lines.append(f'{compact(key)}:{compact(reference[key])},')
lines.append(f'"palettes":{compact(reference["palettes"])},')
lines.append(f'"bases":{{')
lines.append(',\n'.join(f'{compact(name)}:{compact(base)}' for name, base in reference['bases'].items()))
lines.append('},')
for position, key in enumerate(('cases', 'extension', 'free')):
    lines.append(f'{compact(key)}:[')
    lines.append(',\n'.join(compact(item) for item in reference[key]))
    lines.append(']' + (',' if position < 2 else ''))
lines.append('}')
(REPO / 'tools' / 'portrait64').mkdir(parents=True, exist_ok=True)
(REPO / 'tools' / 'portrait64' / 'reference.json').write_text('\n'.join(lines) + '\n', encoding='utf-8')
json.loads((REPO / 'tools' / 'portrait64' / 'reference.json').read_text(encoding='utf-8'))

copied = [entry for entry in layers if entry['source'] is not None]
print(f'PNG copiés : {len(copied)} ({sum(e["source"].stat().st_size for e in copied)} octets)')
print(f'tracés cuits : {len(cooked)} ; couleurs fixes : {len(drawn_literals)}')
print(f'tables : {len(tables)} ; recettes : {len(recipes)} ; JSON lus : {len(json_read)}')
print(f'références : {len(reference["cases"])} cas, {len(extension)} de l’extension, '
      f'{len(reference["free"])} libres ; taches tirées : '
      f'{sum("sha256WithoutFreckles" in x for x in reference["cases"])}, '
      f'{sum("sha256WithoutFreckles" in x for x in extension)}, '
      f'{sum("sha256WithoutFreckles" in x for x in reference["free"])}')
