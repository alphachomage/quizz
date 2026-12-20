#!/usr/bin/env node
// Reset global des données utilisateur VQuizz. Ce script ne fait partie d'aucune
// migration : il ne doit être lancé qu'après review, export et confirmation explicite.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildResetSql, isResetComplete } from './lib/reset-sql.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Ignore la configuration redirigée de dist/ : le reset vise toujours la production.
const wranglerBin = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const remote = args.includes('--remote');
const confirmed = args.includes('--confirm-reset-prod');
const noLiveState = args.includes('--confirm-no-live-state');
const backupFlag = args.indexOf('--backup');
const backupArg = backupFlag >= 0 ? args[backupFlag + 1] : undefined;

function oneLine(sql) {
  return sql.replace(/\s+/g, ' ').trim();
}

function usage() {
  console.log(
    'Usage : node scripts/reset-user-data.mjs --dry-run\n' +
      '        node scripts/reset-user-data.mjs --remote --confirm-reset-prod --confirm-no-live-state --backup <fichier.sql>'
  );
}

function runWrangler(wranglerArgs) {
  const result = spawnSync(process.execPath, [wranglerBin, ...wranglerArgs, '--config', 'wrangler.toml'], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

function runWranglerCapture(wranglerArgs) {
  const result = spawnSync(process.execPath, [wranglerBin, ...wranglerArgs, '--config', 'wrangler.toml'], {
    cwd: root,
    env: process.env,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stdout.write(result.stdout || '');
    process.stderr.write(result.stderr || '');
    process.exit(result.status || 1);
  }
  return result.stdout;
}

if (!dryRun && (!remote || !confirmed || !noLiveState || !backupArg)) {
  usage();
  process.exit(2);
}

const generation = `reset-${randomUUID()}`;
// Une seule ligne pour --command évite les différences de gestion des sauts de
// ligne entre shells et Wrangler ; display reste lisible dans le dry-run.
const { sql, display: sqlDisplay } = buildResetSql(generation);

if (dryRun) {
  console.log('-- Simulation uniquement : aucune commande Cloudflare ne sera exécutée.');
  console.log(sqlDisplay);
  console.log(`Génération qui serait écrite : ${generation}`);
  process.exit(0);
}

// Le reset D1 ne doit pas laisser des rooms actives dans KV ou dans les Durable
// Objects. KV est vérifiable ici ; l'absence d'état live DO est confirmée par le flag.
const rooms = JSON.parse(
  runWranglerCapture(['kv', 'key', 'list', '--binding', 'ROOMS', '--remote'])
);
if (rooms.length > 0) {
  throw new Error('Des rooms KV existent : traite-les et sauvegarde-les avant le reset.');
}

const backupPath = path.resolve(root, backupArg);
if (backupPath.split(path.sep).includes('backups')) {
  throw new Error('Choisis un dossier de sauvegarde différent du dossier backups/ protégé.');
}
if (fs.existsSync(backupPath)) {
  throw new Error('Le fichier de sauvegarde existe déjà : choisis un nouveau chemin unique.');
}
fs.mkdirSync(path.dirname(backupPath), { recursive: true });

// L'export complet précède toujours la suppression. Un export vide ou absent stoppe
// le script avant la moindre écriture destructive.
runWrangler([
  'd1',
  'export',
  'voltquiz',
  '--remote',
  '--skip-confirmation',
  '--output',
  backupPath,
]);
if (!fs.existsSync(backupPath) || fs.statSync(backupPath).size === 0) {
  throw new Error('Sauvegarde absente ou vide : reset annulé.');
}

console.log(`Sauvegarde créée : ${backupPath}`);
console.log(`Génération de reset : ${generation}`);
runWrangler(['d1', 'execute', 'voltquiz', '--remote', '--yes', '--command', oneLine(sql)]);

// Contrôle automatique : une exécution partielle doit faire échouer le script.
const verificationQuery = `SELECT
  (SELECT COUNT(*) FROM comptes) AS comptes,
  (SELECT COUNT(*) FROM sessions) AS sessions,
  (SELECT COUNT(*) FROM verifications_email) AS verifications,
  (SELECT COUNT(*) FROM sync_client) AS sync_client,
  (SELECT COUNT(*) FROM parties) AS parties,
  (SELECT COUNT(*) FROM records) AS records,
  (SELECT COUNT(*) FROM xp) AS xp,
  (SELECT COUNT(*) FROM soumissions) AS soumissions,
  (SELECT COUNT(*) FROM duels) AS duels,
  (SELECT COUNT(*) FROM amis) AS amis,
  (SELECT COUNT(*) FROM defis) AS defis,
  (SELECT valeur FROM app_state WHERE cle = 'reset_generation') AS reset_generation;`;
const verificationOutput = runWranglerCapture([
  'd1',
  'execute',
  'voltquiz',
  '--remote',
  '--json',
  '--command',
  oneLine(verificationQuery),
]);
const verification = JSON.parse(verificationOutput);
const row = verification?.[0]?.results?.[0];
if (!isResetComplete(row, generation)) {
  console.error(`Reset incomplet ou marqueur incorrect : ${JSON.stringify(row)}`);
  process.exit(1);
}
console.log(`Reset vérifié : ${JSON.stringify(row)}`);
