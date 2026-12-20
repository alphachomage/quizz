const EXPECTED = {
  workerName: 'voltquiz-preview',
  databaseName: 'voltquiz-preview',
  databaseId: 'd4dec6d8-0109-45fa-a810-c36828667f1b',
  kvId: '296f497e59264fdf90268e839d976f91',
};

function findBinding(bindings, name) {
  return Array.isArray(bindings) ? bindings.find((binding) => binding?.binding === name) : undefined;
}

// Garde-fous volontairement dupliqués depuis wrangler.toml : si une ressource preview
// est recréée, son nouvel ID doit être reporté aux deux endroits avant de déployer.
export function assertPreviewDeployConfig(config) {
  const errors = [];
  if (config?.name !== EXPECTED.workerName) {
    errors.push(`Worker attendu : ${EXPECTED.workerName}, reçu : ${String(config?.name)}`);
  }
  if (config?.vars?.ENVIRONMENT !== 'preview') {
    errors.push(`ENVIRONMENT attendu : preview, reçu : ${String(config?.vars?.ENVIRONMENT)}`);
  }

  const database = findBinding(config?.d1_databases, 'DB');
  if (database?.database_name !== EXPECTED.databaseName || database?.database_id !== EXPECTED.databaseId) {
    errors.push('Le binding DB ne pointe pas vers la D1 preview isolée.');
  }
  const rooms = findBinding(config?.kv_namespaces, 'ROOMS');
  if (rooms?.id !== EXPECTED.kvId) {
    errors.push('Le binding ROOMS ne pointe pas vers le namespace KV preview isolé.');
  }

  const durableBindings = config?.durable_objects?.bindings;
  for (const [name, className] of [
    ['DUEL_ROOMS', 'DuelRoom'],
    ['MATCHMAKING', 'Matchmaking'],
  ]) {
    const binding = Array.isArray(durableBindings)
      ? durableBindings.find((candidate) => candidate?.name === name)
      : undefined;
    if (binding?.class_name !== className) errors.push(`Binding Durable Object manquant : ${name}.`);
  }

  const migrations = Array.isArray(config?.migrations) ? config.migrations : [];
  for (const className of ['DuelRoom', 'Matchmaking']) {
    if (!migrations.some((migration) => migration?.new_sqlite_classes?.includes(className))) {
      errors.push(`Migration Durable Object manquante : ${className}.`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Configuration preview refusée :\n- ${errors.join('\n- ')}`);
  }
}
