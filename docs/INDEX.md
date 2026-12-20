# docs/ — table de routage

Lis `AGENTS.md` (racine) d'abord, puis UNIQUEMENT les 1-3 fichiers de `docs/` utiles à ta tâche.
Un thème = un fichier, en français, zéro emoji, en citant le code réel (`chemin`).
Chiffres du corpus : toujours `npm run count:questions`, jamais un nombre en dur.

| Thème | Fichier | Quand le lire | Contenu (chemins clés) |
|---|---|---|---|
| Stack & archi | `docs/stack.md` | toucher à la structure src/ | arborescence réelle, règles R1-R10, alias `@*` |
| Règles du jeu | `docs/jeu.md` | modifier scoring/modes/tirage | `lib/scoring.ts`, `lib/draw.ts`, `features/game/` ; duel en ligne : `durable-objects/duel-engine.ts` |
| Design | `docs/design.md` | toucher au CSS/UI, ajouter une interaction | palette 60-30-10 sobre (`styles/tokens.css`), 14 couleurs de thèmes, a11y, animations et feedback |
| Questions | `docs/questions.md` | ajouter/modifier des questions | format JSON (clés FR), `content/` (JSON, ids stables), IndexedDB + repli chunks lazy, similarité, admin, `npm run count:questions` |
| Ajouter questions/thèmes | `docs/ajouter-questions.md` | enrichir le corpus | guide pas à pas : dépôt dans `content/inbox/`, `npm run questions:import`, règles qualité, dette (`content/qualite-dette.json`, `npm run questions:lint`), couleurs/icônes autorisées, checklist |
| Comptes | `docs/comptes.md` | connexion, invité, modération, reset | `src/lib/accounts.ts`, code e-mail Resend, sessions vérifiées, reset global |
| Progression | `docs/progression.md` | XP/badges/titres/classement/stats | `lib/xp.ts`, 30 badges, 50 titres, historique 500 parties |
| Sons & partage | `docs/sons-partage.md` | audio, vibrations, partage | `lib/sounds.ts`, `lib/share.ts`, `results/useShare.ts` |
| Sécurité | `docs/securite.md` | worker.ts, données externes | CSP report-only, CORS, 64 Ko, 429, hash timing-safe, gate admin (`comptes.admin`), WebSocket 101, arbitre serveur du duel |
| Stockage D1 | `docs/stockage-d1.md` | persistance, base serveur par défaut | `lib/storage.ts` (STORAGE_KEYS + mode d1), `lib/repositories.ts`, `lib/api.ts`, tables (sync_client, comptes, sessions, verifications_email, app_state, parties, records, xp, soumissions, duels, amis, defis), migrations, `/api/*`, décision mobile |
| Déploiement | `docs/deploiement.md` | publier | 4 environnements (dev 5173 / preview 4173 / deploy:preview / deploy), déploiement auto Cloudflare depuis `main` (Workers Builds, sans GitHub Action) |
| Tests | `docs/tests.md` | ajouter un test | arborescence tests/, commandes par feature, couverture à seuils (ratchet) |
| Méthodologie | `docs/methodologie.md` | git, review, subagents | branches + worktrees, brief type des sous-agents, format des commits, checklist de merge, leçons de l'audit (`scripts/check-repo.mjs`) |
| Mobile | `docs/mobile.md` | roadmap appli | Capacitor, PWA -> Android/iOS, stockage natif |
| Écran accueil | `docs/features/accueil.md` | modifier l'accueil | `features/home/` : modes, thèmes, modale niveau, CTA fixe |
| Écran partie | `docs/features/game.md` | modifier le jeu | `features/game/` : useGame, useTimer, draw, sous-composants |
| Écran résultats | `docs/features/results.md` | modifier les résultats | `features/results/` : persist (depuis App.terminer), partage |
| Admin | `docs/features/admin.md` | `?admin=1` + `comptes.admin=1` | gate serveur (`/api/admin/check`), signalements, soumissions, suggestions, exclusions, compteur |
| Duel en ligne | `docs/features/duel-en-ligne.md` | modifier le duel en ligne (UI, tirage, protocole, amis/défis, historique, matchmaking) | `features/duel-online/` (écran, hook, reducer pur, file matchmaking), `features/amis/` (écran Amis, défis, historique, classement ELO), `lib/duelDraw.ts` (tirage déterministe), `lib/duelProtocol.ts` (miroir protocole + `ContexteDuel` + `MessageMatchmaking`), `api/amis.ts` + `api/defis.ts` + `api/duels.ts` + `api/matchmaking.ts`, DO `DuelRoom` + `Matchmaking`, lien d'invitation `?duel=` |

Guides à la racine : `README.md` seul (guide client pas à pas). Cette doc + `docs/veille-quizup.md`
(veille QuizUp, archivée) sont dans `docs/`.
