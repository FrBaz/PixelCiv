# Essai du chargement du moteur des portraits

Vitest ne voit pas le navigateur. `src/render/portraits.test.ts` vérifie la logique du moteur des portraits avec de faux chargeurs ; cet essai vérifie, dans Chromium, ce que fait le vrai `import()` du bloc du moteur (ADR 0024, § 3) : un échec du chargement est acquis pour la session, sans requête de plus, car Chromium garde l'échec d'un module dans sa table des modules ; hors ligne, rien ne se demande, et le réseau revenu, le moteur se charge seul.

## Quand le lancer

Quand le chargement du moteur change (`src/render/portraits.ts`, `src/render/portraitEngine.ts`, `src/ui/Portrait.tsx`, l'appel de `preloadWhenIdle` dans `src/app/main.ts`), ou la construction de ses blocs (`vite.config.ts`). On joint son résultat à la PR.

## Ce qu'il faut

- Node et les dépendances du projet (`npm ci`).
- Playwright et son Chromium, qui ne sont pas des dépendances du projet : `engine.cjs` prend Playwright là où Node le trouve.

## Commandes

Depuis la racine du dépôt, avec un dossier de travail `<d>` hors du dépôt, donné en chemin absolu :

```sh
npx vite build --outDir <d>/dist --emptyOutDir
npx vite preview --outDir <d>/dist --port 4611 --strictPort &

# Chaque essai dure une à quatre minutes ; un seul navigateur à la fois.
node tools/portrait-control/engine.cjs http://localhost:4611/ <d>/essais pc abort
node tools/portrait-control/engine.cjs http://localhost:4611/ <d>/essais pixel5 abort
node tools/portrait-control/engine.cjs http://localhost:4611/ <d>/essais pc offline
node tools/portrait-control/engine.cjs http://localhost:4611/ <d>/essais pixel5 offline
node tools/portrait-control/engine.cjs http://localhost:4611/ <d>/essais pc normal
```

Le serveur de `vite preview` relève les fichiers à son démarrage : relance-le après chaque construction.

## Ce qu'il fait

Une partie Petite de la graine `pixelciv`, deux groupes apparus en pause (`?crowd=60`), sur PC (1 280 × 720, densité 1, à la souris) ou sur Pixel 5 (au doigt). Le panneau de débogage reste ouvert mais caché : sa ligne « Portraits » se lit, et il ne reçoit aucun appui. Trois fiches s'ouvrent par la chronique, puis la fiche du premier groupe.

- `abort` : la première requête du bloc `portraitEngine-*.js`, celle du préchargement au repos, est coupée, puis la route est rétablie. Attendu : une seule requête pour les trois fiches, le fond seul dans chacune, le panneau qui dit « échec, recharger la page pour réessayer », puis le moteur prêt après le rechargement de la page.
- `offline` : le contexte passe hors ligne dès que le réseau se tait (`networkidle` : les fichiers du jeu chargés, le monde en génération), avant le préchargement. Passer hors ligne au monde affiché faisait une course sur PC, où le préchargement partait avant que Playwright ne coupe le réseau (relecture de 2b.9). Attendu : aucune requête, le panneau qui dit « hors ligne, en attente du réseau », le fond seul dans les trois fiches ; puis, le réseau revenu, une requête, le moteur prêt et le portrait de la fiche ouverte dessiné sans autre appui.
- `normal` : le témoin. Une requête, trois portraits dessinés.

Le script écrit `<appareil>-<mode>.json` (chaque étape : requêtes du bloc, ligne du panneau, couleurs du canevas du portrait) et une capture du portrait de chaque fiche. Il sort en erreur si l'attendu manque ou si la page lève une erreur. Le rendu de ce conteneur est logiciel (SwiftShader) : les durées du panneau ne disent rien d'un vrai appareil.
