# Sécurité

## En-têtes (`worker.ts`, sur CHAQUE réponse via `securiser()`)

`entetesSecurite(env, hote)` : CSP — **appliquée en prod** (`Content-Security-Policy`,
`CSP_REPORT_ONLY=false` dans `wrangler.toml [vars]`) **plus** un second header
`Content-Security-Policy-Report-Only` avec `report-uri /api/csp-report` pour continuer
à remonter les violations sans bloquer ; en preview et en dev local, Report-Only seul
(`env.preview` garde `CSP_REPORT_ONLY=true`, le HMR Vite a besoin de
`'unsafe-inline'/'unsafe-eval'` en localhost). `X-Content-Type-Options: nosniff`,
`Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`,
`Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy` (caméra/micro/geo off),
`Strict-Transport-Security` en prod HTTPS. En dev localhost, `script-src` autorise
`'unsafe-inline' 'unsafe-eval'` pour le HMR Vite.

CSP prod : `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'`
(styles inline React) `; img-src 'self' data: blob:; font-src 'self' data:;
connect-src 'self'; worker-src 'self' blob:; manifest-src 'self'; media-src 'self' blob:;
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` +
`upgrade-insecure-requests`. En dev : `connect-src 'self' ws: wss:` (HMR).

`securiser()` **préserve la réponse 101 WebSocket** (recréée sans body mais avec la
propriété `webSocket` copiée, sinon le socket est perdu côté workerd).

## Cache (`worker.ts`)

`no-cache` sur `/`, `/index.html`, `/sw.ts` (+ `Service-Worker-Allowed: /`),
manifest, JSON ; `public, max-age=31536000, immutable` sur `/assets/*` (hashés) ;
`no-store` sur `/api/*` ; `public, max-age=3600` pour le reste.

## API (`worker.ts` -> `worker-api.ts` = routeur fin -> `api/*.ts`, un fichier par groupe de routes)

- **Rate limiting** en mémoire -> **429** (`rateLimite` dans `worker.ts`) : **30 req/min/IP**
  sur `/api/*`, **10 req/min/IP sur `/api/auth/*`** (anti brute-force de mots de passe).
- **Vérification e-mail** : code aléatoire à 6 chiffres envoyé par l'API HTTPS Resend
  (`api/resend.ts`), hash **PBKDF2 100 000 itérations + sel** dans `verifications_email`,
  expiration 15 min, 5 tentatives puis nouveau code requis. Les secrets
  `RESEND_API_KEY` et `RESEND_FROM_EMAIL` ne sont jamais commités ; sans eux, aucune
  inscription n'est créée. Le renvoi invalide le code précédent.
- **Body cap 64 Ko** (`MAX_BODY` dans `api/http.ts`) -> 400 au-delà (1 Mo pour
  `/api/kv/*`, voir `docs/stockage-d1.md`).
- **CORS** : `ALLOWED_ORIGINS` (wrangler.toml) + origine de la requête ; preflight
  `OPTIONS` -> 204 ; toute écriture cross-origin non autorisée -> **403**.
- **Sessions Bearer (migrations `0004_sessions.sql` et `0006_email_verification.sql`)** :
  seules `/api/auth/connexion` et `/api/auth/verifier` renvoient un `token` (une session
  par compte, TTL 30 j). L'inscription ne renvoie aucun token avant validation du code.
  Les gardes joignent `sessions` à `comptes` et exigent `email_verifie = 1`, y compris
  pour les WebSockets. Toutes les routes de données exigent `Authorization: Bearer <token>`
  -> **401** sinon, **503** si le binding DB manque. Le token est stocké côté client en
  clé localStorage **locale** (`voltquiz_token_local`, hors `STORAGE_KEYS` : jamais
  synchronisé) et n'est envoyé que dans le header.
- **Namespacing par compte** : `/api/kv/<cle>` stocke en réalité `<pseudo>:<cle>` en
  table `sync_client` — un client ne lit/écrit que son propre espace. Idem pour
  `parties` (colonne `pseudo`), `records` (clé `<pseudo>:<cle>`), `xp`
  (`pseudo_theme = <pseudo>:<themeId>` ; le segment d'URL `/api/xp/<pseudo>/…` est
  ignoré côté serveur) et `soumissions` : le **pseudo est forcé = celui du token**
  (jamais celui du body ni de l'URL), un client ne peut pas usurper un autre compte.
- **Routes ouvertes** (pas de session) : `/api/ping`, `/api/health`, `/api/csp-report`,
  `/api/auth/*`. Toutes les autres (`/api/kv/*`, `/api/parties`, `/api/records`,
  `/api/xp`, `/api/soumissions`, `/api/soumissions/valider|refuser`, `/api/questions`,
  `/api/room*`, `/api/duel/*`, `/api/admin/check`,
  `/api/stats`) exigent une session ; `GET /api/soumissions`, `POST /api/soumissions/valider|refuser`
  et `/api/admin/check` exigent en plus `admin = 1` sur le compte.
- **Corpus communautaire** : `GET /api/questions?themeId=&page=&limit=` (session) renvoie
  les soumissions `etat='validee'` paginées (limite max 100), `reponses` parsé côté serveur,
  lignes illisibles ignorées ; `POST /api/soumissions/valider|refuser` (admin) passe l'état
  à `validee`/`refusee`. Le client valide chaque ligne reçue par zod avant usage.
- **Accès admin** : `?admin=1` exige une session compte (pas invité) avec **`admin = 1`
  dans la table D1 `comptes`** (migration `0003_admin_flag.sql`), vérifié via
  `GET /api/admin/check` (le pseudo vient du **token**, pas d'un paramètre — on ne peut
  pas énumérer les pseudos des autres). Le flag se promouvoit par SQL
  (`UPDATE comptes SET admin = 1 WHERE pseudo_normalise = …`), aucun secret dans
  `wrangler.toml`. En mode `?stockage=local` (hors-ligne) l'admin est indisponible.
  Côté client : `src/app/useAdminAccess.ts`.
- **Anti-énumération** : connexion sur un pseudo inconnu -> PBKDF2 **factice** au même
  coût avant le 404 (pas d'oracle de timing). Mot de passe > 72 caractères -> 400.
- Validation des entrées sur chaque route. WebSocket `/api/duel/:room` : token en
  `?token=` (un WebSocket navigateur ne pose pas de header custom), vérifié **avant**
  l'upgrade 101, puis délégué au Durable Object `DuelRoom` (101 préservé). Le **pseudo
  du joueur est forcé = celui du token** : `api/room.ts` (`routeDuel`) le pose en header
  `x-voltquiz-pseudo` sur la requête forwardée au DO ; `DuelRoom` ne lit jamais la
  query string (`?pseudo=` est ignoré) et les messages WebSocket sont attribués au
  pseudo de la connexion, pas à un champ du message — pas d'usurpation d'identité.
- **Duel en ligne : arbitre serveur (anti-triche)** (`durable-objects/DuelRoom.ts` +
  `duel-engine.ts`, règles dans `docs/jeu.md`) : les 2 clients proposent leur tirage
  (graine serveur commune) ; le serveur **compare les 2 propositions** (même version
  de corpus + tirages identiques, sinon duel annulé — tricher sa proposition fait
  annuler, jamais gagner) et diffuse le set retenu **sans la bonne réponse**. Chaque
  réponse est **vérifiée et scorée côté serveur** (`pointsFor` partagé avec le
  client), avec un **temps mesuré par le serveur** (jamais déclaré par le client).
  Forme des questions validée (`validerQuestionsDuel` : 10 questions, réponses bornées,
  index de bonne réponse dans les bornes) et **plafond de 64 Ko par message**
  WebSocket entrant. Protocole : le client envoie `sync` à l'ouverture (aucun envoi
  serveur pendant le handshake, un message parti trop tôt peut être perdu) ; la
  création du moteur de room est sérialisée par `blockConcurrencyWhile` (2 upgrades
  simultanés ne doivent pas écraser l'enregistrement de l'autre joueur).
- **Hash timing-safe** : comparaison des hash en temps constant
  (`crypto.subtle.timingSafeEqual` dans `hashesEqual`). Mots de passe serveur et codes
  e-mail : PBKDF2 100 000 itérations SHA-256 avec sel aléatoire (plafond dur de WebCrypto
  dans Workers, `hash_version = 2` pour les mots de passe, table `comptes`). Le mode
  `?stockage=local` ne crée plus de compte et donc plus de hash local.
- **Amis & défis (V2 phase 3, `api/amis.ts` + `api/defis.ts`)** : session requise
  sur toutes les routes ; pseudos **normalisés** (jointures sur `pseudo_normalise`) ;
  la réponse à une demande d'ami est réservée au **destinataire** (403 sinon) et à
  une demande `en_attente` (409 si déjà traitée) ; le retrait supprime la paire dans
  les deux sens ; un défi exige une amitié **acceptée** (403 sinon), sa lecture et
  ses actions sont réservées aux **participants** (403 pour un tiers), et
  accepter/refuser est réservé au destinataire, annuler au créateur. La config du
  duel d'un défi passe par la même validation `lireConfigDuel` que les rooms, avec
  le type **forcé `amical`** côté serveur (jamais celui du body).
- **Historique des duels (V2 phase 4, `api/duels.ts`)** : routes en LECTURE
  seule de la table `duels` (écrite par le Durable Object) ; le détail complet
  d'un duel (questions + réponses des 2 joueurs) est réservé aux **participants**
  (403 pour un tiers) ; le face à face V/D contre un pseudo exige une amitié
  **acceptée** (403 sinon) ; les résumés de « mes duels » ne contiennent pas le
  détail JSON (allégement de la réponse).
- **Matchmaking (V2 phase 5, `api/matchmaking.ts` + DO `Matchmaking`)** : token
  vérifié AVANT l'upgrade 101 (comme le duel) ; le pseudo vient du token et
  l'**ELO est lu en base D1** (header `x-voltquiz-elo` posé par le worker — un
  client ne peut pas déclarer un faux ELO pour viser des adversaires faibles) ;
  le DO est un **singleton** (idFromName('global'), une seule file) ; rien n'est
  envoyé pendant le handshake (le client envoie `sync` à l'ouverture, seuls les
  candidats synchronisés sont appariables) ; les sections critiques sont
  sérialisées par `blockConcurrencyWhile`.

## Données externes (client)

- **zod** (`src/lib/schema.ts`) : `public/questions-utilisateur.json` (fetch) et
  soumissions/validées (localStorage) validés avant usage (`validatePersonalFile`,
  `validateSubmissions`) ; `bonne < reponses.length` garanti. La base intégrée est
  validée par `npm run test:data`.
- **XSS** : jamais de `dangerouslySetInnerHTML`/`innerHTML`/`eval` (grep en review).
  React échappe par défaut.
- **Mots de passe** : jamais en clair. Mode `d1` (défaut) : le mot de passe transite
  uniquement vers `/api/auth/*` (PBKDF2 100 000 itérations côté serveur — plafond
  WebCrypto de Workers —, `api/crypto.ts`) et le cache local `voltquiz_comptes` ne
  contient **aucun** hash. Le mode `?stockage=local` n'accepte plus que le mode invité.
- **Modération pseudos** (`src/lib/moderation.ts`) : liste bloquée (nazisme,
  homophobie, misogynie, racisme, insultes, sexuel), leetspeak décodé, sous-chaîne
  >= 4 caractères.
- **Avatars** (`src/lib/avatar.ts`) : JPEG/PNG/WebP <= 3 Mo, recadré 128 px,
  heuristique de nudité + hash perceptuel aHash comparé à `public/avatars-bloques.json`.

## Règles d'architecture (ESLint, en ERREUR)

`eslint.config.ts` applique R1-R5 en `error` (vérifié par tests négatifs) :
`no-restricted-imports` (R1 lib/ pur, R2 data/ -> lib/ only, R3 shared/ -> lib/+react,
R4 features/X jamais features/Y, seuls `app/urlFlags.ts` + `app/contexts/` autorisés
depuis features/) et `no-restricted-globals` localStorage/sessionStorage/location +
`no-restricted-properties` window.location/window.history/document.location (R5 :
exemption UNIQUEMENT pour `src/lib/storage.ts`, `src/lib/nav.ts`, `src/app/urlFlags.ts`).
ESLint 0 erreur 0 warning exigé (`npm run lint`). Madge vérifie l'absence d'imports
circulaires (`npm run lint:arch`).

## Limites connues

Pas de refresh token (le token Bearer vit 30 j, révoqué à la déconnexion côté client et
à la reconnexion côté serveur). L'envoi des codes dépend de la disponibilité de Resend et
de ses secrets ; le reset des caches distants s'applique au prochain chargement en ligne.
localStorage
~5-10 Mo (cache local). La synchro serveur est best-effort : en cas de conflit
multi-appareils, le dernier écrivain gagne côté serveur et `preloadFromServer()` écrase
le local au démarrage suivant (sauf clé en file d'attente `voltquiz_pending_writes`).
Le duel en ligne (V2) est **complet** : serveur arbitre, UI, amis/défis,
historique/classement ELO et matchmaking. Limites propres aux amis : la recherche
par pseudo révèle l'existence d'un compte (et son ELO) à tout joueur connecté —
acceptable pour un jeu entre connaissances, à revoir si l'appli s'ouvre au grand
public. Le rate limiting reste en mémoire par isolate (contournable
par changement d'IP, acceptable pour un POC).
