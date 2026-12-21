# Déploiement (Cloudflare Workers)

| Environnement | Commande | URL / vars | Base D1 |
|---|---|---|---|
| dev local | `npm run dev` | http://localhost:5173 (Vite génère manifeste + corpus.json au démarrage), D1 locale sqlite | locale (workerd) |
| preview local | `npm run preview` | http://localhost:4173 (build prod servie, sans worker) | aucune (retombe sur le cache local) |
| preview Cloudflare manuelle | `npm run deploy:preview` | https://voltquiz-preview.joris-leo81.workers.dev (`ENVIRONMENT=preview`) | `voltquiz-preview`, isolée de la prod |
| preview de branche | `npx wrangler preview` | URL générée par Cloudflare (`ENVIRONMENT=preview`) | `voltquiz-preview` partagée ; Durable Objects isolés |
| prod | `npm run deploy` (ou auto par Cloudflare) | https://vquizz.com (`ENVIRONMENT=production`) | `voltquiz`, distante (prod) |

L'URL publique canonique est **https://vquizz.com**. L'adresse
`https://voltquiz.joris-leo81.workers.dev` reste un alias technique du même Worker : ne pas la
supprimer sans migrer les liens, les caches et les origines autorisées.

Ne jamais déployer la prod depuis une branche non reviewée.

## Publier

```bash
npm run dev             # DEV local -> http://localhost:5173
npm run build           # build prod (dist/)
npm run preview         # sert la prod en local -> http://localhost:4173
npm run db:migrate:preview  # applique les migrations sur la D1 preview distante
npm run deploy:preview  # build preview + contrôle des IDs + déploiement preview
npm run deploy:preview -- --dry-run  # même contrôle, sans publication
npm run deploy          # build prod + déploiement prod
npm run db:migrate      # applique les migrations sur la D1 de prod
npx wrangler login      # première fois
npm run build && npx wrangler deploy --dry-run  # valide le build prod sans déployer
npm run tail            # wrangler tail --format pretty (logs temps réel)
```

## Preview Cloudflare isolée

Le top-level de `wrangler.toml` décrit la production. `[env.preview]` déclare un Worker
`voltquiz-preview` avec ses propres variables, D1, KV et bindings Durable Objects : ces
bindings ne sont pas hérités automatiquement par un environnement Wrangler.

Le plugin Vite aplatit l'environnement choisi **pendant le build** dans
`dist/voltquiz/wrangler.json`. `scripts/deploy-preview.mjs` pose donc
`CLOUDFLARE_ENV=preview` pour le build, puis vérifie le Worker, les IDs D1/KV, les Durable
Objects et leurs migrations avec `scripts/lib/preview-deploy.mjs` avant d'appeler Wrangler.
Ne pas remplacer cette commande par `vite build && wrangler deploy --env preview` : sur la
configuration redirigée, `--env` peut être ignoré et réutiliser les bindings de production.

Pour recréer les ressources preview :

```bash
npx wrangler d1 create voltquiz-preview --location weur
npx wrangler kv namespace create ROOMS_PREVIEW
# Reporter les nouveaux IDs dans wrangler.toml ET scripts/lib/preview-deploy.mjs.
npm run db:migrate:preview
npm run deploy:preview -- --dry-run
npm run deploy:preview
```

Après ce premier déploiement, configurer les secrets Resend de la preview (saisie interactive,
ne jamais coller la clé dans le chat ou dans Git) :

```bash
npx wrangler secret put RESEND_API_KEY --env preview --config wrangler.toml
npx wrangler secret put RESEND_FROM_EMAIL --env preview --config wrangler.toml
```

Le `--config wrangler.toml` explicite est également utilisé par les migrations et le script de
reset pour ignorer la configuration redirigée de `dist/` après un build preview.

- `worker.ts` sert les assets (`env.ASSETS`, `run_worker_first = true`), pose les
  headers de sécurité + le cache sur CHAQUE réponse, route `/api/*` (`worker-api.ts`).
- Repli SPA : URL sans extension -> `index.html` (sauf `/api/*`, `navigateFallbackDenylist`
  dans `vite.config.ts`).
- PWA : `vite-plugin-pwa`, `registerType: 'autoUpdate'`, precache
  `globPatterns: ['**/*.{js,css,html,png,json}']` (plafond 8 Mo,
  `maximumFileSizeToCacheInBytes`), `devOptions.enabled: false` (pas de SW en dev).

## Déploiement automatique (Cloudflare Workers Builds)

**Plus de GitHub Action** (`.github/` supprimé) : Cloudflare est connecté au dépôt GitHub
(Workers & Pages > *Builds*) et **déploie automatiquement chaque push sur `main`** en
production. Aucun secret Cloudflare n'est stocké dans GitHub.

### Previews de branches

Les pushes hors `main` utilisent **`npx wrangler preview`** dans le champ **Preview command**
de Workers Builds. Le bloc `[previews]` de `wrangler.toml` est obligatoire : il déclare les
variables de preview, la D1 `voltquiz-preview` et le KV `ROOMS_PREVIEW` partagés, sans jamais
reprendre les IDs de production. Les classes et migrations Durable Objects restent au niveau
principal ; Cloudflare isole automatiquement leur namespace et leur stockage pour chaque branche.

Ne pas remplacer cette commande par `npm run deploy:preview` dans Workers Builds : ce script
déploie le Worker séparé `voltquiz-preview`, alors que le système CI attend le Worker `voltquiz`.

- Avant chaque push, en local : les vérifications de la règle 11 d'`AGENTS.md` (`lint`,
  `typecheck`, `lint:arch`, `test`, `build`, dry-runs prod et preview) — c'est le
  contrat de merge, il n'y a plus de filet CI côté GitHub.
- Déploiement manuel de secours : `npm run deploy` / `npm run deploy:preview`, avec
  `npx wrangler login` (navigateur, une fois) ou la variable d'environnement
  `CLOUDFLARE_API_TOKEN` posée sur le poste local. **Ne jamais mettre ce token dans le dépôt.**
- La prod doit répondre : `curl -s https://vquizz.com/api/ping`.
- La preview doit répondre : `curl -s https://voltquiz-preview.joris-leo81.workers.dev/api/ping`.

## Variables (`wrangler.toml`)

`[vars]` (prod) : `ENVIRONMENT`, `APP_VERSION`, `CSP_REPORT_ONLY` (true = CSP en
observation 48 h avec rapports sur `/api/csp-report`, puis false pour appliquer),
`ALLOWED_ORIGINS`.
`[env.preview.vars]` et `[previews.vars]` : mêmes clés avec `ENVIRONMENT = "preview"`,
`CSP_REPORT_ONLY = "true"` et l'origine `voltquiz-preview`.
Accès admin : pas de var d'env — flag `admin = 1` sur le compte en table D1 `comptes`
(promu par `wrangler d1 execute`, voir `docs/features/admin.md`).
Bindings de production : `DB` (D1 `voltquiz`), `ROOMS` (KV `ROOMS`), `DUEL_ROOMS` et
`MATCHMAKING` (Durable Objects). `[env.preview]` déclare ses propres bindings vers
`voltquiz-preview` et `ROOMS_PREVIEW` — voir `docs/stockage-d1.md`. Plus de `V2_ENABLED` :
la base D1 est le défaut.
