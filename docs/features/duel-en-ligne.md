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
| `components/LobbyDuel.tsx` | Créer (thème+niveau ou aléatoire) / rejoindre par code ; **défis reçus** des amis (accepter -> rejoint la room) ; erreur inline |
| `components/SalleAttente.tsx` | Code à copier, lien d'invitation à partager (`shareNative`), joueurs présents ; **variante défi** (`defiId`) : surveille la réponse de l'ami (poll 4 s), annulation à la sortie |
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

## Amis & défis (phase 3)

- **Écran « Amis »** (`src/features/amis/`, bouton « Amis » de l'accueil avec
  **badge** demandes + défis reçus, poll 30 s via `src/shared/hooks/useBadgeAmis.ts`) :
  défis reçus (accepter/rejeter), demandes d'ami reçues/envoyées, liste d'amis
  avec **Défier** (thème+niveau ou aléatoire) et Retirer, ajout par **pseudo** ou
  par **code ami** `VQ-XXXXXX` (le sien est affiché à copier/partager).
  Gates identiques au duel (compte requis, mode `d1`).
- **Routes serveur** : `api/amis.ts` (`/api/amis`, `/moi`, `/recherche`, `/demande`,
  `/reponse`, `/retirer`) et `api/defis.ts` (`/api/defis`, `/<id>`,
  `/<id>/accepter|refuser|annuler`). Pseudos **normalisés** partout ; réponse à
  une demande réservée au **destinataire** ; **auto-acceptation** si une demande
  réciproque est en attente ; une ancienne demande refusée redevient une nouvelle
  demande (même ligne). Défi : amitié **acceptée** requise (403 sinon),
  room KV créée **à l'envoi** via `creerRoomKV` (factorisé de `api/room.ts`,
  TTL 25 h pour couvrir les 24 h du défi), type **`amical` forcé** (hors ELO),
  expiration **paresseuse** à 24 h.
- **Navigation** : `navigateToDuel({ roomId, defiId })` (`src/app/useNavigation.ts`,
  type `ContexteDuel` dans `src/lib/duelProtocol.ts` — lib/ car les features ne
  peuvent pas importer app/, règle R4) : `DuelOnline` rejoint la room
  automatiquement au montage ; le créateur attend dans le salon (variante `defiId`
  de `SalleAttente` : poll `GET /api/defis/<id>` toutes les 4 s — refus/expiré/
  annulé -> message + retour lobby ; accepté -> le WebSocket enchaîne) ; quitter
  le salon annule le défi côté serveur. Côté destinataire, accepter un défi
  (écran Amis ou section « Défis reçus » du lobby) rejoint directement la room.
- Styles : `src/styles/amis.css` (importé avant `contraste.css`).

## Persistance et progression

- Le résultat est persisté **côté serveur** (table `duels`, écrite par le Durable
  Object : insertion au départ du duel puis mise à jour à la fin avec le détail
  JSON `DetailDuel`). Le client n'écrit PAS dans l'historique local `parties`
  pour un duel en ligne (évite les doublons).
- Pas d'XP/badges pour l'instant sur les duels en ligne (à définir plus tard).
- ELO : uniquement les duels `classe` (matchmaking contre un inconnu, section
  ci-dessous) ; les duels créés à la main ou par défi sont `amical` (hors ELO,
  décision client).

## Historique & classement ELO (phase 4)

- **Routes de lecture** (`api/duels.ts`, session requise) : `GET /api/duels`
  (mes 50 derniers duels, **résumés orientés « vu par moi »** — adversaire,
  scores inversés si besoin, résultat victoire/défaite/égalité/annulé/en cours,
  delta ELO pour moi — SANS le détail JSON), `GET /api/duels/<id>` (détail
  complet `DetailDuel`, **participants seuls**), `GET /api/duels/amis/<pseudo>`
  (V/D/égalités + duels contre cet ami, **amitié acceptée requise** — le segment
  `amis` est routé AVANT `:id`), `GET /api/classement-elo` (`?amis=1` : moi +
  amis acceptés, tri ELO décroissant).
- **Client** (écran Amis enrichi) : section « Mes duels récents"
  (`SectionDuelsRecents.tsx`), bouton « Historique » par ami (`HistoriqueAmi.tsx`
  : face à face V/D/E + duels), détail dépliable à la demande
  (`DuelResumeLigne.tsx` + `DetailDuelView.tsx` : points et temps par question
  et par joueur — le texte de la bonne réponse n'est pas stocké dans le détail,
  seulement correct/incorrect + points + temps), section « Classement ELO »
  (`SectionClassementElo.tsx`, bascule Global / Mes amis). Types miroir dans
  `src/lib/api.ts` (`DuelResume`, `DetailDuel`, `ClassementEloRow`…).

## Matchmaking classé (phase 5)

- **Serveur** : Durable Object singleton `Matchmaking` (`durable-objects/Matchmaking.ts`,
  binding `MATCHMAKING`, idFromName('global') — une seule file, migration wrangler
  tag `v2`). Route WebSocket `/api/matchmaking?token=` (`api/matchmaking.ts`) :
  token vérifié AVANT l'upgrade, pseudo = celui du token, **ELO lu en base D1**
  (jamais déclaré par le client) posé en header `x-voltquiz-elo`.
- **Règle d'appariement** (logique PURE `durable-objects/matchmaking-engine.ts`,
  testée sans workerd) : ELO le plus proche dans une tolérance de ±100 au départ,
  élargie de +10 par seconde d'attente ; **FIFO strict après 60 s**. Alarm
  périodique (10 s) qui réévalue la file.
- **Handshake** (leçon DuelRoom) : rien n'est envoyé pendant l'upgrade 101 ; le
  client envoie `sync` à l'ouverture et seuls les candidats ayant synchronisé
  (`pret`) sont appariables. L'inscription n'envoie rien.
- **Appariement** : room KV créée par le DO via `creerRoomKV` (config `type:
  'classe'`, aléatoire, TTL 1 h), message `{type:'apparie', roomId, adversaire}`
  aux 2 joueurs, qui rejoignent la room par le flux duel normal — l'ELO est
  appliqué en fin de duel par `DuelRoom` (`api/elo.ts`, K=32).
- **Client** : bouton « Jouer contre un inconnu (classé) » dans `LobbyDuel.tsx`,
  phase `matchmaking` du reducer (`matchmakingDepuis` + tick pour le temps
  d'attente), écran `FileAttenteMatchmaking.tsx` (temps écoulé, règle rappelée,
  Annuler), socket via `apiMatchmakingSocket()` (`src/lib/api.ts`), messages
  miroir `MessageMatchmaking` dans `src/lib/duelProtocol.ts`.

## Tests

- `tests/unit/lib/duelDraw.test.ts` : déterminisme, filtres, mélange, forme.
- `tests/unit/lib/duelProtocol.test.ts` : horloge/temps restant.
- `tests/unit/features/duelReducer.test.ts` : cycle de vie complet du reducer.
- `tests/unit/features/duel-online.test.tsx` : parcours composant complet avec faux
  WebSocket (lobby → salon → pret → partie → réponse → victoire) + gates.
- Phase 3 : `tests/unit/worker/api-amis-defis.test.ts` (17 tests : cycle demande/
  refus/acceptation, auto-accept réciproque, code ami, destinataire seul, défis
  entre amis, expiration 24 h, tiers interdits), `tests/unit/features/amis.test.tsx`
  (écran Amis, API mockée), `tests/unit/shared/useBadgeAmis.test.tsx`.
- Vérification E2E réelle (dev workerd) : 2 clients avec le vrai `tirageDuel` et le
  vrai corpus → serveur accepte les 2 propositions, en aléatoire et en thème+niveau.
  Phase 3 : chaîne complète 3 comptes → demande → acceptation → défi → acceptation
  → duel WebSocket démarré dans la room du défi (20 contrôles OK), plus refus,
  annulation et interdictions de tiers.
  Phase 4 : `tests/unit/worker/api-duels.test.ts` (8 tests : résumés orientés,
  détail participants seuls, V/D ami, routage `amis` avant `:id`, classement
  global/amis), `tests/unit/features/amis-historique.test.tsx` (4 tests) ;
  E2E réel : duel amical COMPLET joué via WS puis relu par les routes
  (21 contrôles OK : résumés inversés, détail 10 questions, V/D, classement,
  ELO inchangé après un amical).
  Phase 5 : `tests/unit/worker/matchmaking-engine.test.ts` (7 tests : range,
  ELO proche, élargissement, FIFO 60 s), `tests/unit/worker/api-matchmaking.test.ts`
  (4 tests : token, ELO en base, singleton), `tests/unit/features/duelReducer-matchmaking.test.ts`
  (4 tests), `tests/unit/features/matchmaking-client.test.tsx` (4 tests) ;
  E2E réel : 3 clients — 2 appariés via la file puis duel classé complet
  (15 contrôles OK : room type classe, ELO 1016/984 en base, delta +16 dans
  l'historique, classement à jour) + 1 client en attente qui annule.
