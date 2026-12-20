// Construction du SQL de reset, séparée de l'exécution Cloudflare pour être testable.

/** @type {readonly string[]} */
export const RESET_TABLES = [
  'sessions',
  'verifications_email',
  'sync_client',
  'parties',
  'records',
  'xp',
  'soumissions',
  'duels',
  'amis',
  'defis',
  'comptes',
];

/**
 * @param {string} generation
 * @returns {{ sql: string, display: string }}
 */
export function buildResetSql(generation) {
  if (!/^reset-[a-zA-Z0-9-]{1,80}$/.test(generation)) {
    throw new Error('Génération de reset invalide.');
  }
  const statements = [
    ...RESET_TABLES.map((table) => `DELETE FROM ${table};`),
    `INSERT INTO app_state (cle, valeur) VALUES ('reset_generation', '${generation}') ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur;`,
  ];
  return { sql: statements.join(' '), display: statements.join('\n') };
}

const RESET_COUNT_FIELDS = [
  'comptes',
  'sessions',
  'verifications',
  'sync_client',
  'parties',
  'records',
  'xp',
  'soumissions',
  'duels',
  'amis',
  'defis',
];

/**
 * @param {Record<string, unknown> | null | undefined} row
 * @param {string} generation
 * @returns {boolean}
 */
export function isResetComplete(row, generation) {
  if (!row || row.reset_generation !== generation) return false;
  return RESET_COUNT_FIELDS.every((field) => row[field] === 0);
}
