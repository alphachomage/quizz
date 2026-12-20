# Comptes, invité, modération, reset

## Comptes (`src/lib/accounts.ts`) — compte en ligne vérifié ou invité

- **Mode `d1` (défaut)** : création/connexion via le serveur
  (`POST /api/auth/inscription|connexion`, hash **PBKDF2 100 000 itérations** côté
  worker, comparaison timing-safe — table D1 `comptes`). Le mot de passe ne transite
  que vers `/api/auth/*`. Le `localStorage` (`voltquiz_comptes`) ne garde qu'un **cache
  du profil** (pseudo, e-mail, avatar) : jamais de hash ni de mot de passe en clair.
- **Vérification e-mail obligatoire** : `POST /api/auth/inscription` crée le compte avec
  `email_verifie = 0`, envoie un code à 6 chiffres via **Resend** et ne renvoie **aucun
  token**. `POST /api/auth/verifier` valide le code puis crée la session ; `POST
  /api/auth/renvoyer` remplace le code précédent. Le code expire après **15 minutes**,
  avec **5 tentatives** maximum et le rate limit `/api/auth/*`. Seul son hash PBKDF2
  salé est stocké dans `verifications_email` (`api/verification-code.ts`). L'écran
  `src/features/account/EmailVerification.tsx` gère saisie, erreur et renvoi.
- **Configuration Resend** : les secrets `RESEND_API_KEY` et `RESEND_FROM_EMAIL` sont
  obligatoires. Sans eux, l'inscription renvoie 503 et ne réserve aucun pseudo. L'appel
  utilise l'API HTTPS de Resend dans `api/resend.ts`, sans SDK ni nouvelle dépendance.
  Configuration production : `npx wrangler secret put RESEND_API_KEY --config wrangler.toml`
  puis `npx wrangler secret put RESEND_FROM_EMAIL --config wrangler.toml`. Pour la preview,
  ajouter `--env preview` aux deux commandes, après un premier déploiement du Worker preview.
  Le `--config wrangler.toml` explicite ignore la configuration redirigée générée dans `dist/`.
  En dev local, ces deux clés peuvent être placées dans `.dev.vars`, ignoré par Git.
- **Session** : clé `voltquiz_session` (`currentSession()`). Les gardes de
  `api/session.ts` joignent `sessions` à `comptes` et exigent `email_verifie = 1`, y
  compris pour les WebSockets. Sans session, l'app affiche `src/features/account/Account.tsx`.
- **Mode `local` (`?stockage=local`, hors-ligne)** : la création et la connexion de
  compte sont **désactivées**, car un e-mail ne peut pas y être vérifié. Le mode invité
  reste disponible ; une ancienne session locale de compte est ignorée et les anciens
  pseudos locaux ne sont plus proposés.
- Modération des pseudos à la création (`src/lib/moderation.ts`, `isValidPseudo`) :
  liste bloquée (nazisme, homophobie, **transphobie**, **anti-LGBTQ+**, misogynie,
  racisme, insultes, contenu sexuel), normalisation + leetspeak décodé (`n4z1` -> `nazi`),
  sous-chaîne pour les termes >= 4 caractères (évite les faux positifs type « Cassandra »),
  égalité exacte forcée pour certains termes (`exact: true`, ex. `trav` ne bloque pas
  « travail »). **Vérifiée des DEUX côtés** : client (`accounts.ts`) ET serveur
  (`worker-api.ts` route `/api/auth/inscription`, 400 si terme bloqué) pour bloquer
  aussi les appels directs à l'API. Tests : `tests/unit/lib/accounts.test.ts` +
  `tests/unit/worker/api-auth-moderation.test.ts`.

## Mode invité

Bouton « Jouer en invité » : pseudo auto `user-xxxxxxx` (`startGuest`), session
`{ guest: true }`. Un invité n'a **rien de persistant** : pas d'XP, badges, titres,
classement, stats ni historique (`persistResult` saute tout si `isGuest`), et sa
partie du jour ne bloque pas la tentative du compte. Records locaux conservés.
Pastille « Invité », barre d'XP/titre masquée, célébration de déblocage désactivée.

## Tuto de bienvenue (`src/features/tutorial/Tutorial.tsx`)

4 points (10 s/question, points, streak, 4 modes), ouvert UNE fois par compte
(clé `voltquiz_tuto_vu`, `hasSeenTutorial`/`markTutorialSeen`, pseudo `invite` pour
les invités), rouvrable via `?tuto=1` ou le bouton « ? » de la barre utilisateur.

## Reset global des données utilisateur

`scripts/reset-user-data.mjs` est un script explicite, **jamais une migration**. Il
vide `comptes`, `sessions`, `verifications_email`, `sync_client`, `parties`, `records`,
`xp`, `soumissions`, `duels`, `amis` et `defis`, puis écrit une `reset_generation`
unique dans `app_state`. Le corpus, les migrations et les tables techniques sont conservés.

Procédure obligatoire :

1. appliquer `migrations/0006_email_verification.sql` et configurer Resend ;
2. faire passer les tests et valider la preview ;
3. déployer le nouveau client après review et autorisation de production ;
4. terminer tout duel, room ou matchmaking actif, puis lancer le script avec
   `--remote --confirm-reset-prod --confirm-no-live-state --backup <fichier.sql>` ;
5. laisser le script vérifier automatiquement les 11 compteurs et la génération ; en cas
   d'échec, ne pas réutiliser la base et restaurer l'export après investigation.

Le script refuse de tourner sans ces flags, sans export non vide, ou si des rooms KV
sont présentes. `--dry-run` affiche le SQL sans appeler Cloudflare. L'export doit avoir un
chemin unique, par exemple `reset-backups/avant-reset-AAAAMMDD-HHMMSS.sql`, dossier ignoré
par Git car il contient des données personnelles. Le script refuse d'écraser un export
existant et le dossier `backups/` protégé n'est pas utilisé. Le script appelle le binaire
Wrangler local avec `--config wrangler.toml` : un build preview dans `dist/` ne peut pas
changer la cible du reset.

Au prochain chargement avec l'API accessible, `applyResetGeneration()` dans
`src/lib/storage.ts` purge les clés `voltquiz_*` **avant** `preloadFromServer()`, y
compris le token et `voltquiz_pending_writes`, puis mémorise la génération. Un appareil
hors ligne conserve son cache jusqu'à son prochain chargement en ligne : il est
impossible de purger instantanément tous les navigateurs à distance. Les Durable
Objects ne sont pas vidés par le script ; le flag `--confirm-no-live-state` atteste
qu'aucun duel, room ou matchmaking actif ne doit être conservé.

## Reset (version d'essai, aucun bouton)

- `?reset=1` : `resetScores()` (records, parties, XP, séries) puis nettoyage d'URL.
- `?resetcompte=1` : `resetProgress()` (`src/lib/reset.ts`) — reset total
  (streak jour, badge favori, titre actif) ; les questions perso sont CONSERVÉES, un
  offset `voltquiz_reset_soumissions` est posé pour que les badges « proposer/valider »
  repartent de 0.

## Avatar

Upload uniquement dans les Paramètres (`src/shared/modals/Settings.tsx`), recadré
128 px en dataURL sur le compte (`AVATAR_SIZE` dans `src/lib/avatar.ts`).
Modération auto : formats JPEG/PNG/WebP <= 3 Mo, heuristique de nudité (ratio pixels
"peau" > 50 % -> refus, `SKIN_THRESHOLD`), hash perceptuel aHash 8x8 comparé à
`public/avatars-bloques.json` (distance de Hamming <= 6, `MAX_HASH_DISTANCE`).
