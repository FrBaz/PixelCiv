# Import de Portrait64

`import.py` verse dans PixelCiv le générateur de portraits Portrait64 de l'auteur du jeu (dépôt [FrBaz/AvatarGenerator](https://github.com/FrBaz/AvatarGenerator), commit `cf1ab81`) : ses calques, ses tables de rôles, ses recettes de couleurs et ses réglages (tâche 2b.9, ADR 0023). On le lance à la main, une fois ; ni le build ni l'intégration continue ne l'exécutent.

## Lancer l'import

Il faut Python 3.10 ou plus, Pillow de 10 à 13 (les versions qu'admet Portrait64) et un clone de lecture d'AvatarGenerator au commit `cf1ab81`. Depuis un dossier à soi, hors du clone :

```sh
python3 -I -B tools/portrait64-import/import.py <clone d'AvatarGenerator> <racine de PixelCiv>
```

`-I -B` : Python ignore le dossier courant et n'écrit aucun bytecode ; l'import ne crée rien dans le clone. Il refuse de travailler si le clone n'est pas au commit attendu, si la version de Pillow sort des bornes, ou si Python n'y retrouve pas les 411 empreintes de `review/rendered-cases.json` : une autre rastérisation de Pillow changerait les tracés cuits sans bruit. Il dure environ une minute.

## Ce qu'il écrit

- `assets/portraits/portrait64/…` : les 229 PNG que lit le rendu de Portrait64, copiés octet pour octet, au chemin qu'ils ont sous `portrait64/assets/` (PNG indexés de 8 bits et masques d'oreilles gris : leur palette n'est qu'un aperçu, le jeu lit les indices, `tools/png.ts`).
- `assets/portraits/drawn/<gabarit>/<tracé>.png` : les 57 tracés de Pillow (rides, cicatrices, foulard, collier, boucles, lunettes, cache-œil, chapeau, diadème, lunettes natives du bébé et du vieux, cils des filles), dessinés par Pillow lui-même avec une peau témoin, puis rangés en calques indexés : chaque pixel y porte son rôle (contour, ancre de la peau, ou couleur fixe des accessoires, rôles 200 et suivants).
- `data/portrait64.json` : tout ce que lit le compositeur (`src/gen/portrait64/`), validé par `src/core/data/portrait64.ts` : les choix, les gabarits résolus par les chargeurs de Portrait64 (repères, défauts, calques et groupes, mâchoires tabulées par Python, cadrage), les bibliothèques (coiffures, habits, barbes, traits), les tables de rôles et les recettes, l'ordre des calques, et les réglages que le code de Portrait64 écrit en dur, transcrits dans `import.py` avec leur fonction d'origine ; enfin le crédit, les versions de Python et de Pillow, et la SHA-256 de chaque calque et des 132 JSON sources. Le fichier passe par Prettier.
- `tools/portrait64/reference.json` : les palettes de l'auteur (`portrait64/palettes.py`), que le test de fidélité donne au compositeur ; les 411 cas de contrôle et leurs empreintes (plus, pour les 8 cas aux taches tirées, l'empreinte sans les taches) ; l'extension, 1 185 configurations écrites par leur écart au défaut de leur gabarit ; l'oracle libre, 200 configurations sur des ancres hors des palettes de l'auteur (crans de gris du jeu, tons tirés au hasard), ancres comprises.

Les 132 JSON d'origine (2,8 Mo de revues et de chemins de l'atelier de l'auteur) n'entrent pas dans le dépôt : seules leurs SHA-256.

## Ce qu'il ne touche jamais

`assets/portraits/retouched/` et `tools/portrait64/divergences.json` : les retouches du perfectionnement (ADR 0023, § 4) et leur registre y vivent. Un nouvel import refait `assets/portraits/portrait64/`, `assets/portraits/drawn/`, `data/portrait64.json` et `tools/portrait64/reference.json`, et rien d'autre ; le test de fidélité dit alors ce qui a changé.
