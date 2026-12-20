import { describe, expect, it } from 'vitest';
import { buildResetSql, isResetComplete, RESET_TABLES } from '../../scripts/lib/reset-sql.mjs';

describe('construction du SQL de reset global', () => {
  it('couvre toutes les tables utilisateur sans toucher aux tables techniques', () => {
    const { sql } = buildResetSql('reset-test-123');
    for (const table of RESET_TABLES) expect(sql).toContain(`DELETE FROM ${table};`);
    expect(RESET_TABLES.at(-1)).toBe('comptes');
    expect(sql).not.toContain('DELETE FROM app_state');
    expect(sql).not.toContain('DELETE FROM d1_migrations');
    expect(sql).not.toContain('DELETE FROM _cf_KV');
    expect(sql).toContain("VALUES ('reset_generation', 'reset-test-123')");
    expect(sql).toContain('ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur;');
  });

  it('produit une commande sur une seule ligne et un affichage lisible', () => {
    const { sql, display } = buildResetSql('reset-test-123');
    expect(sql).not.toContain('\n');
    expect(display).toContain('\n');
    expect(display.split('\n')).toHaveLength(RESET_TABLES.length + 1);
  });

  it('refuse une génération pouvant injecter du SQL', () => {
    expect(() => buildResetSql("reset-' OR 1=1 --")).toThrow('Génération de reset invalide');
  });

  it('valide seulement des compteurs à zéro avec la même génération', () => {
    const row = Object.fromEntries(
      [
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
      ].map((field) => [field, 0])
    ) as Record<string, unknown>;
    row.reset_generation = 'reset-test-123';
    expect(isResetComplete(row, 'reset-test-123')).toBe(true);
    expect(isResetComplete({ ...row, comptes: 1 }, 'reset-test-123')).toBe(false);
    expect(isResetComplete(row, 'reset-autre')).toBe(false);
    expect(isResetComplete(null, 'reset-test-123')).toBe(false);
  });
});
