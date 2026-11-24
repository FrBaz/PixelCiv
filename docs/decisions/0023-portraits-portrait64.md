# ADR 0023 — Portraits : Portrait64 porté en TypeScript

Statut : accepté · 22 novembre 2026 · tâche 2b.9. Conçu sur un prototype hors du dépôt (patch, planches et mesures dans le dossier de conception de 2b.9), puis revu par une critique sceptique dont les changements requis sont appliqués ici (§ 7). Le premier temps, le portage fidèle, est réalisé sur la branche `claude/2b-9-portraits` (commits fb569cf à d6cd95c) ; le second, l'intégration à l'individu, ses palettes, le cache, la fiche et l'abandon du générateur maison, l'est aussi (ADR 0024 ; commits ff1b8df à la documentation). Reste à finir le perfectionnement (§ 4), dont les deux premiers tours sont réalisés (§ 4 bis et 4 ter), qui refera captures, mesures et ce document ; les questions de la dernière section restent soumises à l'auteur, leurs choix par défaut réalisés. Chromium rend en logiciel (SwiftShader) : ses temps disent le coût du processeur de ce conteneur à quatre cœurs, rien d'un vrai appareil.

## Contexte

La consigne de l'auteur fait foi (`docs/design/corrections-phase-2.md`) : abandonner le générateur maison, porter en TypeScript Portrait64 (dépôt FrBaz/AvatarGenerator), assembler ses calques PNG à l'exécution, recolorés par palettes, mettre le résultat en cache, puis polir les yeux et les lunettes des bébés et des vieillards et les mèches qui débordent, à l'aide de relecteurs sceptiques, « jusqu'à ce qu'il soit parfait ». Le PRD demande des palettes par rôles recolorées à l'exécution (REN-09) et des atlas générés à la compilation (AST-04) ; CLAUDE.md, des générateurs purs dans `src/gen`, sans `Math.random`, `Math.sin` ni aucune fonction approchée, et aucun contenu de jeu dans le code.

Portrait64 V3.1, au commit cf1ab81 :

- `renderer.render` → `composer.render_layers` → `framing.place_layers` ; une configuration de 20 champs ; cinq gabarits (bébé, jeune, femme, homme, et vieux, l'homme aux rides marquées), sans vieille ni rang ;
- des calques indexés de 64 × 64 à l'alpha binaire, chacun recoloré par sa table de rôles et des recettes (`anchor`, `literal`, `scale`, `mix`) sur les ancres des palettes de l'auteur ; des rééchantillonnages au plus proche (`warp`, `fit_hair`, mâchoire, cadrage du bébé et du vieux) ; des tracés de Pillow (chapeau, accessoires, rides, cicatrices, lunettes natives, cils) ; des taches tirées par MT19937 et SHA-256 ;
- le rendu lit 229 PNG (213 303 octets : 209 indexés, 20 masques d'oreilles gris) et 132 JSON (2,8 Mo) ; leur palette PNG n'est qu'un aperçu non injectif : décodés par le navigateur, ils perdraient leurs indices ;
- pièges : `round()` arrondit au pair (23 339 égalités sur les 411 cas de contrôle), `math.sin` dans les mâchoires, `int()` tronque, la rastérisation est celle de Pillow ;
- beaucoup de contenu vit dans le code de Python plutôt que dans ses données : noms d'options (`chauve`, `rase`, `barbe_longue`, `marquees`), constantes de gabarit (épaules, base du cou, habit resserré du bébé), repères des bibliothèques, réglages du chapeau, des cheveux et du col, couleur du reflet ;
- aucun fichier de licence ; le dépôt est celui de l'auteur, et il est public ; selon son README, les bases ont été « créées hors ligne avec un outil de génération d'images », puis corrigées et découpées à la résolution native.

## Décision

### 1. Les calques et les données, au build

- **Un import, une fois, hors du build** : `tools/portrait64-import/import.py` (Python ≥ 3.10, Pillow de 10 à 13), lancé à la main sur un clone d'AvatarGenerator ; ni le build ni l'intégration continue ne l'exécutent. Il refuse un clone qui n'est pas au commit cf1ab81, une version de Pillow hors des bornes de Portrait64, et un Python qui ne retrouve pas les 411 empreintes de `review/rendered-cases.json` : une autre rastérisation changerait les tracés sans bruit. Il appelle les chargeurs mêmes de Portrait64 (`load_rig`, `normalize_metadata`, défauts des gabarits, registre des traits) : les détours des données sont résolus par Python, non réécrits. Il note les versions de Python et de Pillow, et met `data/portrait64.json` en forme par Prettier : un import refait donne les mêmes octets (vérifié). Il ne touche jamais `assets/portraits/retouched/` ni `tools/portrait64/divergences.json`, où vivront les retouches.
- **Ce qui entre dans le dépôt** :
  - `assets/portraits/portrait64/…` : les 229 PNG que lit le rendu, copiés octet pour octet ;
  - `assets/portraits/drawn/<gabarit>/…` : les 57 tracés de Pillow, dessinés par Pillow avec une peau témoin puis rangés en calques indexés de rôles (contour, quatre ancres de la peau, 24 couleurs fixes des accessoires) ;
  - `data/portrait64.json`, validé par `src/core/data/portrait64.ts` (`Portrait64Schema`, distinct du futur schéma de `data/portraits.json`) : choix et accessoires ; règles du choix du gabarit ; contrat des rôles ; groupes et ordre des calques ; gabarits résolus (repères, défauts, calques et groupes, traits, mâchoires tabulées par Python, cadrage, tracés, cils, et les constantes de gabarit) ; bibliothèques (coiffures et leur mode d'ajustement, habits, barbes et leur pointe) ; les réglages que le code de Python écrit en dur, transcrits par l'import avec leur fonction d'origine ; 32 tables de rôles (couleur d'yeux témoin écrite en couleurs), 144 recettes ; contour, reflet ; crédit, versions, SHA-256 des 286 calques et des 132 JSON sources. 166 Ko. Les 132 JSON d'origine n'entrent pas ;
  - `tools/portrait64/reference.json`, près des tests : les palettes de l'auteur, les 411 cas de contrôle et leurs empreintes, l'extension et l'oracle libre (§ 3) ; `tools/portrait64/divergences.json`, le registre des écarts, vide.
- **Décodage** : `tools/png.ts` gagne `decodeIndexed` (types 0 et 3, 8 bits, non entrelacés), qui rend l'octet brut de chaque pixel, sans lire `PLTE` ni `tRNS` ; `decodeRgba` partage le défiltrage.
- **Atlas** : `tools/portrait-atlas.ts`, extension de Vite, module virtuel `virtual:portrait-atlas` (`src/render/portrait-atlas.d.ts`). Il valide les données, décode les 286 calques, refuse un rôle qu'une table ne déclare pas, un masque non binaire, un calque non indexé, et range chaque calque par sa boîte, un calque identique à un autre une seule fois (233 boîtes distinctes). Le jeu ne reçoit que les données du compositeur, sans provenance : 186 Ko, 41 Ko gzip, 34 Ko brotli, construits en 0,13 s. Le module ne se construit pas si `CREDITS.md` ne cite pas Portrait64, ni si `data/portraits.json` nomme une option, un accessoire ou un trait que les calques n'ont pas (ADR 0024, § 1). Au premier temps, aucun code du jeu ne l'importait : le paquet principal et celui du worker restaient identiques, octet pour octet, à ceux de 50288d5, et seul `licenses.txt` changeait. Depuis l'intégration, le moteur des portraits (`src/render/portraitEngine.ts`) l'importe, dans un bloc à part que le jeu charge au repos (ADR 0024, § 3) : 197,95 ko, 48,80 ko gzip ; chaque build du jeu le construit donc, et échoue sans le crédit (vérifié : « CREDITS.md ne cite pas Portrait64 », code de sortie 1).

### 2. Le compositeur

- `src/gen/portrait64/` : `types.ts`, `canvas.ts` (toile à l'alpha binaire : composer, c'est écraser), `recipes.ts` (recoloration), `sampling.ts` (interpolations, `warp`, `fit_hair`, mâchoire), `framing.ts` (cadrage), `compose.ts` (`composePortrait`, `renderLayers`, `probePortrait`, `validateConfig`, `chooseRig`), `atlas.ts` (calques dépliés de leurs boîtes à leur premier emploi). Il suit Python fonction par fonction.
- **Aucun état caché** (requis 1) : une table de couleurs se calcule pour un atlas et des palettes, et ne se garde que le temps d'un portrait. Le cache du prototype, indexé par le seul objet palettes, redonnait les couleurs d'un premier atlas à un second ; un test le refuse désormais. Si l'intégration veut garder des tables d'un portrait à l'autre, elle les garde elle-même dans `src/render`, indexées par l'atlas et les identifiants des palettes, et bornées comme le cache des portraits. Le dépliage des calques reste dans l'atlas qui l'a fait : il ne dépend que des boîtes et de leurs octets.
- **Rien du contenu dans le code** (requis 2) : options, repères, constantes de gabarit, réglages et couleurs viennent de `data/portrait64.json`. Restent dans le code, chacun pour sa raison :
  - la toile de 64 × 64, format des calques (les données l'énoncent ; le schéma exige 64), et son milieu, axe du cadrage ;
  - l'arithmétique de Python et les procédures elles-mêmes (`warp`, `fit_hair`, `_jaw`, cartes du cadrage, recherche des reflets, sous-peint du col, enchaînement de `render_layers`) : c'est l'algorithme porté, dont les paramètres sont des données ;
  - le rôle 0 transparent, convention des PNG indexés ;
  - la grammaire que le schéma déclare : conditions de l'ordre (`hairChanged`, `hairKept`), sortes de tracés (`eyelashes`, `details`, `neck`, `head`), modes d'ajustement (`none`, `volume`, `scanline`) ;
  - les noms des calques que le compositeur crée lui-même (`underpainting`, `native_<accessoire>`, `NN_framed_collar`) et le préfixe `NN_` des autres, repris de Python, dont dépend le masque de la tête ;
  - le nombre d'ancres de chaque matière (4, 3, 4, 1), interface des palettes ;
  - le nom du flux des taches, `portrait.freckles` (ADR 0003) ;
  - dans les tests seulement : noms de gabarits et d'accessoires de Portrait64, rôle 40 de la pupille, seuils des invariants.
- **Clé canonique** (second temps, facultatif 3 de la critique de l'intégration) : `portraitKey` donne la clé d'une configuration (choix dans l'ordre des données, accessoires triés, taches, graine effective), et `effectiveSeed` sa graine effective : celle de la configuration si le compositeur tire des taches (taches voulues, gabarit sans taches dessinées), 0 sinon. Le rendu et la clé partagent cette règle (`drawsFreckles`) ; le cache des portraits n'en recopie rien (ADR 0024, § 3).
- **Recoloration** : `scale` borne à 0..255, `mix` et `scale` arrondissent au pair ; des yeux autres que ceux du témoin d'une table, comparés par leurs couleurs, changent ses rôles 44 et 45, et 46 en iris clair (écart écrit, ou mêlé au reflet), comme dans Python ; le contour vient des données, sauf s'il est donné avec les palettes.
- **Entrée validée** : une option inconnue, un accessoire inconnu ou en double, des taches ou une graine mal typées, des palettes au mauvais nombre d'ancres, un trait absent du gabarit lèvent une erreur qui les nomme, choix possibles compris.
- **La sonde** (`probePortrait`) : les mêmes calques, rééchantillonnages et ordre que le portrait, chaque pixel portant le rôle et le groupe du calque qui l'a posé, calques en mode sonde compris ; de quoi mesurer les défauts (§ 4).

### 3. Les pièges, tranchés

- **`round()`** : `roundHalfEven` dans `src/core/dmath.ts` (plancher et soustraction exacts en IEEE 754), partout où Python arrondit. Arrondir au demi supérieur change 352 des 411 cas.
- **Mâchoires** : les décalages de chaque rangée, par gabarit et par forme, sont calculés par Python à l'import et rangés en données : le compositeur n'a pas de sinus.
- **`int()`** : `Math.trunc` ; `math.floor(v + .5)` devient `Math.floor(v + 0.5)` ; les rapports que Python écrit en fraction (19/24 du ras) restent des fractions dans les données, pour garder ses égalités.
- **Tracés de Pillow, cuits en calques** : aucune rastérisation à cloner ; le compositeur les empile dans l'ordre où Python les dessine et masque les détails par la tête.
- **Taches** : un flux de `src/core/rng.ts` tire 5 des 21 points de chaque joue et leur ton, au lieu de MT19937 et SHA-256 : un seul générateur (ADR 0003). Comme dans Python, le masque de la tête efface celles qui tombent hors du visage : il en reste au plus cinq par joue.
- **Fidélité obtenue** : au pixel près sur les 411 cas de contrôle (les 8 aux taches tirées comparés sans elles, à l'empreinte que Python donne sans elles) ; sur l'extension, 1 185 configurations écrites par leur écart au défaut de leur gabarit (les 128 jeux d'accessoires de chaque gabarit, rides × cicatrices, coiffures × chapeau et lunettes, habits × collier et foulard, formes × couleurs d'yeux, barbes × coiffures) ; sur l'oracle libre (facultatif 3), 200 configurations aux ancres hors des palettes de l'auteur (crans de gris du jeu, tons tirés au hasard), dont 31 aux taches tirées ; et sur les 411 cas rendus depuis le module de l'atlas. Aucune autre exception.

### 4. Le perfectionnement (second temps)

- **Ordre** (requis 3) : le perfectionnement vient avant la documentation finale et les captures. Après le dernier tour, mesures, captures avant et après (zooms 1, 2, 4 et 8 sur trois graines, carte inchangée prouvée au pixel près) et ADR se refont : l'« après » de la PR est le générateur final. Les ADR 0023 et 0024 sont acceptés pour ce qui est réalisé, le portage et l'intégration ; les questions qui bloquent le perfectionnement (colonne « Étape bloquée » des deux tableaux) attendent la réponse de l'auteur avant son premier tour, et leurs choix par défaut restent réalisés jusque-là.
- **Invariants automatiques** (requis 4) : `tools/portrait64/invariants.test.ts` mesure sur la sonde, pour 2 979 configurations (le défaut de chaque gabarit et chacune de ses options, chaque accessoire, chaque coiffure sous le chapeau et avec des lunettes, l'extension, soit 1 266 au premier temps ; puis, depuis l'intégration, celles que permet `data/portraits.json` : pour chaque classe d'âge et chaque sexe, le produit des habits, coiffures, barbes, bijoux et signes des rangs de chaque style, chaque trait tiré ou hérité, les rides légères et les taches, `dataSamples`) : (a) au moins 2 pixels d'iris et une pupille par œil, un pixel d'écart au plus ; (b) le centre de chaque verre à un demi-pixel au plus du centre de l'œil, les deux à la même hauteur, sur le visage ; (c) aucun cheveu au bord gauche, au bord droit ni en haut ; (d) aucune mèche avant sur l'œil (rôles 40 à 46), ni sur les joues du vieux ; (e) aucun fragment de cheveux de moins de 3 pixels (huit voisins, barbe comprise) ; (f) aucune couleur hors des palettes. Les échecs de Portrait64 au commit cf1ab81 sont rangés dans `tools/portrait64/invariants-known.json` : au premier temps, iris 264 (dont 204 chez le vieux), lunettes 53, bords 441, mèches 109, fragments 571, couleurs 0 ; avec les configurations des données, iris 970, lunettes 53, bords 696, mèches 959, fragments 1 383, couleurs 0, sans qu'aucun échec du premier temps ne disparaisse. Le test exige cette liste exacte : un échec nouveau est une régression, un échec corrigé oblige à la refaire (`UPDATE_INVARIANTS=1`).
- **Critère d'arrêt** : les invariants verts (la liste vide, ou ses restes acceptés par l'auteur), puis un tour de relecteurs qui ne confirme aucun défaut ; après cinq tours, l'auteur tranche.
- **Planches**, refaites à chaque tour par `tools/portrait-plates/`, que le perfectionnement versera (l'intégration a fait les siennes hors du dépôt : les mêmes individus avant et après à ×1, ×2, ×4 et ×8 sur trois graines, ADR 0024, § Mesures) : (a) les cinq gabarits à leur défaut, les filles, aînées et vieux, et la grille « l'âge se lit » (requis 6) ; (b) chaque option depuis le défaut de chaque gabarit ; (c) bébés et vieux de près, yeux et lunettes ; (d) les coiffures sur les gabarits, le bord de la toile marqué ; (e) 48 individus d'une vraie partie ; (f) pour chaque correction, avant et après, pixels changés marqués ; (g) palettes du jeu : chaque gabarit à son défaut croisé avec les 6 peaux, les 4 allèles de cheveux, les 4 crans de gris, les 3 couleurs d'yeux et chaque tissu porté ; (h) le produit des styles de `data/portraits.json` par gabarit et par sexe ; (i) les portraits à l'échelle de la fiche, sur PC (×2) et sur Pixel 5 (×5) (requis 5). Toute planche qui sert à un verdict est à ×8 au moins ; ses libellés gardent leurs accents (facultatif 7).
- **Tours** : trois relecteurs sceptiques par tour, avec une grille : deux yeux visibles et semblables, pupille et reflet ; lunettes centrées sur les yeux, dans le visage ; aucune mèche coupée par la toile, aucun fragment isolé, rien sur l'œil ; cou et col continus ; chapeau et cheveux accordés ; aucune couleur hors des palettes ; l'âge se lit. Chaque défaut cite sa planche, son portrait et ses pixels ; un coordinateur le confirme à ×8, ou le rejette.
- **Registre des écarts** (`tools/portrait64/divergences.json`) : chaque correction a un nom, sa raison, ses calques retouchés (rangés sous `assets/portraits/retouched/`, ancienne et nouvelle SHA-256) et ses cas, chacun avec sa nouvelle empreinte. Le test de fidélité refuse un cas qui diffère de Python hors du registre, une entrée périmée (le cas rend de nouveau Python) et un cas inconnu.
- **Lunettes posées sur les yeux réels** (facultatif 5) : reporté à la première correction, car il change l'image de Python : une règle d'ancrage dans les données (calque d'accessoire décalé d'un nombre entier de pixels vers le centre des rôles 40 à 46 après cadrage), mesurée par l'invariant (b).
- **Registre par zones** (facultatif 4) : réalisé au premier tour (ci-dessous) ; chaque entrée déclare ses gabarits et ses zones, et le test de fidélité vérifie qu'hors de ses zones chaque cas qu'elle change garde les pixels du compositeur fidèle, rendu par les données et les calques d'origine.

### 4 bis. Premier tour du perfectionnement (corrections)

Le premier tour a confirmé 21 défauts ; tous sont corrigés sur la branche `claude/2b-9-portraits` (commits 36ced65 à 15ee152), chacun par un calque retouché ou une règle déclarée en données, puis inscrit au registre. Le compositeur fidèle ne change pas : chaque règle est une clé facultative de `data/portrait64.json`, absente de l'import, sans effet quand elle manque ; défait, le registre rend l'image de Python pour les 1 796 cas de contrôle (vérifié à chaque commit), et un import refait redonne `data/portrait64.json` octet pour octet (vérifié à la fin du tour, 55 s).

- **Le registre, défaisable** (`tools/portrait64/registry.ts`) : une entrée par correction (nom, raison, gabarits, zones, calques retouchés ou ajoutés avec leurs SHA-256 avant et après, valeurs changées avec leur valeur d'origine), et l'empreinte de chaque cas changé, rangée à part : un cas peut changer par plusieurs corrections. `import.py` applique le registre après avoir vérifié chaque origine ; `revertData` le défait.
- **Les règles du perfectionnement** (`src/gen/portrait64/polish.ts`), appliquées une fois tout posé, cadrage compris, dans cet ordre :
  - `beardClip` : moustache et favoris rognés à la silhouette de la tête, des oreilles et de la barbe pleine, élargie d'un pixel (défaut 16) ;
  - `groups.yieldsTo` : la peau des sourcils, du nez, de la bouche et des taches dessinées ne se pose pas sur l'encre des yeux (défaut 3) ;
  - `eyesOverHair` : là où la mèche avant est au-dessus de tout et où l'encre des yeux ou des cils se verrait sans elle, cette encre se repose juste après la mèche, sous les accessoires (défaut 4, et les cils) ;
  - `hairCleanup` : les composantes visibles des cheveux détachées de la masse se retirent si elles font moins de 3 pixels, si une coiffure de la bibliothèque les laisse sous la ligne des yeux, ou si la coiffure du gabarit, dessinée sur son habit, les laisse sous la bouche (8 pixels au plus) sur un autre habit ; le ras n'est pas nettoyé (défauts 6, 13, 15) ;
  - `holeFill` : un trou enclos de 5 pixels au plus, qui borde le visage et seulement le visage ou les cheveux, prend l'ombre de la peau du crâne (rôle 107) (défaut 14) ;
  - et, hors de cet ordre : `frame.eyes` et `frame.eyelashes`, les yeux et les cils du bébé et du vieux tracés à la taille finale, qui remplacent au cadrage les calques réduits (défaut 2) ; `drawnClip`, le diadème cuit rogné au crâne, aux oreilles et aux cheveux déjà posés (défaut 21). Les calques des groupes que relisent ces règles gardent leurs rôles (`Layer.roles`), échantillonnés au cadrage par la même carte que leur image.
- **Le registre au premier tour** (gabarits ; cas changés en entrant) :

| Correction | Défauts | Moyen | Gabarits | Cas |
|---|---|---|---|---|
| vieux : peau sous la barbe d'origine | 1 | calque `elder/20_head` retouché, cinq trous du rôle majoritaire de leurs voisins | vieux | 353 |
| visage : trous des raccords bouchés | 14 | `holeFill` | tous | 299 |
| jeune : ombre de la frange avec sa coiffure | 10 | groupe `hair_shadow_top` (dans `groups.hair` et `groups.hatCut`) | jeune | 175 |
| bébé et vieux : yeux natifs | 2 | 10 calques d'yeux et 5 de cils ajoutés, `frame.eyes`, `frame.eyelashes` | bébé, vieux | 713 |
| traits : peau sous l'encre des yeux | 3 | `groups.yieldsTo` | tous | 608 |
| yeux et cils devant la mèche | 4 | `eyesOverHair` | tous | 212 |
| yeux « etroits » : pupille de l'œil droit | (a) | trois calques retouchés (homme, femme, jeune) | homme, femme, jeune | 49 |
| mèches : sommets sous le bord haut | 12 | quatre calques retouchés (femme, jeune, homme, crête) | tous | 598 |
| boucle : extrémités des boucles refermées | 11 | calque de la bibliothèque retouché | tous | 58 |
| femme : taches de contour du coin bas | 20 | calque `woman/20_barehead` retouché | femme | 345 |
| cheveux : fragments détachés retirés | 6, 13, 15 | `hairCleanup` | tous | 824 |
| boucles d'oreilles : pendues aux lobes | 5, 19 | deux tracés cuits retouchés (vieux, homme) | vieux, homme | 143 |
| jeune : lunettes sur les yeux | 9 | tracé cuit remonté d'une rangée | jeune | 101 |
| bébé et vieux : lunettes autour des yeux natifs | 7, 8 | lunettes natives retracées (bébé en gris) | bébé, vieux | 190 |
| moustache et favoris : rognés au visage | 16 | `beardClip` | tous | 68 |
| diadème : rogné au crâne | 21 | `drawnClip` | tous | 140 |

  En tout, 1 784 des 1 796 cas de contrôle ont une empreinte du registre (`tools/portrait64/divergences.json`) ; chaque entrée y dit sa raison. Les défauts 17 et 18 tiennent aux palettes du jeu, non à Portrait64 (ADR 0024, § 2).
- **Les invariants**, refaits ou ajoutés : (a) chaque œil montre au moins 4 pixels d'encre, une pupille, un reflet si sa forme d'origine en a un ; les deux yeux ont tous deux de l'iris ou aucun, au plus 2 pixels d'encre d'écart, leurs centres à un pixel en hauteur ; (b) les verres suivent la pente des yeux (même hauteur, ou penchés comme eux) ; (d) s'étend aux paupières et aux cils de la fille ; (e) comptait les pixels transparents comme des cheveux quand le portrait n'avait pas de barbe (code de groupe 0) : corrigé, ce qui a révélé 282 fragments, puis étendu aux amas détachés sous les yeux d'une coiffure de la bibliothèque ; le ras en est exempté ; (g) aucun trou enclos du visage ; (h) aucune encre de l'œil sous la peau d'un autre trait ; (i) rien d'opaque hors de la silhouette principale. Échecs connus, du premier temps à la fin du tour : iris 970 → 0, lunettes 53 → 19, bords 696 → 0, mèches 959 → 365, fragments 1 383 (1 665 une fois (e) corrigé) → 0, couleurs 0, trous 0, peau 0, îlots 0. Restent : les joues du vieux sous les cheveux longs (mèches, 361 cas du vieux et 4 de l'homme aux rides marquées, hors des défauts confirmés de ce tour) et des cheveux longs vus dans un verre de lunettes (19, aucun en jeu). Tests ajoutés : trous du visage sur les 2 925 combinaisons mâchoire × oreilles × barbe × coiffure ; yeux sur 525 configurations (gabarits, sexes des enfants, formes, coiffures, sourcils) ; cheveux aux bords et mèches orphelines sur 378 coiffures × habits ; boucles, lunettes, diadème et moustache.
- **Remarques hors liste**, non traitées : les sourcils du bébé restent décimés par le cadrage (points épars ; corrigé au second tour, § 4 ter) ; le coût d'un portrait passe d'environ 1,8 à 5,7 ms en moyenne (§ Mesures du premier tour), que le cache des portraits absorbe.

### 4 ter. Second tour du perfectionnement (corrections)

Le second tour (planches refaites à b7470d4 : gabarits, options, bébés et vieux de près, 200 individus d'une partie, 10 fiches dans Chromium sur PC et Pixel 5) a confirmé 12 défauts, dont cinq nés des corrections du premier tour (1, 6, 8, 11 et 12) ; tous sont corrigés sur la branche `claude/2b-9-portraits` (commits 9201014 à a38944e), chacun par un calque retouché ou ajouté, une clé facultative de `data/portrait64.json` ou une donnée des palettes du jeu, avec un test qui échoue sans la correction. Le compositeur fidèle ne change pas : défait, le registre rend toujours les 1 796 cas de Python, et un import refait redonne `data/portrait64.json` octet pour octet (vérifié à chaque commit, 58 s).

- **Règles nouvelles ou changées** (`src/gen/portrait64/polish.ts`, `compose.ts`), dans l'ordre du perfectionnement :
  - `beardClip` rend chaque pixel qu'il ôte s'il tombe dans un trou enclos du portrait rogné : seul le débord sur le fond extérieur reste ôté (défaut 12) ;
  - `beardSkinClip`, nouvelle, chez les seuls gabarits à barbe ajustée (`beardWarp` ; jamais le vieux) : les pixels de peau de la barbe pleine qu'aucun calque ne porte dessous et qu'un chemin de quatre voisins relie au fond extérieur s'ôtent, puis les contours de la barbe qui ne bordaient qu'eux (défaut 9) ; la peau de la barbe posée sur le cou ou le col reste ;
  - `hairCleanup.belowEyes` devient `{ maxSize }` : la règle des fragments sous les yeux n'ôte plus qu'une composante de 20 pixels de cheveux au plus (les poils de barbe qui la relient ne comptent pas) ; `foreignClothes.maxSize` passe de 8 à 24 (défauts 6 et 7) ;
  - `holeFill.chin`, nouvelle : un trou de 5 pixels au plus qui borde le cou et la tête ou la barbe, et seulement la tête, le cou, la barbe, la moustache, les favoris, la bouche, l'habit ou son col, prend l'ombre de la peau du crâne comme ceux du visage ; ceux que bordent aussi les cheveux restent (défaut 10) ;
  - hors de cet ordre : `frame.eyebrows`, les sourcils du bébé et du vieux tracés à la taille finale (10 calques, 5 styles), qui remplacent au cadrage le poil réduit au plus proche, le contexte de peau de « aucun » restant celui du calque réduit (défauts 2 et 3) ; `rigs.<gabarit>.drawn.headByEars`, des tracés de la tête propres à une forme d'oreilles, qui remplacent ceux de `drawn.head` (défaut 11).
- **Le registre au second tour** (cas changés : empreinte différente de celle du registre en début de tour ; chaque correction défaite seule, sur les 1 796 cas) :

| Défaut (gravité) | Cause | Entrée du registre | Moyen | Gabarits | Cas changés |
|---|---|---|---|---|---|
| 1 (moyenne) : yeux « tombants » de la bébé fille en croix | cils natifs du premier tour partant du sommet de la paupière, d'où descend le coin tombant | bébé et vieux : yeux natifs | `native-eyelashes-tombants.png` : cils montants ôtés, coin prolongé en (23, 30) et (41, 30) | bébé | 6 |
| 2 (mineure) : sourcils penchés d'une rangée au-dessus d'yeux natifs droits ; 3 (moyenne) : sourcils décimés par la réduction | pente d'une rangée des calques de l'auteur ; plus proche voisin à 0,67 et 0,76 | bébé et vieux : sourcils natifs (nouvelle) | `frame.eyebrows` : poil de niveau, symétrique par x' = 64 − x, à deux rangées des yeux natifs chez le bébé et une chez le vieux ; « fins » du bébé garde l'encre légère des ombres de la peau de l'auteur | bébé, vieux | 609 |
| 4 (moyenne) : duvet « court » du bébé lu gris, ou invisible sur peau foncée | recettes 90 à 99 des tables du bébé à 52 % de peau | bébé : duvet et sourcils aux tons des cheveux (nouvelle) | part de peau 0,52 → 0,25 | bébé | 285 |
| 5 (mineure) : pixel de cou égaré du jeune aux oreilles « petites » | bas du lobe de l'oreille de base dessiné dans le calque du cou, posé après les cheveux | jeune : lobe de l'oreille hors du cou (nouvelle) | (15, 34) passé, au même rôle, de `youth/15_neck` à `youth/25_ears` | jeune | 32 |
| 6 (grave) : pan de cheveux effacé derrière l'oreille « décollées » ou « pointues » | `belowEyes` sans borne (premier tour) | cheveux : fragments détachés retirés | `belowEyes.maxSize` 20 | bébé, vieux | 6 |
| 7 (mineure) : mèche en S de la femme « boucle » posée seule sur un autre habit que sa robe | 18 pixels, plus que `foreignClothes.maxSize` (8) | cheveux : fragments détachés retirés | `foreignClothes.maxSize` 24 | femme | 22 |
| 8 (moyenne) : premier cran (45-55 ans) strié de blanc | lumière au gris le plus clair (premier tour), que les reflets poussent au blanc | — (palettes du jeu) | `greying[0].portrait` par allèle (ADR 0024, § 2) | — | — |
| 9 (mineure) : bosses de peau de la barbe longue de l'homme | barbe du vieux ajustée à l'homme | barbe ajustée : peau sur le fond ôtée (nouvelle) | `beardSkinClip` | homme (et le jeune barbu d'un cas de contrôle) | 19 |
| 10 (moyenne) : V du fond sous le menton « pointu » | tête resserrée au-dessus d'un cou qui ne la suit pas | visage : trous des raccords bouchés | `holeFill.chin` | jeune, femme, homme | 38 |
| 11 (mineure) : boucle gauche dans le vide, oreilles « petites » | tracé des boucles pendu au lobe des « normales » (premier tour) | boucles d'oreilles : lobe court des oreilles « petites » (nouvelle) | `head-boucles-petites.png` (boucle gauche décalée d'un pixel vers la droite), `headByEars` | homme | 2 |
| 12 (mineure) : jours du fond entre les mèches et la joue de l'homme barbu | rognage de `beardClip` (premier tour) | moustache et favoris : rognés au visage | `beardClip` rend les trous enclos | homme | 7 |

  En tout, 786 cas changent au second tour (les sourcils natifs et le duvet en partagent 214), aucun ne revient à Python, et 1 784 des 1 796 cas gardent une empreinte du registre. Chaque cas changé est inscrit à l'entrée de chaque correction qui le change, dans ses gabarits et ses zones ; chaque entrée dit sa raison dans `tools/portrait64/divergences.json`. Les écarts à Python qu'ajoute ce tour sont tous voulus : le style de l'auteur est gardé (encre, ombres et rôles de ses tables, aucune couleur hors des palettes), seuls changent les artefacts de réduction, de superposition et de rognage.
- **Les invariants et les tests**, ajoutés ou étendus (tous échouent sur l'état d'avant leur correction) : `chevrons()`, aucun pixel des yeux natifs d'où partent deux branches de 2 pixels vers l'extérieur, cils compris (défaut 1) ; `browProblems()`, pour chaque style natif, autant d'encre de chaque côté à un pixel près, un seul amas par sourcil et des écarts égaux entre le poil et l'œil (défauts 2 et 3) ; le duvet du bébé plus près des cheveux que de la peau pour chaque teint et chaque allèle qui se distingue de la peau (défaut 4) ; aucun pixel du cou isolé ni îlot sur 630 configurations (défaut 5) ; chaque côté garde au moins 90 % des cheveux qu'il a avec les oreilles de base, sur 630 configurations (défaut 6) ; aucune mèche détachée sous la bouche, de toute taille (défaut 7) ; la règle du grisonnement par allèle, une lumière jamais plus sombre que la base, et pas plus de pixels presque blancs au premier cran qu'au cran 0 pour les allèles sombres (défaut 8) ; aucune peau de barbe sur le fond extérieur, le vieux inchangé (défaut 9) ; l'invariant (g) compte les trous du menton, sur les 2 925 combinaisons mâchoire × oreilles × barbe × coiffure (défaut 10) ; boucles sans îlot pour toutes les oreilles, sur l'habit du gabarit et la tunique (défaut 11) ; aucun trou neuf du rognage sur 450 hommes barbus (défaut 12). `samples()` avait déjà la mâchoire « pointu » de chaque gabarit. Les échecs connus ne bougent pas : lunettes 19 et mèches 365, ceux de la fin du premier tour.
- **Remarques hors liste** : le rognage rend à la moustache de l'homme des pixels que `holeFill` bouchait d'ombre de peau, comme (42, 37) : ce sont ceux de Python. Restent, comme chez Python, quatre trous d'un pixel entre le cou et la robe de l'homme, hors du jeu (aucun homme n'y porte la robe), et les jours entre une chevelure longue et le cou.

### 5. Crédits

- Le dépôt AvatarGenerator est celui de l'auteur du jeu (consigne du 15 novembre) : ce point est acquis, comme les planches l'ont été en 2b.5. Son lien est public (vérifié). `CREDITS.md`, section « Portraits » : « Portrait64 », générateur de portraits de l'auteur du jeu, <https://github.com/FrBaz/AvatarGenerator>, commit cf1ab81 ; calques copiés, puis retouchés selon `tools/portrait64/divergences.json` (retouches sous `assets/portraits/retouched/`) ; tables de rôles, recettes et réglages en données ; tracés cuits ; compositeur porté. Licence : dépôt de l'auteur du jeu, sans fichier de licence ; aucun terme n'est ajouté.
- **Contrôle** : le module de l'atlas ne se construit pas sans le lien dans `CREDITS.md` ; `licenses.txt` nomme Portrait64, chaque asset avec sa propre phrase (`AssetCredit.use`) ; `tools/credits.test.ts` vérifie la ligne et l'absence de tout terme de licence.

### 6. Tests du portage

- `tools/png.test.ts` : `decodeIndexed` sous les cinq filtres, indexé et gris ; deux palettes, l'une non injective, mêmes indices ; refus du RGB, du RGBA, du 16 bits, de l'entrelacé.
- `src/core/dmath.test.ts` : `roundHalfEven` aux égalités, à un ulp de la moitié, −0, grands entiers.
- `src/core/data/data.test.ts` : le schéma refuse clé inconnue, recette inconnue, ancre hors de sa palette, recette trop profonde, renvoi absent, option et gabarit inconnus, règle finale conditionnelle, mâchoire incomplète, chemin sorti.
- `src/gen/portrait64/*.test.ts` : recettes et arrondis, iris témoin et iris remplacé, deux atlas aux mêmes palettes ; interpolations, `warp`, mâchoire ; configurations refusées, gabarit par les règles des données ; sur le module de l'atlas : alpha binaire et couleurs permises, mâchoire bornée à ses rangées, taches, sonde, trait absent.
- `tools/portrait-atlas.test.ts` : SHA-256 des PNG égales à celles de l'import hors du registre ; masques et rôles ; boîtes redépliées à l'identique ; empreinte et poids bornés ; construction refusée sans le crédit.
- `tools/portrait64/fidelity.test.ts`, `registry.test.ts`, `invariants.test.ts` : § 3 et § 4. Chaque test a été vérifié en retirant ou en faussant ce qu'il protège : il échoue.

### 7. Ce que la critique a changé

| Point | Suite donnée |
|---|---|
| Requis 1 : cache des tables dans `src/gen` | appliqué : aucun état ; test des deux atlas |
| Requis 2 : contenu dans le code, `portrait64.json` dans `assets/` | appliqué : `data/portrait64.json`, schéma propre, réglages transcrits ; restes listés au § 2 |
| Requis 3 : perfectionner avant de documenter et de capturer | consigné au § 4, pour le second temps |
| Requis 4 : invariants mesurables, critère d'arrêt | appliqué : six invariants, échecs connus, critère au § 4 |
| Requis 5 : planches des palettes du jeu, des styles, à taille réelle | consigné au § 4 (planches g, h et i ; ×8) |
| Requis 6 : l'âge doit se lire | question bloquante pour l'auteur (ADR 0024), options et planches remises avec le compte rendu du premier temps ; « l'âge se lit » dans la grille et la planche (a) |
| Facultatif 1 : licence acquise, lien, « retouchés » | appliqué (§ 5) |
| Facultatif 2 : questions classées | appliqué (tableaux de cet ADR et de l'ADR 0024) |
| Facultatif 3 : oracle aux palettes du jeu | appliqué : 200 cas aux ancres libres |
| Facultatif 4 : registre par zones | reporté à la première entrée du registre (§ 4), faute d'entrée qui l'exerce |
| Facultatif 5 : lunettes sur les yeux réels | reporté au perfectionnement (§ 4) : c'est une correction |
| Facultatif 6 : import reproductible | appliqué : auto-contrôle, versions, retouches à part |
| Facultatif 7 : planches lisibles | adopté pour `tools/portrait-plates/` (second temps) |

## Mesures du second tour du perfectionnement

- **Fidélité** : l'import fidèle (le registre défait) rend toujours les 1 796 cas de Python au pixel près ; 1 784 cas ont l'empreinte du registre, dont 786 changées au second tour, chacun changé seulement dans les gabarits et les zones des corrections qui le nomment. Chaque correction défaite seule explique exactement ses cas (aucun cas changé sans correction qui le nomme, aucune correction qui en nomme un qu'elle ne change pas).
- **Temps** (Node, processeur de ce conteneur, 1 596 configurations des cas de contrôle et de l'extension, deux tours de chauffe, quatre passes alternées avec b7470d4, médiane des passes) : 6,0 ms en moyenne par portrait, 5,6 ms en médiane, 95 % sous 10,3 ms, contre 5,6, 5,4 et 9,4 ms à la fin du premier tour, mesurés de même ; une passe varie de ±10 % d'une fois à l'autre.
- **Empreintes** : module de l'atlas `a33b6360…` (256 boîtes distinctes, 312 calques dont 26 ajoutés) ; les 134 portraits de la partie de référence, `d3f631c7` (palettes comprises). Les empreintes de l'état (`src/sim/state.test.ts`) ne changent pas : le portrait reste un rendu.

## Mesures du premier tour du perfectionnement

- **Fidélité** : l'import fidèle (le registre défait) rend toujours les 1 796 cas de Python au pixel près ; 1 784 cas ont l'empreinte du registre, chacun changé seulement dans les gabarits et les zones des corrections qui le nomment.
- **Temps** (Node, processeur de ce conteneur, 1 596 configurations des cas de contrôle et de l'extension, après deux tours de chauffe) : 5,7 ms en moyenne par portrait, 5,2 ms en médiane, 95 % sous 9,4 ms, contre 1,8 ms en moyenne (1,0 ms en médiane) pour le compositeur du premier temps, mesuré de même ; les trous et le nettoyage des cheveux en prennent la plus grande part, de l'ordre de 1,5 ms chacun.
- **Empreintes** : module de l'atlas `c06d5baa…` (245 boîtes distinctes, 301 calques dont 15 ajoutés) ; les 134 portraits de la partie de référence, `f25095d2` (palettes comprises). Les empreintes de l'état (`src/sim/state.test.ts`) ne changent pas : le portrait reste un rendu.

## Mesures du premier temps

- **Fidélité** : 411 cas sur 411, 1 185 sur 1 185, 200 sur 200, au pixel près ; 411 sur 411 depuis le module de l'atlas.
- **Temps** (Node, processeur de ce conteneur) : l'atlas se décode (base64 et boîtes) en 0,2 ms ; le premier portrait coûte 8 ms (code froid, calques dépliés à leur premier emploi) ; puis, sur 1 596 configurations (cas de contrôle et extension), 1,6 ms en moyenne, 0,9 ms en médiane, 95 % sous 4,5 ms, tables de couleurs recalculées à chaque portrait. Python : 36 ms par portrait.
- **Poids** : calques copiés 213 303 octets, 57 tracés cuits ; `data/portrait64.json` 166 Ko ; module de l'atlas 186 Ko, 41 Ko gzip, 34 Ko brotli. Paquet principal inchangé (1 899,55 kB, 396,84 kB gzip) tant que l'atlas n'est pas branché.
- **Invariants** : 1 266 configurations mesurées en 6,4 s au premier temps ; 2 979 en 20 s depuis l'intégration ; échecs connus au § 4.
- **Second temps** : le coût d'un portrait dans le jeu, le cache, le poids des paquets et les essais dans Chromium sont dans l'ADR 0024 (§ Mesures).

## Conséquences

- Python au commit cf1ab81 reste l'oracle tant que le registre des écarts ne dit pas autre chose ; une évolution d'AvatarGenerator n'atteint le jeu que par un nouvel import.
- Retoucher Portrait64, c'est retoucher un calque ou une valeur de `data/portrait64.json`, puis inscrire l'écart au registre : le code ne change pas pour un réglage.
- Le portrait calcule des couleurs (rampes des recettes, iris clair, ombre du chapeau, sous-peint du col) des ancres des palettes, à l'inverse des humains de la carte (ADR 0016).
- Le portrait reste un rendu : aucune empreinte de l'état ne change.

## À décider par l'auteur

| Question | Étape bloquée | Choix par défaut | Coût d'un refus |
|---|---|---|---|
| Couleurs dérivées dans les portraits (rampes, iris clair, ombre du chapeau, sous-peint), quand la carte n'en calcule aucune | intégration (palettes) | garder celles de Portrait64 | élevé : refaire les recettes et les tables de tous les calques |
| Contour des portraits : #141318 de Portrait64, ou celui de la carte (`appearance.outline`, #2b211b) | intégration (palettes) | #141318 | faible : une donnée, ou le contour passé avec les palettes |
| Fin du perfectionnement : invariants verts et un tour sans défaut confirmé, cinq tours au plus | perfectionnement | ce critère | faible |
| Atlas chargé au repos une fois le monde affiché (requis 5 de la critique de l'intégration), ou à la première fiche | aucune (réalisé) | au repos | faible |
| Mention, dans les crédits, de l'outil de génération d'images d'où viennent les bases (README d'AvatarGenerator ; AST-03) | aucune | ne rien ajouter | faible : une phrase de `CREDITS.md` |
| Taches tirées par `src/core/rng.ts` plutôt que par MT19937 | aucune (réalisé) | `src/core/rng.ts` | faible : porter MT19937 et le créditer |
| Tracés cuits en calques, import en Python hors du build | aucune (réalisé) | tels quels | moyen : porter les tracés de Pillow, rastérisation comprise |
| Les yeux devant la mèche avant (premier tour, défaut 4), plutôt que la mèche découpée autour des yeux, ou le retrait de « boucle » des bébés | aucune (réalisé) | les yeux devant | faible : une clé des données (`eyesOverHair`) |
| Les yeux natifs du bébé et du vieux, tracés à la main à la taille finale (6 pixels de large, à une même rangée ; le vieux de l'auteur penche d'une rangée) | aucune (réalisé) | tels que tracés | faible : des calques retouchés |
| La monture des lunettes du bébé dans le gris de la monture d'origine plutôt qu'au contour | aucune (réalisé) | le gris | faible : un calque retouché |
| Les sourcils natifs du bébé et du vieux (second tour), tracés de niveau et symétriques à la taille finale, plutôt que le poil de l'auteur réduit au plus proche et penché d'une rangée | aucune (réalisé) | tels que tracés | faible : des calques retouchés |
| La barbe longue de l'homme, dessinée pour le vieux, rognée de sa peau posée sur le fond (`beardSkinClip`), plutôt qu'une barbe longue redessinée pour l'homme | aucune (réalisé) | la règle | faible : une clé des données, ou un calque ajouté |
| Les trous du menton « pointu » bouchés de l'ombre de la peau (`holeFill.chin`), plutôt qu'un cou élargi sous la mâchoire | aucune (réalisé) | l'ombre de la peau | faible : une clé des données |
