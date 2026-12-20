#!/usr/bin/env node
// Build puis déploiement de la preview isolée. Le flag --dry-run valide sans publier.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPreviewDeployConfig } from './lib/preview-deploy.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);

if (args.some((arg) => arg !== '--dry-run')) {
  console.error('Usage : node scripts/deploy-preview.mjs [--dry-run]');
  process.exit(2);
}

function run(scriptPath, commandArgs, env = process.env) {
  const script = path.join(root, 'node_modules', scriptPath);
  const result = spawnSync(process.execPath, [script, ...commandArgs], { cwd: root, env, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

// Le plugin Vite aplatit l'environnement dans dist/voltquiz/wrangler.json : il faut
// le sélectionner pendant le build, pas avec `wrangler deploy --env preview` ensuite.
run(path.join('vite', 'bin', 'vite.js'), ['build'], {
  ...process.env,
  CLOUDFLARE_ENV: 'preview',
});

const config = JSON.parse(readFileSync(path.join(root, 'dist', 'voltquiz', 'wrangler.json'), 'utf8'));
assertPreviewDeployConfig(config);
run(path.join('wrangler', 'bin', 'wrangler.js'), [
  'deploy',
  ...(args.includes('--dry-run') ? ['--dry-run'] : []),
]);
