# Design

## Règles absolues

- **Aucun emoji** nulle part (UI ni doc). Toutes les icônes sont des SVG 24x24 dans
  `src/shared/ui/Icon.tsx` (duotone : forme pleine `currentColor` + détails découpés
  via `--couleur` du parent).
- **Palette 60-30-10, AUCUN dégradé** (`linear-gradient` interdit, vérifié par grep en review).
  60 % fond, 30 % cartes, 10 % accent. Texte foncé `#141414` sur les fonds accent.
- UI 100 % en français. Code en anglais, commentaires en français.

## Palette ACTIVE « Bleu roi » (choisie par le client à l'atelier visuel, 2026-11-23)

Valeurs dans `:root` de `src/styles/tokens.css` (sombre) et `body.theme-clair` de `src/styles/palette.css` (clair).

| Rôle | Sombre | Clair |
|---|---|---|
| fond (`--fond`) | `#0A1A40` (bleu nuit) | `#FFFFFF` |
| cartes (`--carte` / `--carte-2`) | `#1E3FA8` / `#18348C` (bleu roi) | `#2D5BFF` / `#1F47D6` |
| accent (`--accent1`) | `#FFD23F` (jaune) | `#FFD23F` |
| texte | `--texte #FFFFFF`, `--texte-doux #B9C8F2` | `--texte #141414`, `--texte-doux #55595F` |
| texte sur carte | `#FFFFFF` / `rgba(255,255,255,0.72)` | `#FFFFFF` / `rgba(255,255,255,0.92)` |
| bordure | `rgba(255,255,255,0.2)` | `rgba(0,0,0,0.16)` |

Les cartes sont bleues dans les deux modes : le texte posé sur une carte utilise toujours
`--texte-carte` / `--texte-doux-carte`. `src/styles/contraste.css` redéfinit `--texte` et
`--texte-doux` sur toutes les surfaces « carte » pour que leurs descendants suivent
automatiquement ; tout nouveau composant à fond `--carte` doit y être ajouté.
Texte foncé (`--texte-sur-accent #141414`) sur le jaune et sur les couleurs vives
(réponses de partie, pastilles « Niv. », puce du thème).
Manifest PWA + `theme-color` : `#0A1A40`. Image de partage (`src/lib/share.ts`) et écran
d'erreur (`ErrorBoundary.tsx`) reprennent ces valeurs en dur.

## Police : Sora (OFL 1.1)

Police variable (graisses 100-800) embarquée dans `public/fonts/` (latin + latin-ext, ~49 Ko,
licence `public/fonts/Sora-OFL.txt`), déclarée en `@font-face` en tête de `tokens.css` et
précachée par la PWA (fonctionne hors ligne). Pas de dépendance npm ni d'appel à Google Fonts.
Le mode dyslexie la remplace par Verdana. Le logo utilise la même police (graisse 700).

### Palette « sobre » archivée (active jusqu'au 2026-11-23)

Sombre : fond `#000000`, cartes `#26262B` / `#1D1D23`, accent sable `#D9D0B8`, texte `#ECECEC` /
`#9C9C94`. Clair : fond `#FFFFFF`, cartes `#ECECF1` / `#E2E2E9`, accent `#D9D0B8`, texte
`#1A1A1A` / `#595959`. Police : Segoe UI (logo Georgia).

### Palette « vivante » archivée (pour plus tard)

Pour restaurer l'ancienne palette « vivante », recopier ces valeurs dans `:root` de
`src/styles/tokens.css` et `body.theme-clair` de `src/styles/palette.css` :
sombre = cartes `#A48DFF` / `#8f78f0`, clair = cartes `#2D5BFF` / `#1f47d6`,
accent `#FFD60A` (les deux), texte sombre `#f5f2ea` / `#b3ad9e`, texte clair `#141414` /
`#5c5c5c`, texte sur carte `#ffffff` / `rgba(255,255,255,0.78)`, bordures
`rgba(255,255,255,0.22)` / `rgba(0,0,0,0.25)`, et ombres violettes
`rgba(139,92,246,0.4/0.5/0.22/0.16/0.12)` + `drop-shadow(0 8px 30px rgba(139,92,246,0.5))`.

## Couleurs des 14 thèmes en fichiers (identiques dans les deux palettes — ne jamais inventer)

12 thèmes actifs + 2 retirés du jeu (insolite, pop-culture — questions reclassées,
voir `docs/questions.md`). Source de vérité : `npm run count:questions` + `src/data/theme-manifest.js`.

| Thème (id) | Couleur | Dans le jeu |
|---|---|---|
| cinema-series | `#fb7185` | oui |
| cuisine | `#fb923c` | oui |
| culture-generale | `#818cf8` | oui |
| espace | `#818cf8` | oui |
| geographie | `#2dd4bf` | oui |
| histoire | `#a3e635` | oui |
| insolite | `#fb923c` | non (retiré) |
| jeux-videos | `#38bdf8` | oui |
| mangas-animes | `#f472b6` | oui |
| musique | `#a78bfa` | oui |
| mythologie | `#fbbf24` | oui |
| pop-culture | `#e879f9` | non (retiré) |
| sciences | `#2dd4bf` | oui |
| sport | `#4ade80` | oui |
| technologie | `#38bdf8` | oui (ajout 2026-11) |
| nature | `#4ade80` | oui (ajout 2026-11) |
| economie | `#fbbf24` | oui (ajout 2026-11) |
| auto | `#fb7185` | oui (ajout 2026-11) |
| youtube-streaming | `#e879f9` | non (retiré 2026-11, qualité, icône `play`) |

## Mise en page actuelle (« épuré »)

Accueil sans défilement : logo VQuizz (image, variante claire), 4 grandes tuiles de mode
carrées (picto jaune, nom en capitales), « prochain badge », liens discrets. Le choix du
thème et du niveau se fait dans une popin (carrousel en boucle, carte centrale = choix,
roulette « Thème aléatoire ») — voir `docs/features/accueil.md`. Coins très arrondis
(pilule `999px`, cartes `26px`), cartes plates. Pas de compteur de questions côté joueur
(uniquement dans la visu admin `?admin=1`).

## Accessibilité (3 réglages OFF par défaut, classes sur `body` posées par PrefsContext)

- `themeClair` -> `.theme-clair` : thème clair (variables inversées).
- `daltonien` -> `.daltonien` : réponses en palette Okabe-Ito (`#0072B2/#E69F00/#009E73/#D55E00`),
  vrai/faux = bleu/vermillon, lettres A/B/C/D renforcées, contours + icônes coche/croix.
- `dys` -> `.dys` : police Verdana/Tahoma, espacements augmentés, interligne 1.7.

Préférences `animations: false` -> classe `.sans-animations` sur `.app` (tout coupé).

## Animations et feedback (à respecter pour toute nouvelle interaction)

Le jeu doit « répondre » à chaque action : une action du joueur ou un événement de partie sans
retour visuel est un manque, au même titre qu'un bug. En ajoutant ou modifiant un écran, une
interaction ou un événement de jeu, vérifier :

- **chaque action a un retour visible** : appui (bouton qui s'enfonce), succès (pop, rebond,
  confettis), échec (tremblement, contour rouge, bonne réponse mise en avant), fin du temps,
  gain ou perte (score, série, vies, XP) ; un chiffre qui change doit se voir changer ;
- **ce qui existe déjà** : animations de base (`pop` = apparition, `shake`) dans
  `src/styles/animations.css` ; feedbacks du jeu, transitions d'écran et barre d'XP dans
  `src/styles/feedback.css` ; score qui défile via `src/shared/hooks/useCountUp.ts` ;
  réutiliser avant d'inventer ;
- **CSS d'abord, pas de librairie d'animation** : keyframes + transitions, durées via les
  tokens `--dur-*` ; seul le défilement de chiffres passe par un hook (`requestAnimationFrame`) ;
- **noms de `@keyframes` uniques** : un nom est global, le dernier `@import` écrase l'autre
  sans erreur (bug `pop` corrigé, contrôlé désormais par `scripts/check-repo.mjs`) ;
- **rejouer une animation** (nouvelle question, nouvel écran, nouveau score) : re-monter
  l'élément avec une `key` liée à la valeur (`Game.tsx`, `TopBar.tsx`, `app/Screens.tsx`),
  sans JS d'animation. Attention : deux frères ne doivent jamais partager la même `key`
  (préfixer : `q-${index}`, `r-${index}`) ;
- **tout doit pouvoir se couper** : `.sans-animations` et `prefers-reduced-motion` utilisent
  `!important` et gagnent sur tout ; une animation pilotée en JS reçoit un booléen calculé
  depuis `prefs.animations` et `prefersReducedMotion()` (`src/lib/nav.ts`), éteint par défaut
  pour que les tests voient la valeur finale ;
- **courtes et sobres** : 0,1 à 0,6 s pour un feedback, pas d'animation infinie hors état
  d'alerte (minuteur en danger, halo de gain), palette 60-30-10 et aucun dégradé ;
- **attention au `transform`** sur un conteneur : pendant l'animation, il devient le repère
  des enfants en `position: fixed` (modales, confettis) ; finir sur `transform: none`.

## Refonte design en profondeur

### Architecture CSS

- `src/styles.css` ne fait que des `@import` vers les modules de `src/styles/`, **dans un
  ordre précis qui est la cascade** : ne jamais le réordonner (voir liste ci-dessous).
- `src/styles/tokens.css` (importé en premier) : **seul endroit où vivent les valeurs brutes**
  (couleurs, rayons, ombres, durées, z-index, espacements, flous). C'est le levier principal
  d'une refonte globale.
- Un fichier CSS par écran / feature (`accueil.css`, `partie.css`, `resultat.css`,
  `classement.css`, `stats.css`, `badges.css`, `profil.css`, `formulaire.css`, `partage.css`,
  `modes.css`, `parametres.css`, `tuto.css`, `propositions.css`, `signaler.css`,
  `deblocage.css`, `streak.css`, `suggestions.css`, `epure.css`, `mobile.css`,
  `animations.css`, `modale-niveau.css`, `partie-points.css`, `classement-filtres.css`,
  `accueil-extras.css`, `stats-avancees.css`, `boutons.css`, `duel-en-ligne.css`
  (duel en ligne : lobby, salon, partie, résultat), `feedback.css` = animations de
  feedback du jeu, transitions d'écran, barre d'XP des résultats).
- `src/styles/palette.css` : surcharges du **thème clair** (`body.theme-clair`) + règles
  transverses de contraste (texte foncé sur fond accent).
- `src/styles/accessibilite.css` (importé parmi les derniers) : mode **daltonien** (palette
  Okabe-Ito, couleurs en dur intentionnelles), mode **dys**, halo `:focus-visible` WCAG 2.4.7
  et `prefers-reduced-motion` — ces overrides doivent rester après les fichiers de feature.

### Changer le look global : ne toucher (presque) que `tokens.css`

Familles de tokens dans `:root` de `tokens.css` :

| Famille | Exemples de tokens |
|---|---|
| Palette 60-30-10 | `--fond`, `--carte`, `--carte-2`, `--bordure`, `--texte`, `--texte-doux`, `--accent1`, `--accent2`, `--or` |
| Couleurs à alpha | `--accent-08` … `--accent-95`, `--erreur-12/14/15/40/50`, `--succes-15`, `--desactive-*`, `--blanc-doux`, `--blanc-40`, `--bordure-fine`, `--bordure-foncee`, `--voile-modal` |
| Sémantique | `--texte-sur-accent` (`#141414` sur fond accent, WCAG AA), `--blanc`, `--succes`, `--succes-fond`, `--erreur`, `--erreur-fort`, `--erreur-texte`, `--erreur-fond` |
| Rayons | `--radius-pilule` (999px), `--radius-carte` (26px), `--radius-grand/moyen/petit/mini/micro`, `--radius-rond` (50%), `--radius-2/9/11/15/16/28` |
| Ombres (neutres `rgba(0,0,0,…)`, jamais colorées) | `--ombre-3d`, `--ombre-petite`, `--ombre-moyenne`, `--ombre-carte`, `--ombre-bouton(-hover)`, `--ombre-modal`, `--filtre-glow` |
| Durées | `--dur-rapide` (0.12s), `--dur-court` (0.15s), `--dur-moyen` (0.2s), `--dur-pop` (0.25s), `--dur-standard` (0.3s), `--dur-demi` (0.5s), `--dur-lent` (0.6s) |
| Z-index | `--z-infobulle` 5, `--z-fixe` 40, `--z-confettis` 50, `--z-gain` 60, `--z-modal` 100 |
| Espacements (nommés en px) | `--esp-2` … `--esp-24` (`--esp-8` = 8px) |
| Divers | `--flou-carte`, `--flou-modal` |

Pour le **thème clair**, surcharger les mêmes variables dans `body.theme-clair`
(dans `palette.css`) : `--fond #FFFFFF`, `--carte #ECECF1`, `--carte-2 #E2E2E9`,
`--texte #1A1A1A`, `--texte-doux #595959`, `--bordure rgba(0,0,0,0.14)`, etc.

Règle d'or : **dans les fichiers de feature, jamais de valeur en dur** — uniquement
`var(--…)` (grep de contrôle en review : `#[0-9a-fA-F]{3}` hors `tokens.css`/`palette.css`/
`accessibilite.css` doit renvoyer zéro résultat hors commentaires).

### Changer une feature : toucher son fichier CSS

Ex. refondre l'écran de jeu -> `partie.css` (+ `propositions.css`, `partie-points.css`),
l'accueil -> `accueil.css` + `accueil-extras.css`, etc. Un écran = un fichier, plafond
indicatif 200 lignes par fichier (souple, voir AGENTS.md).

### Règles à respecter pendant la refonte

- **60-30-10** et **AUCUN dégradé** (`grep -rn "gradient" src/styles src/styles.css` = 0).
- **Aucun emoji** (UI et doc).
- **Contraste WCAG AA** : texte foncé `--texte-sur-accent` sur tout fond accent ; ne jamais
  mettre de blanc sur le sable `#D9D0B8`.
- Thème **clair**, **daltonien** (Okabe-Ito) et **dys** couverts par `palette.css` /
  `accessibilite.css` ; `prefers-reduced-motion` aussi — ne pas casser ces overrides.
- Couleurs des 12 thèmes : ne jamais inventer (tableau ci-dessus) ; elles posent la variable
  `--couleur` par thème.
- Ombres toujours neutres ; z-index via les tokens ; `prefers-reduced-motion` et
  `.sans-animations` doivent pouvoir tout couper.
- **Noms de classes CSS encore en français** pour l'instant (ex. `.btn-principal`,
  `.reponse`) : ils seront renommés en anglais lors de la refonte (règle AGENTS.md n°2).
  Ne pas renommer en douce dans un coin : le faire globalement, avec un codemod JSX+CSS.

### Ordre des `@import` de `src/styles.css` à préserver (cascade)

`tokens, boutons, accueil, partie, animations, mobile, formulaire, propositions, classement,
modes, parametres, tuto, resultat, stats, partie-points, classement-filtres, signaler, rogue,
accessibilite, palette, streak, badges, profil, partage, epure, suggestions, deblocage,
stats-avancees, modale-niveau, accueil-extras, admin-dashboard, carrousel-themes, ecusson,
partie-compacte, duel-en-ligne, contraste, feedback`

Pourquoi : des modules se surchargent volontairement (`modes.css` après `accueil.css` pour
`.mode-tab`, `palette.css` et `accessibilite.css` après les écrans d'origine). Les coupures
d'animation (`.sans-animations`, `prefers-reduced-motion`) passent par `!important` : elles
gagnent même sur `feedback.css`, importé en dernier.
Vérifié avant/après chaque commit par `npm run lint && npm test && npm run build`.

### Valeurs en dur restantes admises (audit)

- Tailles de police, paddings composés (`12px 14px`), largeurs/hauteurs de composants,
  `border-radius: 3px 3px 0 0` (barres du graphique) : spécifiques à chaque composant.
- Durées d'animation one-off des keyframes (0.08s–1.6s, 1s du minuteur) : dans le fichier
  concerné.
- `accessibilite.css` : palette Okabe-Ito du mode daltonien, `#3A3A3A` (focus en thème clair),
  `#ffffff`/`#111111` (lettres daltonien) — intentionnels.
- `src/lib/share.ts` : l'image "story" est dessinée en canvas (pas de var() CSS) avec la
  palette sobre en dur (`#000000`, `#26262B`, `#D9D0B8`, `#ECECEC`, `#9C9C94`) — à
  synchroniser avec `tokens.css` si la palette change.
- `src/features/game/Game.tsx` : barre de points en dur (`#2fd27a` / `#FFD60A` / `#ff5d73`)
  — candidat à migrer vers des tokens (hors périmètre de cette passe).
