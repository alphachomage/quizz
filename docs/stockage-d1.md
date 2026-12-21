# Stockage : localStorage (cache local) + Cloudflare D1 (base serveur, défaut)

**Principe : le localStorage reste le cache local, D1 est la base serveur.** Toute la
persistance passe par une couche d'abstraction (`src/lib/storage.ts` + `src/lib/repositories.ts`) :
aucun composant ne touche au stockage directement.

## Les tables D1 et leur rôle

| Table | Rôle | Structure | Branchée côté client |
|---|---|---|---|
| `sync_client` | **Miroir serveur des clés localStorage**, namespacé par compte : la clé réelle est `<pseudo>:<cle>` (un client ne touche que son espace) | `cle TEXT PRIMARY KEY, valeur TEXT` (JSON) — blob store **volontaire** : ces données n'ont pas de schéma relationnel | Oui : auto via `storage.ts` (`/api/kv/*` + Bearer) |
| `sessions` | Tokens de session Bearer (TTL 30 j, 1 par compte) | `token TEXT PK, pseudo, cree_le, expire_le` | Oui : émise par `/api/auth/*`, envoyée en header
| `comptes` | Comptes serveur (auth PBKDF2 100 000 itérations, `email_verifie` obligatoire, `elo` et `code_ami`) | relationnelle, `pseudo_normalise UNIQUE` + index UNIQUE `code_ami` | Oui : `accounts.ts` → `/api/auth/*` |
| `verifications_email` | Codes e-mail en attente : seul le hash PBKDF2 salé est stocké, avec expiration et tentatives | `pseudo_normalise TEXT PK`, `code_hash`, `sel`, `expire_le` | Indirecte : `/api/auth/verifier` et `/api/auth/renvoyer` |
| `app_state` | Marqueur global `reset_generation` lu par `/api/health` pour purger les caches clients | `cle TEXT PK, valeur TEXT` | Indirecte : `applyResetGeneration()` au démarrage |
| `parties` | Historique serveur des parties (multi-appareils, futur classement global) | relationnelle + **colonne `pseudo` indexée** | Oui : `game-history.ts` → `/api/parties` |
| `records` | Records serveur par mode × niveau × thème | `cle TEXT PRIMARY KEY` | Oui : `records.ts` → `/api/records` |
| `xp` | XP serveur par compte × thème | `pseudo_theme TEXT PRIMARY KEY` | Oui : `xp.ts` → `/api/xp` |
| `soumissions` | Questions proposées par les joueurs (modération admin cross-device) | relationnelle + index `etat`, `theme_id` | Oui : `submissions.ts` → `/api/soumissions` |
| `duels` | Historique des duels en ligne (V2) : scores, vainqueur, détail JSON question par question, deltas ELO | relationnelle + index `joueur_a`, `joueur_b`, `statut` | Oui : écrit par le Durable Object ; lecture via `/api/duels/*` + `/api/classement-elo` (écran Amis) |
| `amis` | Demandes d'amis et amitiés acceptées (V2 phase 3) | relationnelle + index UNIQUE `(demandeur, destinataire)`, index `(destinataire, statut)` | Oui : écran Amis → `/api/amis/*` |
| `defis` | Défis entre amis avec notification dans l'app (V2 phase 3) | relationnelle + index `(vers, statut)` | Oui : écran Amis + lobby duel → `/api/defis/*` |

La table `sync_client` s'appelait `kv` (nom opaque) : renommée par la migration
`0002_sync_client.sql`. Ce n'est **pas** une base métier : c'est le sync brut du client.
Les données métier structurées (comptes, parties, records, XP, soumissions) ont leurs
tables dédiées, requêtables et indexables — et sont poussées côté client en
**best-effort** (un échec réseau ne bloque jamais le jeu : la donnée reste dans
`sync_client` + la file d'attente, voir plus bas).

## Pourquoi les questions restent côté client

Le corpus (thèmes + questions) est du **contenu statique versionné avec l'app** : servi
via `public/corpus.json` (généré depuis `content/`) et les assets du worker, cacheable par
le navigateur et le service worker, zéro requête D1 par question. Lire des milliers de
questions en base à chaque partie serait inutile et coûteux. Côté serveur ne vivent que
les **soumissions des joueurs** (table `soumissions`) et le fichier statique
`public/questions-utilisateur.json` (validé par zod, `src/lib/schema.ts`).

## Index (migration `0002`)

- `parties(date)` : utilisé par `ORDER BY date DESC` — OK.
- `parties(pseudo)` : **nouvelle colonne texte** (pseudo du compte connecté, normalisé
  côté serveur). L'ancien index portait sur la colonne JSON `joueurs` et était
  **inutilisable** (le filtre faisait `LIKE '%…%'`, wildcard initial = parcours complet).
  `GET /api/parties?pseudo=` filtre désormais sur cette colonne indexée.
- `soumissions(etat)` et `soumissions(theme_id)` : filtrage de la modération admin.
- `sync_client.cle`, `records.cle`, `xp.pseudo_theme`, `comptes.pseudo_normalise`
  (UNIQUE) : clés primaires.

## Dev local (D1 locale)

`npm run dev` tourne dans **workerd** (via `@cloudflare/vite-plugin`) avec une **D1 locale**
(sqlite dans `.wrangler/state/`, simulée par miniflare) : `/api/*` répond en local comme
en prod.

```bash
npm run db:migrate:local   # applique migrations/ sur la D1 LOCALE (0001 + 0002 + suivantes)
npm run dev                # http://localhost:5173 — /api/kv fonctionne contre la D1 locale
npm run db:migrate:preview # applique sur la D1 distante ISOLÉE voltquiz-preview
npm run db:migrate         # applique sur la D1 distante de PROD voltquiz
# Les commandes distantes nécessitent wrangler login ou CLOUDFLARE_API_TOKEN et utilisent
# explicitement --config wrangler.toml pour ignorer la configuration redirigée de dist/.
```

Smoke test local : `curl -X POST localhost:5173/api/kv/test -d '{"value":42}' -H 'Content-Type: application/json'`
puis `curl localhost:5173/api/kv/test` -> `{"ok":true,"key":"test","value":42}`.

## Côté client

- `src/lib/storage.ts` — **unique point d'accès** : registre `STORAGE_KEYS` (
  noms français conservés : `voltquiz_prefs`, `voltquiz_comptes`, `voltquiz_parties`...),
  `read` / `write` / `remove` (JSON, compat ancien format brut), `subscribe`/`notifier`.
  Le hook réactif est `useStorage` (`src/shared/hooks/useStorage.ts`,
  `useSyncExternalStore` + event `storage` cross-onglet).
- `src/lib/repositories.ts` — **1 repo par clé STORAGE_KEYS** (PrefsRepo, SessionRepo via
  accounts, AccountsRepo, RecordsRepo, XpRepo, GamesRepo (500 max), SubmissionsRepo,
  ApprovedRepo, ReportsRepo, SuggestionsRepo, ExcludedRepo, SeriesRepo, DailyStreakRepo,
  TutorialRepo, FavoriteBadgeRepo, ActiveTitleRepo, ResetSubmissionsRepo) + `clearAll()`.
  Aucun appel direct `read(STORAGE_KEYS.*)` hors storage/repositories. Le défaut est
  cloné à la lecture.
- **Mode par défaut** : `STORAGE_MODE` dans `src/lib/storage.ts` = `'d1'` (synchro serveur
  active). Échappatoire hors-ligne : `?stockage=local` dans l'URL, avec **invité seul** :
  la création et la connexion de compte y sont désactivées (vérification e-mail impossible).
  En `'d1'` :
  - `write()` pousse aussi au serveur en arrière-plan : `POST /api/kv/<cle>`
    (table `sync_client`) ;
  - `remove()` pousse la suppression : `DELETE /api/kv/<cle>` ;
  - `preloadFromServer()` (appelé dans `src/main.tsx`) remplit le cache local depuis
    `GET /api/kv/<cle>` pour chaque clé STORAGE_KEYS au démarrage (no-op en `'local'`).
  L'appli reste 100 % utilisable hors-ligne. **File d'attente anti-perte** : si le serveur
  refuse une écriture (hors-ligne, 429, 5xx, body trop gros), elle part dans
  `voltquiz_pending_writes` (clé localStorage LOCALE, hors STORAGE_KEYS) et est retentée par
  `flushPendingWrites()` au démarrage, après chaque write, et sur l'événement `online`.
  `preloadFromServer()` n'écrase jamais une clé qui a une écriture en attente (le local est
  alors plus récent que le serveur). Après un reset global, `applyResetGeneration()` lit
  `resetGeneration` dans `/api/health` et purge les clés `voltquiz_*` **avant** ce preload,
  y compris la file pending et le token, pour empêcher toute restauration ancienne.
  `npm run preview` (vite preview sans worker) n'a pas d'API : le mode d1 y retombe
  silencieusement sur le cache local.
- **Données métier structurées** (en plus du sync brut, en mode `'d1'`, best-effort) :
  - comptes : `src/lib/accounts.ts` appelle `POST /api/auth/inscription|connexion|verifier|renvoyer`
    (PBKDF2 côté serveur et code e-mail Resend) ; le cache local `voltquiz_comptes` ne
    contient **jamais** de hash ni mot de passe en mode d1 (profil uniquement), et le
    token n'est écrit qu'après vérification ou connexion. En mode `'local'`, aucun compte
    n'est créé : seul l'invité est disponible.
  - parties : `src/lib/game-history.ts` → `POST /api/parties` (avec `pseudo`).
  - records : `src/lib/records.ts` → `POST /api/records`.
  - XP : `src/lib/xp.ts` → `POST /api/xp`.
  - soumissions : `src/lib/submissions.ts` → `POST /api/soumissions`.
- `src/lib/api.ts` — client fetch de **toutes** les routes, avec `Authorization: Bearer
  <token>` ajouté automatiquement à chaque appel (fournisseur enregistré par
  `storage.ts` pour éviter un cycle) : `kvGet/kvSet/kvDelete`,
  `authSignup/authLogin/authVerify/authResend`, `apiAddGame/apiGames`, `apiRecord/apiSaveRecord`,
  `apiXp/apiSaveXp`, `apiSubmissions/apiAddSubmission`, `apiAdminCheck`,
  `apiCreateRoom/apiJoinRoom/apiRoom`, `apiDuelSocket` (token en `?token=`),
  `apiAmis/apiRechercheAmi/apiDemandeAmi/apiReponseAmi/apiRetirerAmi`,
  `apiDefis/apiCreerDefi/apiDefi/apiAccepterDefi/apiRefuserDefi/apiAnnulerDefi`,
  `apiDuels/apiDuelDetail/apiDuelsAmis/apiClassementElo`,
  `apiHealth/apiStats`. Le token est persisté par `storage.ts` en clé locale
  `voltquiz_token_local` (hors `STORAGE_KEYS`, jamais synchronisé) ;
  `accounts.ts` l'écrit après vérification e-mail ou connexion et le supprime à la déconnexion.
- R5 (lint en error) : aucun composant n'appelle le stockage ni `localStorage` directement.

## Côté serveur

- `wrangler.toml` : bindings `DB` (D1 `voltquiz`, id `3b0a1123-13c6-4d55-8872-d817138fdbd7`),
  `ROOMS` (KV id `2e95c8f1ba2449b5b83f9614d1aa12a9`), `DUEL_ROOMS` (Durable Object,
  migration `v1`) + `MATCHMAKING` (Durable Object singleton — file de matchmaking
  classé, migration `v2`, `durable-objects/Matchmaking.ts` + logique pure
  `matchmaking-engine.ts`). `[env.preview]` déclare le Worker `voltquiz-preview` avec la D1
  `voltquiz-preview`, le KV `ROOMS_PREVIEW` et ses propres bindings Durable Objects ; les IDs
  sont dans `wrangler.toml` et contrôlés par `scripts/lib/preview-deploy.mjs`.
  **Plus de `V2_ENABLED`** : supprimé, la base est le
  défaut (chaque route renvoie 503 « binding manquant » si D1/KV/DO n'est pas configuré).
- `migrations/0001_init.sql` : tables comptes, parties, records, xp, soumissions, kv.
  `migrations/0002_sync_client.sql` : renomme `kv` -> `sync_client`, ajoute
  `parties.pseudo` + index corrigés + index soumissions.
  `migrations/0003_admin_flag.sql` : colonne `comptes.admin` (flag admin en base).
  `migrations/0004_sessions.sql` : table `sessions` (tokens Bearer).
  `migrations/0005_duel_online.sql` : duel en ligne — tables `duels`, `amis`,
  `defis` + colonnes `comptes.elo` (défaut 1000) et `comptes.code_ami` (backfill
  aléatoire `VQ-XXXXXX`, index UNIQUE ; généré à l'inscription dans `api/auth.ts`
  avec retry anti-collision).
  `migrations/0006_email_verification.sql` : colonne `comptes.email_verifie`, table
  `verifications_email` (hash PBKDF2, expiration, tentatives) et table `app_state`
  (marqueur `reset_generation`, vide tant qu'aucun reset n'a été autorisé).
  Chaque environnement suit ses migrations indépendamment : `npm run db:migrate:local`,
  `npm run db:migrate:preview` (D1 isolée) et `npm run db:migrate` (production).
- `worker-api.ts` (routeur) + `api/` (sessions : `api/session.ts`) : **toutes les routes de données exigent `Authorization: Bearer <token>`**
  (jointure `sessions` → `comptes.email_verifie = 1`, 401 sinon, 503 sans DB) ; le pseudo est forcé = celui du token sur
  parties/records/xp/soumissions, et `/api/kv/:cle` est namespacé `<pseudo>:<cle>` en
  `sync_client`. Routes : `/api/kv/:cle` (GET/POST/DELETE), `/api/auth/inscription`
  (compte en attente + code Resend, sans token), `/api/auth/verifier|renvoyer` (code à
  6 chiffres), `/api/auth/connexion` (token seulement si e-mail vérifié ; PBKDF2 factice
  si compte inconnu), `/api/parties`
  (GET `?pseudo=` sur colonne indexée, POST), `/api/records[/:cle]`,
  `/api/xp[/:pseudo/:themeId]`, `/api/soumissions` (POST session, GET admin `?etat=`),
  `/api/admin/check` (admin requis, pseudo = token), `/api/room*` (KV, session,
  config de duel validée par `lireConfigDuel`),
  `/api/duel/:room?token=` (WebSocket -> DO arbitre, token vérifié avant l'upgrade),
  `/api/amis*` (liste, `moi`, `recherche`, `demande`, `reponse`, `retirer` —
  `api/amis.ts`, pseudos normalisés, destinataire seul pour répondre),
  `/api/defis*` (création entre amis acceptés — room KV créée à l'envoi, type
  `amical` forcé ; lecture participants seuls ; `accepter|refuser|annuler`,
  expiration paresseuse 24 h — `api/defis.ts`),
  `/api/duels*` (historique en LECTURE — `api/duels.ts` : mes duels en résumés
  orientés « vu par moi » SANS le détail JSON, `/<id>` détail complet réservé aux
  participants, `/amis/<pseudo>` V/D/égalités contre un ami accepté),
  `/api/classement-elo` (`?amis=1` : moi + amis acceptés),
  `/api/matchmaking` (WebSocket de la file classée — token vérifié avant
  l'upgrade, ELO lu en base, DO singleton `MATCHMAKING`),
  `/api/ping|health` (ouverts), `/api/stats` (session), `/api/csp-report` (ouvert).
  Toutes : validation, `Cache-Control: no-store`, rate limit 30/min/IP + 10/min sur
  `/api/auth/*` (dans `worker.ts`). Plafond de body : 64 Ko en général,
  **1 Mo pour `/api/kv/*`** (l'historique `voltquiz_parties` — 500 parties avec
  détail — dépasse 64 Ko).
- `scripts/reset-user-data.mjs` : reset global explicite avec export obligatoire,
  doubles confirmations, refus si rooms KV présentes et écriture de `reset_generation`.
  Procédure et limites (appareils hors ligne, Durable Objects) : `docs/comptes.md`.
- `durable-objects/DuelRoom.ts` + `duel-engine.ts` + `duel-types.ts` : **duel en
  ligne (V2 complet — serveur arbitre, UI, amis/défis, historique/classement ELO,
  matchmaking)**. Répartition
  des rôles : **KV ROOMS** = config de la room + découverte (créée par
  `POST /api/room` avec config validée, TTL 1 h) ; **Durable Object** = état live
  autoritaire (machine à états `duel-engine.ts`, module pur testé sans workerd),
  WebSocket `/api/duel/<room>`, minuteurs par alarms (file de minuteurs persistée,
  l'unique alarm runtime étant réarmée sur l'échéance la plus proche) ;
  **D1** = historique (table `duels`, insérée au départ du duel puis mise à jour à
  la fin) + ELO des duels classés (`api/elo.ts`). Protocole WebSocket : le client
  envoie `sync` à l'ouverture (réponse = état complet — aucun envoi serveur pendant
  le handshake, un message parti trop tôt peut être perdu), puis `pret` (tirage
  proposé), `reponse`, `abandon`, `ping`. Messages serveur : `bienvenue`,
  `presence`, `initialisation`, `debut`, `question`, `progression`, `manche`,
  `reconnexion`, `fin`, `annule`, `erreur`, `pong`. Règles : `docs/jeu.md`,
  anti-triche : `docs/securite.md`. La création du moteur est sérialisée par
  `blockConcurrencyWhile` (2 upgrades simultanés).

**Testé en local** (dev workerd + D1 locale) : POST puis GET `/api/kv/<cle>` -> valeur
persistée en D1 ; POST sans `value` -> 400.

## Admin sécurisé

`?admin=1` ne suffit plus (n'importe qui avec le lien y avait accès). La vue admin exige :
1. une **session compte avec e-mail vérifié** (pas invité) ;
2. le compte a **`admin = 1` en table D1 `comptes`** (migration `0003`), vérifié côté
   serveur via `GET /api/admin/check?pseudo=...` (200 si admin, 403 sinon). Le flag se
   promouvoit par SQL — aucun secret dans `wrangler.toml` :
   `npx wrangler d1 execute voltquiz --remote --command "UPDATE comptes SET admin = 1 WHERE pseudo_normalise = 'tonpseudo'"`
3. le mode `'d1'` (en `?stockage=local`, hors-ligne, aucune vérification serveur :
   l'admin est indisponible).

Côté client : `src/app/useAdminAccess.ts` (gate async) + `App.tsx`. Voir
`docs/features/admin.md`.

## DÉCISION localStorage (POC web) vs mobile

- **Web (actuel)** : localStorage comme **cache local** (rapide, hors-ligne, zéro
  serveur au moment du jeu), D1 comme base serveur (synchro multi-appareils best-effort).
- **Mobile (Capacitor natif, V3)** : remplacer la couche `storage.ts` par
  `@capacitor/preferences` (données simples) et `@capacitor/secure-storage` (données
  sensibles) — **jamais de hash ni de mot de passe en clair** dans Preferences. Le web
  garde localStorage ; le natif garde le même contrat `read`/`write`/`remove`.
