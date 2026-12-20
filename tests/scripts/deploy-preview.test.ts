import { describe, expect, it } from 'vitest';
import { assertPreviewDeployConfig } from '../../scripts/lib/preview-deploy.mjs';

function validConfig() {
  return {
    name: 'voltquiz-preview',
    vars: { ENVIRONMENT: 'preview' },
    d1_databases: [
      {
        binding: 'DB',
        database_name: 'voltquiz-preview',
        database_id: 'd4dec6d8-0109-45fa-a810-c36828667f1b',
      },
    ],
    kv_namespaces: [{ binding: 'ROOMS', id: '296f497e59264fdf90268e839d976f91' }],
    durable_objects: {
      bindings: [
        { name: 'DUEL_ROOMS', class_name: 'DuelRoom' },
        { name: 'MATCHMAKING', class_name: 'Matchmaking' },
      ],
    },
    migrations: [
      { tag: 'v1', new_sqlite_classes: ['DuelRoom'] },
      { tag: 'v2', new_sqlite_classes: ['Matchmaking'] },
    ],
  };
}

describe('garde-fous du déploiement preview', () => {
  it('accepte la configuration isolée générée par le build preview', () => {
    expect(() => assertPreviewDeployConfig(validConfig())).not.toThrow();
  });

  it('refuse le repli sur le Worker, la D1 et le KV de production', () => {
    const production = {
      ...validConfig(),
      name: 'voltquiz',
      vars: { ENVIRONMENT: 'production' },
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'voltquiz',
          database_id: '3b0a1123-13c6-4d55-8872-d817138fdbd7',
        },
      ],
      kv_namespaces: [{ binding: 'ROOMS', id: '2e95c8f1ba2449b5b83f9614d1aa12a9' }],
    };
    expect(() => assertPreviewDeployConfig(production)).toThrow(/Configuration preview refusée/);
    expect(() => assertPreviewDeployConfig(production)).toThrow(/DB ne pointe pas/);
    expect(() => assertPreviewDeployConfig(production)).toThrow(/ROOMS ne pointe pas/);
  });

  it('refuse une preview sans Durable Objects ni migrations', () => {
    const incomplete = { ...validConfig(), durable_objects: { bindings: [] }, migrations: [] };
    expect(() => assertPreviewDeployConfig(incomplete)).toThrow(/DUEL_ROOMS/);
    expect(() => assertPreviewDeployConfig(incomplete)).toThrow(/Matchmaking/);
  });
});
