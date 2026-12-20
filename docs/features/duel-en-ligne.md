# Duel en ligne (V2)

Le duel en ligne permet à 2 joueurs de s'affronter **en simultané** sur leurs
propres appareils : mêmes 10 questions, même timer, scores calculés par le
serveur. Règles complètes dans `docs/jeu.md` (section « Duel en ligne »), architecture
serveur dans `docs/stockage-d1.md`, anti-triche dans `docs/securite.md`.

## Accès

- Tuile « Duel en ligne » de l'accueil (`src/features/home/components/ModeTabs.tsx`)
  → écran `duel-en-ligne` (`src/app/useNavigation.ts`, `src/app/routes.ts`,
  `src/app/Screens.tsx`) → `src/features/duel-online/DuelOnline.tsx`.
- **Compte connecté requis** (pas les invités) et mode serveur `d1` (pas
  `?stockage=local`) : deux panneaux d'explication sont affichés sinon
  (`DuelOnline.tsx`).
- **Lien d'invitation** `?duel=<code>` : ouvre l'appli sur l'écran duel et rejoint
  automatiquement (`src/app/App.tsx` pour la navigation, `LobbyDuel.tsx` pour la
  reunion, flag lu dans `src/app/urlFlags.ts`).
- Le duel **local** sur le même appareil reste désactivé (décision de l'atelier
  visuel, commentaire dans `ModeTabs.tsx`).

## Écrans (feature `src/features/duel-online/`)

| Fichier | Rôle |
|---|---|
| `DuelOnline.tsx` | Coquille : gates (invité, hors-ligne) + aiguillage par phase |
| `useDuelEnLigne.ts` | Hook : WebSocket (`apiDuelSocket`), `sync` à l'ouverture, tirage asynchrone, 1 reconnexion auto (1,5 s), timer d'affichage (tick 200 ms) |
| `duelReducer.ts` | **Module pur** : machine à états client (phases lobby/connexion/attente/initialisation/partie/resultat/erreur), selectors `adversaireDe` / `tempsRestantCourant` |
| `components/LobbyDuel.tsx` | Créer (thème+niveau ou aléatoire) / rejoindre par code ; erreur inline |
| `components/SalleAttente.tsx` | Code à copier, lien d'invitation à partager (`shareNative`), joueurs présents |
| `components/PartieDuel.tsx` | Question, réponses A-D, minuteur synchronisé serveur, scores live, progression adverse, feedback de manche, bannières déconnexion |
| `components/ResultatDuel.tsx` | Vainqueur, scores, delta ELO (duels classés), revanche (nouveau code) |
| `src/styles/duel-en-ligne.css` | Styles (tokens uniquement, importé avant `contraste.css`) |

## Tirage des questions (contrat déterministe)

`src/lib/duelDraw.ts` (`tirageDuel(seed, config, themes)`) : fonction **pure** —
même graine + config + corpus = mêmes questions sur les 2 clients. Points critiques :

- Utilise **uniquement le corpus de base versionné** (`loadThemes()` de
  `src/data/questions.ts` + `CORPUS_VERSION` de `src/data/theme-manifest.js`),
  JAMAIS `useThemes()` (qui fusionne des questions perso/communautaires locales :
  les tirages divergeraient et le serveur annulerait le duel).
- Filtre de forme miroir de la validation serveur (`validerQuestionsDuel`) appliqué
  AVANT le tirage, de façon déterministe.
- Pas d'anti-répétition ni de filtre qualité (états locaux divergents).
- Mélange des réponses seedé, consommé dans le même ordre que le tirage (pattern
  `dailyQuestions`).
- Le client envoie `corpusVersion` dans le `pret` : le serveur compare les versions
  ET les tirages des 2 clients (sinon annulation).

Protocole WebSocket : miroir client dans `src/lib/duelProtocol.ts` (source de
vérité : `durable-objects/duel-types.ts` + `DuelRoom.ts`).

## Persistance et progression

- Le résultat est persisté **côté serveur** (table `duels`, écrite par le Durable
  Object) : l'historique détaillé et les classements du duel liront cette table
  (phase 4). Le client n'écrit PAS dans l'historique local `parties` pour un duel
  en ligne (évite les doublons).
- Pas d'XP/badges pour l'instant sur les duels en ligne (à définir plus tard).
- ELO : uniquement les duels `classe` (matchmaking, phase 5) ; les duels créés ici
  sont `amical` (hors ELO, décision client).

## Tests

- `tests/unit/lib/duelDraw.test.ts` : déterminisme, filtres, mélange, forme.
- `tests/unit/lib/duelProtocol.test.ts` : horloge/temps restant.
- `tests/unit/features/duelReducer.test.ts` : cycle de vie complet du reducer.
- `tests/unit/features/duel-online.test.tsx` : parcours composant complet avec faux
  WebSocket (lobby → salon → pret → partie → réponse → victoire) + gates.
- Vérification E2E réelle (dev workerd) : 2 clients avec le vrai `tirageDuel` et le
  vrai corpus → serveur accepte les 2 propositions, en aléatoire et en thème+niveau.
