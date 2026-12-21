# CHANGELOG — VoltQuiz

Toutes les évolutions notables du projet sont documentées ici, de la plus récente à la plus ancienne.
Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/), versionnage sémantique.

## Publié

### Modifié (duels amicaux entre amis)
- **Mêmes règles de score que le solo** : les duels de type `amical` utilisent désormais
  `roundInfo` — sur 10 questions, les 2 dernières valent x2 — puis le bonus de série
  additif plafonné à +10, ajouté après le x2. L'écran affiche les manches et le bonus,
  comme en solo. Une partie parfaite vaut 285 points. Le serveur annonce la manche dans un
  champ optionnel, compatible avec les anciens clients et sans recalculer les historiques.
  La version du barème est persistée dans chaque room : les duels déjà créés conservent leur
  ancien scoring jusqu'à leur fin, sans changement de règles en cours de partie.
  Le matchmaking classé conserve son scoring précédent, sans x2 de manche (245 points parfaits).

### Ajouté (domaine personnalisé)
- **Domaine public `https://vquizz.com`** : le Worker répond en HTTPS sur ce domaine et
  `/api/health` y expose la génération de reset. `ALLOWED_ORIGINS` accepte désormais ce
  domaine ainsi que l'ancien `workers.dev`, conservé comme alias technique. La documentation
  utilise le nouveau domaine comme adresse canonique.

### Ajouté (vérification e-mail et reset global)
- **Inscription avec e-mail vérifié obligatoire** : code aléatoire à 6 chiffres envoyé
  via Resend, hash PBKDF2 salé, expiration 15 min, 5 tentatives et renvoi. Aucune session
  n'est créée avant `POST /api/auth/verifier` ; les gardes HTTP et WebSocket exigent
  `comptes.email_verifie = 1` (`api/email-verification.ts`, `api/verification-code.ts`,
  `migrations/0006_email_verification.sql`).
- **Écran de vérification** (`src/features/account/EmailVerification.tsx`) et fin de la
  création/connexion de comptes en mode `?stockage=local` : seul l'invité y reste disponible.
- **Mise en production vérifiée** : migration `0006` appliquée, déploiement automatique
  depuis `main` contrôlé par `/api/health` et secrets Resend de production présents.
- **Reset global exécuté en production** : `scripts/reset-user-data.mjs` a créé un export
  préalable, puis vidé les 11 tables utilisateur après confirmations. La génération
  `reset-b611b966-2ef9-478f-8241-99e88eb9062d` est exposée par `/api/health` et le client
  purge ses clés `voltquiz_*` avant le preload (`src/lib/storage.ts`).
- Tests dédiés au parcours code/session, à Resend absent, à l'expiration, aux tentatives,
  à l'écran React et à la purge/idempotence du cache.
- **Preview Cloudflare isolée** : D1 `voltquiz-preview` (Europe occidentale) et KV
  `ROOMS_PREVIEW` créés puis migrés jusqu'à `0006`. `[env.preview]` déclare ses variables,
  bindings et Durable Objects sans réutiliser ceux de production. `npm run deploy:preview`
  sélectionne l'environnement pendant le build Vite et refuse tout ID de production
  (`scripts/deploy-preview.mjs`, `scripts/lib/preview-deploy.mjs`) ; preview déployée et
  contrôlée avec des ressources distinctes de la production.

## Non publié

### Corrigé (previews de branches)
- **Configuration `previews` ajoutée dans `wrangler.toml`** pour permettre à Workers Builds
  d'exécuter `npx wrangler preview` : variables de preview, D1/KV de staging existantes et
  bindings Durable Objects, dont le stockage est isolé automatiquement par Cloudflare. Les
  ressources de production ne sont pas utilisées.

### Modifié (connexion et inscription)
- **Rate limit `/api/auth/*` porté de 5 à 10 requêtes/min/IP** : les parcours de connexion,
  d'inscription et de vérification e-mail disposent de davantage de marge, tout en conservant
  une protection contre le brute-force. Les autres routes API restent limitées à 30 req/min/IP.
  Un test du Worker vérifie que les 10 premières requêtes passent et que la 11e reçoit une 429.

### Ajouté (duel en ligne, phase 5/5 : matchmaking classé)
- **Matchmaking contre un inconnu** : Durable Object singleton `Matchmaking`
  (`durable-objects/Matchmaking.ts`, binding `MATCHMAKING` + migration wrangler
  tag `v2`, logique PURE `matchmaking-engine.ts`) et route WebSocket
  `/api/matchmaking` (`api/matchmaking.ts`) : token vérifié avant l'upgrade,
  **ELO lu en base D1** (jamais déclaré par le client), handshake-safe (le client
  envoie `sync` à l'ouverture, rien côté serveur pendant le 101).
- **Règle d'appariement** : ELO le plus proche dans ±100 au départ, tolérance
  élargie de +10/s, **FIFO strict après 60 s** ; alarm périodique (10 s) ;
  sections critiques sérialisées (`blockConcurrencyWhile`). À l'appariement, le
  DO crée la room KV (config `type: 'classe'`, aléatoire) et notifie les 2
  joueurs, qui rejoignent par le flux duel normal — l'ELO (K=32) est appliqué en
  fin de duel par `DuelRoom`.
- **Client** : bouton « Jouer contre un inconnu (classé) » dans le lobby duel,
  phase `matchmaking` du reducer (temps d'attente affiché), écran
  `FileAttenteMatchmaking.tsx` avec annulation, `apiMatchmakingSocket()` +
  messages miroir `MessageMatchmaking`.
- Tests : 7 tests moteur pur, 4 tests route, 4 tests reducer, 4 tests composant ;
  **E2E réel** : 3 clients — appariement via la file, duel classé complet,
  ELO 1016/984 en base, delta +16 dans l'historique, classement à jour, annulation
  d'un client en attente (15 contrôles OK).

### Ajouté (duel en ligne, phase 4/5 : historique et classement ELO)
- **Routes de lecture de l'historique** (`api/duels.ts`, câblées dans
  `worker-api.ts`) : `GET /api/duels` (mes duels, résumés orientés « vu par
  moi » SANS le détail JSON), `GET /api/duels/<id>` (détail complet `DetailDuel`,
  participants seuls), `GET /api/duels/amis/<pseudo>` (V/D/égalités + duels
  contre un ami, amitié acceptée requise, segment `amis` routé avant `:id`),
  `GET /api/classement-elo` (`?amis=1` : moi + amis acceptés).
- **Écran Amis enrichi** : section « Mes duels récents », bouton « Historique »
  par ami (face à face V/D/E + duels), détail dépliable à la demande (points et
  temps par question et par joueur via `DetailDuelView.tsx`), section
  « Classement ELO » avec bascule Global / Mes amis. Types miroir dans
  `src/lib/api.ts`.
- Tests : 8 tests worker (`api-duels.test.ts`), 4 tests composant
  (`amis-historique.test.tsx`) ; **E2E réel** : duel amical complet joué via
  WebSocket puis relu par les routes (21 contrôles OK, ELO inchangé après un
  amical).

### Ajouté (duel en ligne, phase 3/5 : amis et défis)
- **Écran « Amis »** (`src/features/amis/`) : bouton « Amis » sur l'accueil avec
  **badge de notification** (demandes d'ami + défis reçus, poll 30 s,
  `src/shared/hooks/useBadgeAmis.ts`) ; sections défis reçus (accepter/rejeter),
  demandes reçues/envoyées, liste d'amis avec **Défier** (thème+niveau ou
  aléatoire) et Retirer, ajout par **pseudo** ou **code ami `VQ-XXXXXX`**
  (le sien affiché à copier). Gates : compte requis, mode `d1`.
- **Routes serveur** `api/amis.ts` + `api/defis.ts` (câblées dans `worker-api.ts`) :
  pseudos normalisés, réponse réservée au destinataire, **auto-acceptation** des
  demandes réciproques, amitié acceptée requise pour défier (403), room KV créée
  **à l'envoi du défi** (`creerRoomKV` factorisé de `api/room.ts`, TTL 25 h),
  type `amical` forcé (hors ELO), **expiration paresseuse à 24 h**.
- **Défi → duel** : `navigateToDuel({ roomId, defiId })` (type `ContexteDuel` dans
  `src/lib/duelProtocol.ts`) fait rejoindre la room automatiquement par
  `DuelOnline` ; le salon d'attente surveille la réponse de l'ami (poll 4 s,
  refus/expiré/annulé -> message + retour lobby) et annule le défi à la sortie ;
  le lobby du duel liste les **défis reçus** (accepter -> rejoint la room).
- Tests : 17 tests worker (`api-amis-defis.test.ts`), 7 tests composant écran Amis,
  3 tests du badge ; **E2E réel** : chaîne complète 3 comptes → demande →
  acceptation → défi → duel WebSocket démarré dans la room du défi (20 contrôles
  OK) + refus/annulation/tiers interdits. 409 tests au total, couverture au-dessus
  des seuils.

### Ajouté (duel en ligne, phase 2/5 : interface joueur)
- **Écran « Duel en ligne »** (`src/features/duel-online/`) : lobby (créer un duel
  à thème+niveau ou aléatoire, rejoindre par code), salon d'attente avec code à
  copier et **lien d'invitation `?duel=<code>`** (ouverture directe + reunion
  automatique), partie en simultané (minuteur synchronisé sur l'horloge serveur,
  scores et progression de l'adversaire en direct, feedback de manche, bannières
  de déconnexion/reconnexion), résultat (vainqueur, scores, delta ELO, revanche).
  Gates : compte requis (pas les invités) et mode serveur `d1`.
- **Tirage déterministe client** (`src/lib/duelDraw.ts`, module pur) : même graine
  + config + corpus de base versionné = mêmes questions sur les 2 clients ; utilise
  UNIQUEMENT `loadThemes()` + `CORPUS_VERSION` (jamais `useThemes()`, qui fusionne
  des questions locales divergentes) ; filtre de forme miroir de la validation
  serveur ; mélange des réponses seedé. Protocole miroir dans
  `src/lib/duelProtocol.ts`, machine à états client pure dans `duelReducer.ts`.
- **Tuile « Duel en ligne » activée** sur l'accueil (`ModeTabs.tsx`) : elle ouvrait
  jusque-là un placeholder désactivé « à venir » ; le duel local sur le même
  appareil reste désactivé (décision atelier visuel, commentée dans le code).
- `apiCreateRoom` prend la config du duel (validée serveur), `apiJoinRoom` ne
  prend plus de pseudo (le serveur le déduit du token). `CORPUS_VERSION` déclarée
  dans `src/data/questions.d.ts`.
- **Vérifié de bout en bout sur le runtime local** : 2 clients utilisant le VRAI
  module de tirage et le VRAI corpus (16 thèmes) → serveur accepte les 2
  propositions, en aléatoire ET en thème+niveau (16 contrôles OK). 25 nouveaux
  tests (382 au total), couverture en hausse (global 60,5/53/58,9/62,4 ;
  duelDraw et duelProtocol à 100 %).
- Docs : nouveau `docs/features/duel-en-ligne.md`, README (section joueur
  « Jouer en duel en ligne »), `docs/features/accueil.md`, `docs/design.md`
  (nouvelle feuille `duel-en-ligne.css` importée avant `contraste.css`),
  `docs/jeu.md`, `docs/stockage-d1.md`, `docs/securite.md`, `docs/tests.md`,
  `docs/INDEX.md`.

### Ajouté (duel en ligne, phase 1/5 : serveur arbitre)
- **Moteur de duel en ligne** (`durable-objects/duel-engine.ts`, module pur testé sans
  workerd) + Durable Object `DuelRoom.ts` réécrit en **arbitre autoritaire** : 10
  questions en simultané, scoring serveur (`pointsFor` + bonus de série), minuteurs
  par alarms (timeout de question, pause de manche, reconnexion de 25 s une fois),
  forfait sur abandon volontaire ou 2e déconnexion.
- **Anti-triche serveur** : graine commune, tirages des 2 clients comparés (sinon
  annulation), set diffusé sans la bonne réponse, temps de réponse mesuré par le
  serveur, pseudo imposé par le token, validation de forme des questions, plafond
  64 Ko/message. Correctifs de concurrence trouvés par le test de bout en bout :
  création du moteur sérialisée (`blockConcurrencyWhile`, 2 upgrades simultanés) et
  protocole `sync` à l'ouverture (un message parti pendant le handshake peut être
  perdu).
- **Migration D1 `0005_duel_online.sql`** : tables `duels` (historique détaillé +
  deltas ELO), `amis` et `defis` (phases 3/4) + colonnes `comptes.elo` (1000 par
  défaut) et `comptes.code_ami` (`VQ-XXXXXX`, backfill SQL + génération à
  l'inscription avec retry anti-collision).
- **ELO des duels classés** (`api/elo.ts`, K = 32) appliqué en fin de duel par le DO
  et persisté (`duels.elo_delta_a/b`, `comptes.elo`) ; les duels entre amis restent
  hors ELO (décision client).
- **Config de room validée** sur `POST /api/room` (type amical/classé, thème+niveau
  ou aléatoire, format simultané) stockée en KV et lue par le DO à la 1re connexion.
- **Vérifié de bout en bout sur le runtime local** (workerd + D1 locale + WebSocket
  réels) : duel complet avec timeout serveur par alarm, forfait + ELO (+16/−16)
  persistés en base, annulation sur tirages différents. 37 nouveaux tests
  (357 au total), lint/typecheck/lint:arch verts.
- Correctif préalable validé par le client : `src/data/theme-manifest.js` régénéré
  (`CORPUS_VERSION` périmée sur `main`, bloquait le lint de toute nouvelle branche).

### Ajouté (animations de feedback)
- **Corrigé : l'animation d'apparition `pop` était écrasée** par une autre animation du même nom dans `modes.css` (simple battement) : cartes, résultat, feedback et fenêtres n'apparaissaient plus en fondu. Celle de `modes.css` s'appelle désormais `pulse-bonne`.
- Nouveau fichier `src/styles/feedback.css` : transition d'entrée à chaque changement d'écran ; question et réponses qui rejouent leur apparition à chaque question ; flash rouge autour de l'écran sur une erreur ; bonne réponse ratée qui clignote ; barre du minuteur qui tremble et message « Temps écoulé » quand le temps est fini ; puces score et série qui rebondissent à chaque gain ; puce des vies (Rogue Quizz) qui tremble en rouge sur une vie perdue ; boutons qui s'enfoncent au toucher ; barre d'XP qui se remplit en fin de partie.
- Score final qui défile jusqu'au total (`src/shared/hooks/useCountUp.ts`), désactivé si les animations sont coupées ou si le système demande moins de mouvement.
- `prefers-reduced-motion` annule aussi les délais d'animation.
- Doc agents : section « Animations et feedback » dans `docs/design.md` (chaque action doit avoir un retour visuel), item dans la checklist de merge, pointeur dans `AGENTS.md` ; `scripts/check-repo.mjs` refuse deux `@keyframes` du même nom.

### Corrigé (corpus, étape 3c : youtube-streaming retiré, réponses annotées nettoyées, relecture partielle)
- **youtube-streaming retiré du jeu** (`actif:false`) : 42 % de questions fausses ou ambiguës à l'audit, le thème est absent du manifeste et du corpus servi (16 thèmes actifs, 23 032 questions jouables). Ses questions restent dans `content/` pour une future relecture.
- **2 280 réponses annotées nettoyées** (commentaires entre parenthèses retirés par script, type « Squeezie (plus gros aujourd'hui) ») : dette `reponse-annotee` ramenée de ~4 100 à 1 457. 2 003 corrections écartées car le nettoyage révélait un défaut masqué (surtout `reponse-dans-question` : la bonne réponse figure dans l'énoncé) ; ces questions restent en dette.
- **637 questions relues et corrigées par sous-agents** dans 4 des 5 thèmes au-delà de 20 % d'erreurs (technologie 211 + 1 remplacement, auto 267 + 16, cuisine 96 + 25, nature 22) : énoncés qui nommaient la bonne réponse reformulés, erreurs factuelles corrigées, ambiguïtés levées, annotations retirées. La relecture de musique (5e thème) est à reprendre.

### Corrigé (corpus, étape 3b : audit factuel et défauts systématiques)
- **Audit factuel par échantillon** (50 questions tirées au hasard par thème, 850 au total, vérifiées par des sous-agents avec recherche web) : 17,5 % de questions fausses, périmées ou ambiguës (8,6 % franchement fausses ou périmées). Taux par thème : youtube-streaming 42 %, nature 30 %, musique 26 %, cuisine et auto 24 %, technologie 22 %, economie, jeux-videos et mythologie 14 %, sport 12 %, histoire, sciences et mangas-animes 10 %, geographie, culture-generale et espace 8 %, cinema-series 4 %. Les 166 corrections proposées (dont 8 remplacements) ont été relues puis appliquées.
- **Bloc de cuisine à index décalés** : un générateur avait fait tourner l'index de la bonne réponse (0, 1, 2, 3...) sans déplacer les réponses sur 100 questions ; 50 désignaient un leurre comme bonne réponse (konjac, bromélaïne, 9 bars...). Toutes vérifiées et corrigées. Les autres séquences d'index tournants du corpus ont été contrôlées : correctes.
- **49 questions de mythologie mal encodées** (« dÃ©esse ») réencodées ; 4 se révélaient des doublons et ont été remplacées.
- Nouvelles règles qualité : **`encodage`** (aucun cas restant), **`reponse-annotee`** (commentaire entre parenthèses dans une réponse, en dette) et **`quasi-doublon`** resserrée : même bonne réponse ET similarité >= 0,6 (le seuil 0,4 de l'appli signalait surtout des questions de même forme sur des sujets différents : 4 348 entrées ramenées à 468 vrais quasi-doublons). 9 vrais doublons révélés par les corrections ont été remplacés par des questions nouvelles.
- `check-repo` vérifie que `src/data/theme-manifest.js` (versionné) correspond au contenu (`CORPUS_VERSION`), sinon `npm run gen:manifest`.

### Corrigé (corpus, étape 3a : questions qui gâchaient le jeu)
- **668 questions corrigées en place** (id et position conservés, Quizz du jour stable hors questions touchées) dans les 17 thèmes servis : 367 « réponse dans la question » réécrites, 58 doublons exacts remplacés par des questions nouvelles, 20 « réponses en double » et 246 questions à 2 ou 3 réponses complétées à 4 (dont les « Vrai ou faux » reformulés). Plus aucun de ces défauts dans le corpus servi (seuls restent ceux des thèmes retirés insolite et pop-culture).
- Une vingtaine d'erreurs factuelles corrigées au passage (ex. Eurovia appartient à Vinci et non à Bouygues, Lexus LFA 4,8 L, Jake Paul frère de Logan Paul, Le Rire Jaune = Kevin et Henry Tran, Kiyoharu Toda dans Real).
- Nouvel outil `npm run questions:apply` (`scripts/questions-apply.mjs`) : corrections en place depuis un fichier, id et position conservés, aucune correction ne peut ajouter de défaut, tout ou rien (doc : `docs/ajouter-questions.md`, section 7).

### Ajouté (corpus, étape 2/3 : import et qualité)
- **Dépôt des nouvelles questions dans `content/inbox/`** + `npm run questions:import` (`--dry-run` possible) : vérifie le thème, les règles qualité, les doublons exacts et les quasi-doublons (même similarité que l'appli), ajoute les acceptées **en fin** de fichier de thème avec un id, et réécrit le fichier inbox avec les seules refusées annotées (`rejet`). Un fichier inbox par sous-agent = aucun conflit git.
- **Lint qualité du corpus** (`npm run questions:lint`, lancé aussi par `npm run lint`, `scripts/lib/quality.mjs`) : réponse présente dans la question, question > 150 caractères, réponse > 60, réponses en double, nombre de réponses différent de 4, bonne réponse trahie par sa longueur, doublon exact, format invalide. Les défauts existants sont listés dans `content/qualite-dette.json` (ratchet) : toute nouvelle violation fait échouer le lint, et la dette ne peut que diminuer (`--update-dette` ne fait que retirer).
- `engines.node >= 22.18` dans `package.json` : les scripts du corpus importent directement `src/lib/schema.ts` et `similarity.ts` (retrait natif des types par Node).

### Modifié (format du corpus, étape 1/3)
- **Le corpus quitte les 484 fichiers `src/data/questions-*.js` pour du JSON** : `content/themes.json` (métadonnées des thèmes une seule fois, `actif: false` pour les thèmes retirés, remplace la liste `RETIRED` codée en dur) + un fichier par thème `content/questions/<theme>.json` (une question par ligne, diffs lisibles). Aucun changement pour le joueur : `corpus.json` est **strictement identique** hors identifiants (vérifié en deep-equal, même ordre), `count:questions` identique, tirage du Quizz du jour identique (l'ordre des questions est conservé).
- **Identifiant stable par question** (`<theme>-<hash>`, attribué une fois, jamais recalculé), transporté jusqu'au runtime (`Question.id`, stocké en `qid` dans IndexedDB pour garder la clé auto-incrémentée qui préserve l'ordre). Les stats, overrides et signalements restent indexés par texte pour l'instant (étape 3).
- **Règle 7 réécrite** (validée par le client) : corriger ou supprimer une question existante est autorisé dans une branche relue, en conservant son id et sans réordonner. Nouveau `npm run questions:ids` (`scripts/assign-question-ids.mjs`) pour les questions ajoutées sans id ; scripts `count`/`audit`/`dedupe`/`gen-*` adaptés (`scripts/lib/content.mjs`) ; script one-shot `scripts/migrate-questions-to-json.mjs` conservé pour traçabilité.
- Repli si `corpus.json` est indisponible : 17 chunks JSON (`theme-questions-*`, exclus du précache) au lieu de 484 chunks JS. `check-repo` échoue si un ancien fichier `src/data/questions-*.js` réapparaît. Test permanent `tests/data/content.test.ts`.

### Corrigé (audit du 2026-11-26)
- **Scripts de test ciblés cassés** : `test:game`, `test:game:duel`, `test:game:daily`, `test:scoring`, `test:draw`, `test:similarity`, `test:accounts` pointaient vers des `.js`/`.jsx` disparus depuis la migration TS (aucun test lancé) ; `test:game:survival` remplacé par `test:game:rogue`.
- **`lint:arch` aveugle** : madge ignorait 57 fichiers faute de résoudre les alias `@lib/...` ; il lit désormais `tsconfig.json` (162 fichiers analysés, 0 cycle).
- **Source maps publiées en prod** (code source complet téléchargeable) : `*.map` ajouté à `public/.assetsignore`.
- **Rogue : bonne réponse décalée après un 50/50 ou un Domino** quand deux réponses masquées la précédaient (index recalculé sur une valeur déjà décrémentée) — `appliquerMasquees` dans `src/lib/rogueRun.ts`, testé.
- **Emojis retirés de l'UI et de la doc** (règle 1) : symboles éclair et attention remplacés par les icônes `bolt`/`alert` (`ModeConfirmModal`, `Tutorial`, `RelicChoice`), texte « Malus : » dans l'infobulle de `TopBar` ; coches de `docs/stockage-d1.md` remplacées par du texte.
- **Doc périmée** : mode Survie remplacé par Rogue Quizz dans `AGENTS.md`, `README.md`, `docs/jeu.md` (nouvelle section Rogue), `docs/features/accueil.md`, `docs/tests.md` ; plus de « 263 fichiers » ni de comptage du corpus en dur ; taille réelle de `corpus.json` (~5,9 Mo).

### Ajouté
- **Garde-fous automatiques pour les agents** : `scripts/check-repo.mjs` (`npm run check:repo`, lancé aussi par `npm run lint`) fait échouer le lint si un emoji apparaît dans le code ou la doc, si un chemin cité dans `AGENTS.md`/`README.md`/`docs/` n'existe pas, si un script npm cite un fichier absent, ou si un terme périmé revient (mode Survie, nombre de fichiers de questions en dur, tests `.jsx`).
- **`AGENTS.md`** : section « Avant de commencer » (fetch + fast-forward, état vert, le code fait foi), règles 15 (renommer/supprimer une feature = grep et mise à jour de toute la doc) et 16 (pas d'historique ni de chiffres périssables) ; erreurs corrigées (PWA, `eslint.config.js`, plus de CI). Sections d'historique déplacées : procédure d'ajout en masse et de dédoublonnage dans `docs/ajouter-questions.md` (section 6).
- **`docs/methodologie.md`** : brief type des sous-agents (CHANGELOG réservé au parent, lien `node_modules`, fichiers réservés), format des commits (trailer sur sa propre ligne), checklist de merge complétée (typecheck, dry-run toujours, partie jouée à la main après un refactor de jeu, code mort, feature renommée) et tableau « leçons de l'audit ».

### Modifié (corpus)
- **`public/corpus.json` n'est plus versionné dans git** (il l'était par erreur depuis le 24/11 malgré `.gitignore`, ~6 Mo ajoutés à l'historique à chaque lot de questions). Il est désormais généré, avec `theme-manifest.js`, par un plugin Vite (`generateCorpus` dans `vite.config.ts`) au démarrage de **chaque** `vite`/`vite build` : `npm run build`, `npm run deploy`/`deploy:preview` (qui lançaient `vite build` direct et sautaient les anciens hooks `predev`/`prebuild`, supprimés) et le build Cloudflare, quelle que soit sa commande.

### Performance
- **Précache PWA divisé par ~2 (12,4 -> 6,9 Mio)** : les chunks `questions-*.js`, qui dupliquent `corpus.json`, sont exclus du précache (`globIgnores` dans `vite.config.ts`) ; ils restent servis en ligne pour le repli.

### Modifié
- **`useGame.ts` refactoré (1195 -> 364 lignes, 0 `eslint-disable` au lieu de 7)** : logique Rogue extraite dans `src/features/game/useRogue.ts`, fonctions pures dans `src/lib/rogueRun.ts` (16 tests), types dans `gameTypes.ts`, helper `useLatest.ts`. API de `useGame` inchangée.
- **`worker-api.ts` découpé** (807 -> 101 lignes, routeur seul) : routes et helpers dans le nouveau dossier `api/` (http, session, crypto, kv, auth, games, classement, progression, soumissions, admin, room, stats), sans changement de comportement ; `api/` ajouté à `tsconfig.json`, ESLint et au script `lint`.
- **`src/lib/relics.ts` découpé** : catalogue des reliques dans `src/lib/relics-catalog.ts` (ré-exporté, imports inchangés).
- **Seuils de couverture relevés** (ratchet) : global 55/48/52/58, `src/lib/**` 62/62/74/63 (statements/branches/functions/lines).
- Dépendances mineures : wrangler 4.168, vitest 5.1, typescript-eslint 8.74, `@cloudflare/vite-plugin` 1.70.2 (lockfile seul).

### Supprimé
- Code mort utilisé seulement par les tests : `removeOverride`, `loadThemeQuestions`, `isSuspecte`, `successRate`, `similarityScore`, `trouverSimilaires` (et leurs tests). Type `SimilarHit` désormais exporté par `similarity.ts` au lieu d'être recopié dans le formulaire de question.

### Modifié
- **Icône d'appli pour l'écran d'accueil (iPhone, Android)** : icônes régénérées avec le logo VQuizz plus grand (recadré sur le logo réel), favicon 48 px, balises iOS (`apple-mobile-web-app-title` « VQuizz », lancement plein écran, barre d'état fondue dans le bleu nuit) ; marges `safe-area-inset-top` pour que le contenu ne passe pas sous l'heure / l'encoche en plein écran.
- **Fin de partie allégée et lisible (atelier)** : 4 blocs seulement — titre + gros score + « Nouveau record ! » ; 3 tuiles à gros picto (bonnes réponses, temps moyen par question, meilleure série — `ResultTiles.tsx`) à la place des lignes de texte ; une ligne « Record » + pastille « Top 10 · #rang » ; XP gagnée en une ligne avec barre de niveau (`ResultXp.tsx`, détail par thème seulement s'il y en a plusieurs). Bouton « Rejouer » raccourci. Tient sur un écran sans défilement (vérifié en 360×640).
- **L'appli s'appelle désormais VQuizz** (demande client) : titre de l'onglet, nom de l'appli installée (manifest PWA), tutoriel « Bienvenue sur VQuizz », texte et image de partage, écran d'erreur, carte serveur admin, README, docs et commentaires. Nouvelles icônes d'appli (`public/icons/*`) générées à partir du logo VQuizz sur fond bleu nuit (zone sûre respectée pour l'icône « maskable »). Logo VQuizz aussi sur l'écran de connexion. **Identifiants techniques inchangés** (`voltquiz_*` en localStorage, base D1, Worker, URL) pour ne casser ni les données ni le déploiement ; fichiers de questions et migrations D1 non modifiés (règle 7).
- **Fin de partie (atelier)** : plus de grosse icône, titre « PARTIE TERMINÉE » en capitales et en gras, score et « Nouveau record ! » réunis en une seule section (`.bloc-score`), libellé « pts » en jaune, record et bandeau Top 10 plus discrets, titre « XP gagnée » centré, textes du bloc XP harmonisés à 13 px.
- **Badges et Statistiques** : titre centré en gras, bouton « Accueil » remplacé par une petite croix de fermeture en haut à droite (`.btn-fermer-ecran`, libellé accessible « Retour à l'accueil »).
- **Partie** : étiquette du thème agrandie.
- **Écran Classement (atelier)** : onglets de mode à coins arrondis 16 px (au lieu de pilule, aussi sur Badges et Compte), filtres centrés en 2 colonnes de même largeur.
- **Partie (atelier)** : étiquette du thème centrée à coins de 5 px, infos centrées dessous ; toutes les questions en bleu roi en mode clair (règle globale `.question`).

### Corrigé
- **Titres d'écran invisibles en mode clair** (« Classement » blanc sur blanc) : titres `.hero .logo` en gras, token `--titre` (blanc en sombre, bleu roi en clair).
- **Écran de partie sur un seul écran (demande client)** : en-tête sur deux niveaux (thème en gros, puis infos niveau / manche / question / score sur une ligne), question dont la taille suit la hauteur d'écran, réponses plus compactes, bouton « Signaler » discret ; le retour après réponse (« Raté. La bonne réponse était… », anecdote) s'affiche dans un encart **épinglé en bas de l'écran**, toujours visible. Questions (> 110 caractères, ~1 % du corpus) et réponses (> 45 caractères) très longues en texte réduit. Vérifié sans défilement de 320×568 à 1280×800, y compris sur les 3 questions les plus longues du corpus. Nouveau `src/styles/partie-compacte.css`.
- **Texte des questions en bleu roi `#1E3FA8` en mode clair** (choix client ; blanc en sombre), via le token `--question`.
- **Accueil sur un seul écran, sans défilement, quelle que soit la taille** (vérifié de 320×568 à 1280×800) : logo et tuiles dimensionnés aussi selon la hauteur d'écran (`dvh`), espacements resserrés sous 760 px et 660 px de haut. Tuiles un peu plus petites mais pictos (48 % de la tuile) et libellés plus grands ; logo remonté de 5 px ; liens du bas sur une seule ligne (icônes masquées sous 380 px de large).
- **Refonte de l'accueil (maquette du client) : on choisit son mode, le reste se passe en popin, plus aucun défilement.** Logo **VQuizz** installé (`public/logo-vquizz.png`, fond rendu transparent à partir de l'image fournie ; variante lettres bleu nuit `logo-vquizz-clair.png` pour le mode clair). 4 grandes tuiles de mode carrées (picto jaune, nom en capitales). Solo ouvre `ThemePickerModal` : carrousel en boucle infinie dont la carte centrale est le thème choisi, bouton « Thème aléatoire » qui fait tourner le carrousel façon roulette (`useCarousel.spinTo`), difficulté, « C'est parti ! ». Survie et Quizz du jour ouvrent `ModeConfirmModal` (règles, record/série, lancement). Supprimés car remplacés : `LevelModal`, `FixedCta`, `RandomModal` + `useRoulette`, `DuelNames`, `ModeDescription` (contenu repris dans la popin), `cta-fixe.css`, `roulette.css` ; `ThemeGrid` devient `ThemeCarousel`. `.app` ne réserve plus 110 px pour la barre fixe. `prefersReducedMotion()` ajouté à `src/lib/nav.ts`. Test `app-shell` adapté au nouveau parcours.

### Corrigé
- **Boutons de difficulté anormalement hauts** : l'icône de niveau (`Bars`) portait la classe `.barres` du graphique des stats (hauteur 80 px) ; renommée `.icone-barres`.

- **Nouvelle identité visuelle choisie à l'atelier : palette « Bleu roi » + police Sora.** Sombre : fond bleu nuit `#0A1A40`, cartes bleu roi `#1E3FA8`, accent jaune `#FFD23F` ; clair : fond blanc, cartes `#2D5BFF` à texte blanc, même jaune (`tokens.css`, `palette.css`, détail dans `docs/design.md`, ancienne palette archivée). Police **Sora** (OFL) embarquée dans `public/fonts/` et précachée par la PWA (`woff2` ajouté aux `globPatterns`) — décision : un fichier de police local (~49 Ko) plutôt qu'une dépendance npm ou un appel à Google Fonts, pour rester 100 % hors ligne et sans tiers ; contre : mises à jour de la police manuelles. Boutons et champs héritent désormais de la police de la page. Couleurs en dur alignées (manifest, `theme-color`, image de partage, écran d'erreur).
- **Contraste vérifié écran par écran (WCAG AA) en sombre et en clair** : nouveau `src/styles/contraste.css` (texte des surfaces « carte » toujours lisible, texte foncé sur les réponses de partie, les pastilles « Niv. » et la puce du thème, bouton « Signaler » et gains lisibles en clair). Avant : texte blanc sur jaune/vert vifs (ratio < 2).
- **« Prochain badge » plus compact** : petit blason à gauche, nom, compteur et barre à droite.

### Ajouté
- **Nouveau thème « YouTube & Streaming »** (`youtube-streaming`, icône `play` ajoutée dans `Icon.tsx`, couleur `#e879f9`) : pack de départ de 142 questions (YouTube, Twitch, Netflix, Disney+, Prime Video, Spotify, TikTok, records, créateurs français...). Objectif : monter à 1400 questions comme les autres thèmes. Test schéma ajusté (17 thèmes, seuil 100 pour ce thème en cours de remplissage, objectif 1400). Doc `docs/design.md` mise à jour.

### Corrigé
- **Audit du corpus (questions à jour)** : 2 erreurs factuelles corrigées après vérification web (nov. 2026) — (1) « Combien de Coupes du monde l'Espagne a-t-elle remportées ? » : bonne réponse « 1 » → **« 2 »** (2010 + finale gagnée le 19 juillet 2026 contre l'Argentine 1-0 a.p.) ; (2) « En 2026, combien de tomes compte Hunter x Hunter ? » : « plus de 40 » → **« plus de 20 »** (tome 39 sorti au Japon le 3 juillet 2026). Toutes les autres questions « Coupe du monde » (Argentine 3, Allemagne 4, Italie 4, Brésil 5, France 2, USA féminines 4, Pelé 3, handball France 6) et événements 2024-2026 (JO Paris 2024, Euro 2024, Ballon d'Or 2024/2025, JO hiver 2026 Milan-Cortina, CDM 2026 à 48 équipes/16 villes, zone euro 20 pays, Switch 2 en 2025…) vérifiées et correctes.
- **Nouveau script d'audit** `npm run audit:questions` (`scripts/audit-questions.mjs`) : liste automatiquement les 313 questions « à risque de péremption » (année >= 2024 ou marqueur temporel « actuellement », « dernier… ») par thème, avec la bonne réponse affichée — à relrelire périodiquement (`--theme sport` pour filtrer).

### Modifié
- **Thèmes « insolite » et « pop-culture » retirés du corpus servi** : exclus des générateurs (`scripts/gen-manifest.mjs`, `gen-corpus-json.mjs`, `count-questions.mjs` via `RETIRED`) — 16 thèmes actifs servis (17 192 questions), les 2 thèmes restent dans les fichiers source (règle 7) mais n'apparaissent plus dans le manifeste, `corpus.json` ni le comptage. Correction au passage : les métadonnées vides de `questions-redistribution.js` n'écrasent plus celles des autres fichiers (thème `sciences` affiche désormais « Sciences | flask | #2dd4bf » au lieu de valeurs par défaut).

### Ajouté
- **Anti-doublons de pseudos renforcé (leetspeak côté serveur)** : la normalisation serveur (`worker-api.ts`) réutilise désormais `normalizePseudo` du client (`src/lib/moderation.ts`) qui décode le leetspeak — avant, `Joris` et `J0ris` étaient deux comptes distincts. Désormais `J0ris`, `JÔRIS`, `joris` = même `pseudo_normalise` → 409 « déjà pris ». Tests : 2 nouveaux cas dans `api-auth-moderation.test.ts` (J0ris et JÔRIS → 409).
- **Modération renforcée des pseudos (transphobie, anti-LGBTQ+) + vérification serveur** : la blocklist `src/lib/moderation.ts` couvre désormais aussi la transphobie (`tranny`, `shemale`, `travelo`, `transphobe`…) et l'anti-LGBTQ+ (`groomer`, `agendalgbt`, `ideologiedegenre`, `lesbophobe`, `biphobie`…), avec un flag `exact: true` pour forcer l'égalité exacte sur les termes à risque de faux positifs (`trav` ne bloque pas « travail »). La modération est désormais vérifiée **côté serveur** dans `worker-api.ts` (route `/api/auth/inscription` → 400 si terme bloqué), pour bloquer aussi les appels directs à l'API qui contournent le client. Tests : 5 nouveaux tests serveur (`tests/unit/worker/api-auth-moderation.test.ts`) + 3 nouveaux tests unitaires dans `accounts.test.ts`.
- **Bouton croix « quitter la partie » dans la TopBar** : en cours de quizz (solo, duel, survie, quotidien), une croix à droite de la barre haute permet de revenir au menu principal. Les résultats partiels sont **enregistrés** (record, historique, XP sur les questions déjà répondues) via `persistResult`, puis retour direct à l'accueil sans passer par l'écran de résultats. Implémentation : `onQuit` dans `useGame`/`Game`/`Screens`/`App` (`quitter()` persiste puis `navigateTo('accueil')`), fonction `abandonner()` dans `useGame.ts` (total = questions effectivement répondues), bouton dans `TopBar.tsx` (icône `x`), style `.bouton-quitter` dans `partie.css`. Tests : `tests/integration/game-quit.test.tsx` (2 tests : abandon après 3 bonnes réponses avec score partiel, abandon dès la 1re question). Tests existants mis à jour avec `onQuit` mocké.

- **Guide pas à pas pour ajouter des questions/thèmes** : `docs/ajouter-questions.md` (référencé dans `docs/INDEX.md` et `docs/questions.md`) — nouveau fichier `questions-*.js` uniquement (règle 7), format JSON, couleurs et icônes autorisées (listées), commandes de vérification (`count:questions`, `test:data`, lint/typecheck/test), checklist avant commit, et ce qui est automatique (manifest + `CORPUS_VERSION` → invalidation IndexedDB, chunk lazy + précache PWA).
- **Corpus de questions indexé dans IndexedDB** : au premier lancement (ou après un changement de version du corpus), les 263 chunks `questions-*.js` sont chargés une fois et indexés dans IndexedDB (`src/lib/question-db.ts`, base `voltquiz-questions`, index `by_theme` / `by_theme_niveau`) ; aux démarrages suivants, `loadThemes()` lit depuis IndexedDB (beaucoup plus rapide que 263 requêtes de chunks). Version du corpus = hash des fichiers généré par `scripts/gen-manifest.mjs` (`CORPUS_VERSION` dans `theme-manifest.js`) : tout changement d'un fichier `questions-*.js` invalide le cache. Repli gracieux sur les chunks si IndexedDB est indisponible (navigation privée). Tests : `tests/unit/lib/question-db.test.ts` (stub IDB en mémoire) + `tests/unit/lib/questions-load.test.ts` (logique IDB vs chunks).
- **Overrides admin** (modifier/supprimer une question du corpus sans toucher aux fichiers source, règle 7) : nouvelle clé `voltquiz_overrides` + `src/lib/overrides.ts` (`setOverride`/`removeOverride`/`applyOverrides`, indexé par texte normalisé), appliqué dans `loadThemes()` après les exclusions. Bouton « Modifier » dans la vue admin (`ReportedSection` + nouveau `EditQuestionForm.tsx`) : pose un override `{ action: 'modifier', question }` effectif au rechargement. Synchronisé cross-device via `sync_client` en mode `d1`. Tests : `tests/unit/lib/overrides.test.ts` (6 tests).
- **Stats de qualité par question + filtre auto du tirage** : chaque partie enregistrée cumule `{ total, correct }` par question (clé `voltquiz_stats_questions`, `src/lib/question-stats.ts`, texte normalisé) ; au tirage, `filterByQuality()` exclut les questions suspectes (taux < 5 % ou > 98 % en dur, après 20 évaluations min) si le pool reste assez grand. `q` ajouté à `GameDetail` et renseigné dans `useGame`. Tests : `tests/unit/lib/question-stats.test.ts` (8 tests).
- **Corpus communautaire cross-device (D1)** : nouvelles routes serveur `GET /api/questions?themeId=&page=&limit=` (session requise, soumissions `etat='validee'` paginées, `reponses` parsé, lignes illisibles ignorées) et `POST /api/soumissions/valider|refuser` (admin requis, UPDATE `etat`). Côté client : `src/lib/community.ts` (`loadCommunityQuestions`, validation zod `submissionSchema` des données reçues, dédup par texte normalisé), fusionné au catalogue dans `ThemesContext` (avec dédup local/serveur). `approveSubmission` pousse aussi la validation côté serveur (best-effort) ; nouveau `refuseSubmission` (etat `refusee`) branché sur le bouton « Refuser » de la vue admin. `removeQuestion`/`removeSubmission` retirés (code mort). Tests : `tests/unit/worker/api-questions-communautaires.test.ts` (8 tests) + `tests/unit/lib/community.test.ts` (4 tests).
- **Corpus servi en un seul fichier JSON compact** : `scripts/gen-corpus-json.mjs` génère `public/corpus.json` (tout le corpus fusionné, ~2,4 Mo minifié, `version` = même hash que le manifest) au build/dev (`prebuild`/`predev`) ; `loadThemes()` fetch `/corpus.json` d'abord (1 requête, précaché par la PWA car dans `public/`, servi compressé Brotli par Cloudflare), fallback sur les 263 chunks `import.meta.glob` si indisponible ou version différente. 3 nouveaux tests dans `questions-load.test.ts`.

### Corrigé
- **Modales coupées sur petit écran** (tuto des règles notamment : bouton « C'est parti » inaccessible) : `.modal` limitée à la hauteur de l'écran avec défilement interne (`src/styles/parametres.css`).
- **Fichiers de données chargés relativement à la base Vite** : `corpus.json` (`src/data/questions.ts`) et `avatars-bloques.json` (`src/lib/avatar.ts`) passent par `import.meta.env.BASE_URL` au lieu d'un chemin absolu `/` : identique en prod (`BASE_URL = '/'`), et l'appli fonctionne aussi servie depuis un sous-dossier (build `--base ./`, utilisé par l'atelier visuel).
- **Barre du joueur qui débordait sur les boutons** (accueil, mobile) : pseudo coupé avec « … », pastille de niveau et barre d'XP sur une seconde ligne, boutons espacés par `gap` (`UserBar.tsx`, `accueil.css`, `modes.css`).
- **Usurpation d'identité dans les rooms de duel** (`/api/duel/:room`) : le pseudo venait de la query string `?pseudo=` — n'importe quel client pouvait se faire passer pour un autre joueur. Désormais le pseudo est forcé = celui du token Bearer (vérifié avant l'upgrade 101), posé en header `x-voltquiz-pseudo` sur la requête forwardée au Durable Object ; `DuelRoom` ignore la query string et attribue les messages WebSocket au pseudo de la connexion. Test : `tests/unit/worker/api-duel-pseudo.test.ts` (3 tests, dont tentative d'usurpation via `?pseudo=Victime`).
- **CSP appliquée en prod** : `CSP_REPORT_ONLY = "false"` dans `wrangler.toml [vars]` (preview reste en `"true"` pour observation). `worker.ts` pose en prod les deux headers : `Content-Security-Policy` (appliquée) + `Content-Security-Policy-Report-Only` avec `report-uri /api/csp-report` (les violations continuent de remonter pour surveillance).
- **API authentifiée par token Bearer** (audit sécurité : avant, n'importe qui pouvait lire/écrire/supprimer n'importe quelle clé `/api/kv/*`, poster des parties/records/XP pour n'importe quel pseudo, et énumérer les pseudos par oracle de timing) :
  - migration `0004_sessions.sql` (table `sessions`, TTL 30 j, 1 session par compte, révoquée à la reconnexion) ; `/api/auth/*` renvoie désormais un `token` ;
  - toutes les routes de données exigent `Authorization: Bearer <token>` (401 sinon, 503 sans DB) ; `/api/kv/<cle>` est **namespacé `<pseudo>:<cle>`** en `sync_client` ; `parties`/`records`/`xp`/`soumissions` prennent le **pseudo du token** (jamais celui du body) ;
  - `/api/admin/check` et `GET /api/soumissions` exigent `admin = 1` ; le pseudo vient du token (plus de paramètre `?pseudo=`, plus d'énumération) ;
  - anti-énumération : PBKDF2 factice si le compte n'existe pas au login ; mot de passe > 72 caractères -> 400 ; rate-limit renforcé **5 req/min/IP sur `/api/auth/*`** (30/min ailleurs) ;
  - WebSocket `/api/duel/:room?token=` : token vérifié avant l'upgrade 101 ;
  - client : header Bearer automatique (`api.ts` + fournisseur enregistré par `storage.ts`, zéro cycle), token persisté en clé locale `voltquiz_token_local` (hors `STORAGE_KEYS`, jamais synchronisé), écrit/supprimé par `accounts.ts`.
- **Base D1 branchée de bout en bout côté client** (audit : seule la table générique était alimentée) : en mode `d1` (défaut), les données métier partent désormais aussi dans leurs tables dédiées, en best-effort (un échec réseau ne bloque jamais le jeu) — comptes via `/api/auth/*` (PBKDF2 serveur, `src/lib/accounts.ts`, cache local sans secret), parties via `POST /api/parties` (`src/lib/game-history.ts`, avec colonne `pseudo`), records via `/api/records` (`src/lib/records.ts`), XP via `/api/xp` (`src/lib/xp.ts`), soumissions via la **nouvelle route** `POST/GET /api/soumissions` (`src/lib/submissions.ts`, modération admin cross-device).
- **Table `kv` renommée `sync_client`** (migration `0002_sync_client.sql`) : nom limpide pour le miroir serveur des 17 clés localStorage (blob `cle/valeur` volontaire) ; les données métier structurées ont leurs tables relationnelles dédiées. Voir `docs/stockage-d1.md`.
- **Index corrigés** (migration `0002`) : `parties.pseudo` = nouvelle colonne texte indexée (l'ancien index sur la colonne JSON `joueurs` était inutilisable avec `LIKE '%…%'`) + `GET /api/parties?pseudo=` filtre dessus ; index `soumissions(etat)` et `soumissions(theme_id)`. Migration `0003` : colonne `comptes.admin`.
- **Admin sécurisé** : `?admin=1` ne suffit plus — session compte (pas invité) requise + **flag `admin = 1` sur le compte en table D1 `comptes`** (migration `0003_admin_flag.sql`, promu par `UPDATE` SQL — aucun secret dans `wrangler.toml`), vérifié côté serveur via la nouvelle route `GET /api/admin/check` (`src/app/useAdminAccess.ts` + `App.tsx`). En `?stockage=local` (hors-ligne), l'admin est indisponible.

### Supprimé
- **`V2_ENABLED`** (porte kill-switch) : la base D1 est le stockage par défaut, plus de flag. Chaque route renvoie 503 « binding manquant » si D1/KV/DO n'est pas configuré ; les routes de santé répondent toujours. `wrangler.toml`, `worker-api.ts`, `apiHealth/apiStats` (champ `v2` retiré), `useServerStats`/`ServerCard` (statut `v2-inactive` retiré, carte « Serveur (API) »).

### Modifié
- **Questions côté client, c'est volontaire et documenté** (`docs/stockage-d1.md`) : le corpus est du contenu statique versionné avec l'app (chunks lazy servis par le worker, cacheables, zéro requête D1 par question) ; seules les soumissions des joueurs migrent serveur (table `soumissions`).
- Docs mises à jour : `docs/stockage-d1.md` (réécrit), `docs/securite.md`, `docs/features/admin.md`, `docs/comptes.md`, `docs/deploiement.md`, `docs/methodologie.md`, `docs/INDEX.md`, `AGENTS.md`.
- Tests : `tests/unit/worker/api-kv.test.ts` (sans V2, table `sync_client`), nouveau `tests/unit/worker/api-admin-soumissions.test.ts` (admin check, soumissions, filtre pseudo de `/api/parties`), `tests/unit/lib/accounts.test.ts` (modes d1 serveur mocké + local), `tests/integration/app-shell.test.tsx` (admin autorisé avec session compte, refusé en invité).

### Corrigé
- **`/api/records` et `GET /api/xp/<pseudo>/<theme>` : namespacing par compte manquant** (même faille que `/api/kv` avant le token Bearer : en prod sur `main`, toutes les clés étaient globales, donc tous les joueurs partageaient la même XP/avancée) : `records` utilisait la clé nue (`ON CONFLICT(cle)`, GET sans filtre pseudo) -> records globaux, dernier écrivain gagne ; `GET /api/xp/<pseudo>/<theme>` lisait le pseudo dans l'URL -> lecture cross-joueurs. Désormais `records.cle = <pseudo_normalise>:<cle>` au POST et au GET, et `routeXp` force le pseudo du token (le segment d'URL est conservé pour compatibilité client mais ignoré). Tests : `tests/unit/worker/api-records-xp.test.ts` (6 tests : 401 sans token, clé namespacée, pseudo du body ignoré, espaces séparés Alice/Bob, GET xp du token malgré l'URL).
- **tsconfig : `baseUrl` supprimé** (déprécié dans TypeScript 6.0, cassant dans 7.0) : les alias `paths` (`@app/*`, `@lib/*`, …) sont désormais relatifs au `tsconfig.json` (`"./src/…"`), résolus nativement depuis TS 5.0 avec `moduleResolution: "bundler"`. Aucun `ignoreDeprecations` ajouté (ce n'aurait fait que repousser l'erreur). `typecheck`, `lint`, tests et `build` toujours verts.
- **Synchro D1 : aucune perte silencieuse des écritures serveur** (le mode `d1` écrivait bien en D1 via `/api/kv/*`, mais un POST refusé — hors-ligne, 429, 5xx, ou body > 64 Ko — était ignoré silencieusement, et `preloadFromServer()` écrasait ensuite le local par l'état serveur au démarrage : la progression « restait en localStorage »). Ajout d'une **file d'attente** (`voltquiz_pending_writes`, clé localStorage locale) : toute écriture refusée y est stockée et retentée par `flushPendingWrites()` au démarrage, après chaque write et sur `online` ; `preloadFromServer()` ne touche jamais une clé en attente. `remove()` pousse désormais un `DELETE /api/kv/<cle>` (pending `null` si échec). Tests : `tests/unit/lib/storage-d1.test.ts` (7 tests) + `tests/unit/worker/api-kv.test.ts` (6 tests).
- **`/api/kv` : plafond de body 64 Ko -> 1 Mo** (`worker-api.ts`) : `voltquiz_parties` (historique 500 parties avec détail) dépassait 64 Ko, donc son POST renvoyait 400 et n'était jamais persisté côté serveur. Le plafond général 64 Ko reste pour les autres routes. `DELETE` ajouté à `Access-Control-Allow-Methods`.
- **Service worker périmé** (« l'appli ne marche qu'après avoir vidé le cache ») : un vieux SW servait indéfiniment son ancien precache (bundle cassant). `registerSW` resserre le check de mise à jour à **5 min** (`onRegisteredSW` + `r.update()`, au lieu d'environ 1 h avec autoUpdate) dans `src/main.tsx`.
- **Inscription/connexion en HTTP 500 en prod** (`error code: 1101`) : `crypto.subtle.deriveBits` PBKDF2 refuse plus de **100 000 itérations** dans le runtime Workers (`NotSupportedError: iteration counts above 100000 are not supported`) ; `PBKDF2_ITERATIONS` passe de 210 000 à **100 000**, le plafond dur de la plateforme (`worker-api.ts`). Aucun compte n'avait pu être créé jusque-là (le hash plantait à chaque tentative), donc aucun hash existant à re-calculer. Docs mises à jour (`docs/securite.md`, `docs/comptes.md`, `docs/stockage-d1.md`).

### Corrigé
- **Appli KO en prod (erreur React #185 « Maximum update depth exceeded »)** : `read()` (`src/lib/storage.ts`) renvoyait un `JSON.parse` neuf à chaque appel, donc un snapshot à référence instable pour `useSyncExternalStore` (hook `useStorage`) -> boucle de rendu infinie dès qu'une clé stockée contient un objet (records, XP, parties…), crash au chargement de l'accueil. `read()` renvoie désormais la MÊME référence tant que la chaîne brute ne change pas (cache invalidé par `write`/`remove`/`preloadFromServer`), et `useStorage` gèle la valeur par défaut dans une ref (un littéral inline `{}`/`[]` ne casse plus le snapshot). Test de régression : `tests/unit/shared/useStorage.test.tsx` (7 tests, dont le scénario exact du crash).
- **Rapports CSP « eval bloqué » en prod** : zod 4 compilait ses schémas en JIT via `new Function()` (visible dans `index-*.js`), interdit par `script-src 'self'`. `z.config({ jitless: true })` posé à l'import dans `src/lib/schema.ts` : plus aucun eval, compatible CSP même appliquée (test dans `tests/unit/lib/schema.test.ts`).

### Modifié
- Review doc renforcée : règle 12 d'`AGENTS.md` pointe désormais vers une sous-checklist doc détaillée dans `docs/methodologie.md` (chemins existants, chiffres via `count:questions`, commandes testées, extensions TS, cohérence flags/`V2_ENABLED`, CHANGELOG + INDEX à jour, grep des refs périmées). Dérive corrigée au passage : `docs/methodologie.md` disait encore `V2_ENABLED=false` en prod.


### Modifié
- Passe de cohérence TypeScript sur toutes les docs agents (`AGENTS.md`, `README.md`, `docs/**`) : extensions de fichiers corrigées (`.js`/`.jsx` -> `.ts`/`.tsx`, `Icone` -> `Icon`), `?stockage=d1` -> `?stockage=local` (le mode `d1` est désormais le défaut), `worker.js`/`worker-api.js` -> `.ts`. Les anciens MD racine dupliqués (`COMMENT-AJOUTER-MES-QUESTIONS.md`, `DEPLOIEMENT-CLOUDFLARE.md`) avaient déjà été supprimés : le contenu canonique est dans `docs/questions.md` et `docs/deploiement.md`.


### Supprimé
- GitHub Action `.github/workflows/ci.yml` (et `.github/`) : redondante — Cloudflare Workers Builds déploie automatiquement chaque push sur `main`. Plus aucun secret Cloudflare (`CLOUDFLARE_API_TOKEN`…) dans GitHub. Les vérifications (lint, typecheck, lint:arch, tests, build, `wrangler deploy --dry-run`) restent obligatoires en local avant chaque push (règle 11). Docs mises à jour : `docs/deploiement.md`, `docs/methodologie.md`, `docs/tests.md`, `docs/stack.md`, `docs/INDEX.md`, `AGENTS.md`.


### Modifié
- **D1 activée** : `V2_ENABLED="true"` en prod et preview (`wrangler.toml`), mode stockage `d1` par défaut dans `src/lib/storage.ts` (échappatoire `?stockage=local`), scripts `npm run db:migrate:local` / `db:migrate`. Dev local = workerd + D1 locale sqlite (`.wrangler/state`), migrations locales appliquées. Smoke test local OK (POST/GET `/api/kv/*` sur D1, 400 sans `value`). Bug corrigé au passage : `routeKv` lisait `body.value` mais testait `'valeur' in body` -> 400/500 incohérents.


### Modifié
- **Migration TypeScript terminée** : `tests/` en `.ts`/`.tsx` (20 fichiers), `vite.config.ts` + `vitest.config.ts`. Le projet est 100 % TS hors `src/data/questions-*.js` + `theme-manifest.js` (généré), `eslint.config.js` et `scripts/*.mjs`. `tsc --noEmit` strict = 0 erreur, lint 0/0, 130 tests OK, build + dry-run OK.


### Modifié
- **Phases 2-3 de la migration TS mergées : `src/` est 100 % TypeScript** (lib, data loader + questions.d.ts, shared, app, toutes les features, main.tsx ; seul `src/data/theme-manifest.js` généré reste en JS). Worker aussi en TS (`worker.ts`, `worker-api.ts`, `DuelRoom.ts`, `main = "worker.ts"` dans wrangler.toml, types locaux `durable-objects/workers-env.d.ts`). `@types/react`/`@types/react-dom` ajoutés. `tsc --noEmit` strict = 0 erreur, lint 0/0, 130 tests OK, build + dry-run OK.


### Modifié
- **Phase 1 de la migration TS terminée : `src/lib/` est 100 % TypeScript** (29 modules `.ts`, 0 `.js`), typage strict sans `any`, types métier cœur dans `src/lib/types.ts`, types persistés centralisés dans `repositories.ts`. 4 branches subagents (storage / draw / flow / accounts) mergées + branche d'intégration (types dupliqués unifiés). `tsc --noEmit` vert, lint 0/0, 130 tests OK.


### Ajouté
- **TypeScript** : `tsconfig.json` (strict sur les `.ts`/`.tsx`, `allowJs`+`checkJs:false` pendant la migration incrémentale), `src/vite-env.d.ts`, `npm run typecheck` (`tsc --noEmit`) + étape CI, bloc `typescript-eslint` dans `eslint.config.js` (règles R1-R5 étendues aux `.ts`/`.tsx`), `typescript@^5` + `typescript-eslint@^8` en devDeps (Vite compile le TS nativement, zéro impact runtime). Migration par couches : `lib/` -> `data/questions.d.ts` -> `shared/`/`app/` -> `features/`. Les 263 fichiers `questions-*.js` restent en JS. Décision documentée dans `docs/methodologie.md`.


### Nettoyé
- Stubs racine supprimés (`COMMENT-AJOUTER-MES-QUESTIONS.md`, `DEPLOIEMENT-CLOUDFLARE.md`, `PALETTES.md`) : le contenu vivait déjà dans `docs/questions.md`, `docs/deploiement.md` et `docs/design.md` (palette « vivante » archivée réintégrée dans `docs/design.md`). Références mises à jour (README, AGENTS.md, docs/INDEX.md).
- CI : étape « Vérifier les secrets Cloudflare » avant chaque deploy (message d'erreur explicite si `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` manquent) + procédure pas à pas des secrets dans `docs/deploiement.md`.


### Nettoyé
- Suite de tests « legacy » supprimée (`scripts/legacy-tests.mjs`, `npm run test:legacy`) : une seule façon de tester, Vitest (`npm test`). Les vérifications non couvertes ont été portées : `tests/data/corpus-draw.test.js` (diversité du tirage sur le vrai corpus : sujets, plafond par thème, quizz du jour), `tests/unit/lib/titles.test.js` (50 titres, nextTitle), `tests/unit/lib/suggestions.test.js` (ajout/ordre/refus du vide/suppression), + assertions 30 badges et semaine en cours dans `badges.test.js` / `daily.test.js`.


### Nettoyé
- Barrel `src/lib/index.js` supprimé : tous les imports pointent directement vers le module concerné (ex. `@lib/scoring.js`).
- Code mort supprimé : repos inutilisés (`SessionRepo`, `AccountsRepo`, `TutorialRepo`) et exports internes non utilisés retirés de `export`.
- Identifiants français renommés en anglais dans tout `src/`, `tests/`, `scripts/`, `worker*.js` (ex. `jouerSon` -> `playSound`, `sabonner` -> `subscribe`, `estInvite` -> `isGuest`, props `onFermer` -> `onClose`...). Exceptions documentées (inchangées) : clés du schéma de données/persistées (`q`, `reponses`, `bonne`, `niveau`, `statut`, `bonnes`...) et noms de classes CSS.
- Fichiers renommés : `src/lib/texte.js` -> `text.js`, `scripts/test-unitaire.mjs` -> `legacy-tests.mjs`, tests `tirage/similarite/comptes/quotidien.test.js` -> `draw/similarity/accounts/daily.test.js`. Scripts npm : `test:partie*` -> `test:game*`, `test:tirage` -> `test:draw`, `test:similarite` -> `test:similarity`, `test:comptes` -> `test:accounts`.
- Racine : `COMPARAISON-QUIZUP.md` déplacé dans `docs/veille-quizup.md` ; changesets retiré (CHANGELOG manuel) ; branches git mergées supprimées (y compris `origin/safety/pre-codemod`, ancêtre de main).
- Commentaires de chemins périmés corrigés (ex. `features/partie/tirage.js` -> `features/game/draw.js`).

## 0.1.0 — 2026-11-20

Première version publiée (WPA installable + hors-ligne, déployée sur Cloudflare Workers).

### Ajouté
- 4 modes de jeu : Solo (3 niveaux de difficulté), Duel 1v1 local, Survie (1 vie, tous niveaux), Quizz du jour (tirage seedé + série de jours).
- 12 thèmes de 1000+ questions chacun (plus de 13 500 questions intégrées en pur JavaScript local).
- Score arcade : 10 s par question, jusqu'à 20 points par bonne réponse, bonus de série, dernière manche d'un duel en x2.
- Comptes 100 % locaux (pseudo + e-mail + mot de passe hashé SHA-256 salé), mode invité, modération des pseudos.
- Progression : XP et niveaux par thème, 30 badges, 50 titres, classement local, statistiques détaillées.
- Questions personnelles proposées depuis l'appli (détection de similarité, validation manuelle) ou via `public/questions-utilisateur.json`.
- Sons générés en Web Audio, vibrations, partage du résultat du quizz du jour (image générée en canvas).
- Filet de sécurité : `ErrorBoundary` global, ESLint (flat config) + Prettier + madge (pas d'import circulaire) en CI, tag `v0.1.0`, nettoyage du dépôt (fichiers de travail dé-suivis, doublon `public/public` supprimé).
