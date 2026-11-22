# Calques des portraits

Les calques de Portrait64, le générateur de portraits de l'auteur du jeu (dépôt [FrBaz/AvatarGenerator](https://github.com/FrBaz/AvatarGenerator), commit `cf1ab81` ; tâche 2b.9, ADR 0023), versés par `tools/portrait64-import/import.py`.

- `portrait64/` : les PNG que lit le rendu de Portrait64, copiés octet pour octet, au chemin qu'ils ont sous `portrait64/assets/` dans AvatarGenerator. Ce sont des PNG indexés de 8 bits (l'indice 0 est transparent, les autres sont des rôles) et des masques d'oreilles gris (0 ou 255). Leur palette PNG n'est qu'un aperçu, et elle n'est pas injective : le jeu lit les indices bruts (`decodeIndexed`, `tools/png.ts`), jamais les couleurs.
- `drawn/<gabarit>/` : les tracés de Pillow de Portrait64 (rides, cicatrices, accessoires, chapeau, lunettes natives, cils), cuits en calques indexés de rôles par l'import.

Ce que dit chaque calque (sa table de rôles, son gabarit, son groupe) est dans `data/portrait64.json`, avec la SHA-256 de chaque fichier. Aucun pixel n'est changé à l'import : une retouche se range dans `retouched/`, que l'import ne touche jamais, et s'inscrit au registre des écarts, `tools/portrait64/divergences.json` (ADR 0023, § 4). Le test des calques (`tools/portrait-atlas.test.ts`) refuse un fichier dont la SHA-256 n'est plus celle de l'import hors du registre.

Le dépôt AvatarGenerator est celui de l'auteur du jeu ; il n'a pas de fichier de licence, et aucun terme n'est ajouté ici (`CREDITS.md`, section « Portraits »).
