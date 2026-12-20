// Tests de l'ELO des duels classés (api/elo.ts) : formule standard (K = 32,
// initial 1000) et application en base D1 aux 2 comptes. Les duels entre amis
// n'appellent JAMAIS cette route (décision client : amical = hors ELO).
/* global Env */
import { describe, expect, it } from 'vitest';
import {
  ELO_K,
  appliquerEloDuel,
  deltaElo,
  scoreAttendu,
} from '../../../api/elo.js';

// D1 factice : table comptes (pseudo_normalise -> elo), capture les UPDATE.
function fakeD1(comptes: Record<string, number>) {
  const elos = new Map(Object.entries(comptes));
  const updates: { sql: string; params: unknown[] }[] = [];
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      const self = {
        bind(...p: unknown[]) {
          params = p;
          return self;
        },
        async first() {
          return null;
        },
        async all() {
          if (sql.includes('FROM comptes')) {
            const [a, b] = params.map(String);
            const results = [a, b]
              .filter((p) => elos.has(p))
              .map((p) => ({ pseudo_normalise: p, elo: elos.get(p) }));
            return { results, success: true };
          }
          return { results: [], success: true };
        },
        async run() {
          if (sql.startsWith('UPDATE comptes SET elo')) {
            updates.push({ sql, params });
            elos.set(String(params[1]), Number(params[0]));
          }
          return { success: true };
        },
      };
      return self;
    },
  } as unknown as Env['DB'];
  return { db, elos, updates };
}

function envAvec(db?: Env['DB']): Env {
  return { DB: db, ENVIRONMENT: 'production' } as unknown as Env;
}

describe('formule ELO', () => {
  it('constante K = 32 (ELO initial 1000 = défaut SQL, migration 0005)', () => {
    expect(ELO_K).toBe(32);
  });

  it('score attendu : 0,5 à égalité, ~0,909 avec +400, ~0,091 avec -400', () => {
    expect(scoreAttendu(1000, 1000)).toBe(0.5);
    expect(scoreAttendu(1400, 1000)).toBeCloseTo(0.909, 3);
    expect(scoreAttendu(1000, 1400)).toBeCloseTo(0.091, 3);
  });

  it('deltas : +16/-16 à égalité, 0 pour une égalité, +/-29 contre un écart de 400', () => {
    expect(deltaElo(1000, 1000, 1)).toBe(16);
    expect(deltaElo(1000, 1000, 0)).toBe(-16);
    expect(deltaElo(1000, 1000, 0.5)).toBe(0);
    expect(deltaElo(1000, 1400, 1)).toBe(29); // battre plus fort rapporte plus
    expect(deltaElo(1400, 1000, 0)).toBe(-29); // perdre contre plus faible coûte plus
  });
});

describe('appliquerEloDuel (D1)', () => {
  it('met à jour les 2 comptes et renvoie les deltas', async () => {
    const { db, elos, updates } = fakeD1({ alice: 1000, bob: 1000 });
    const r = await appliquerEloDuel(envAvec(db), 'alice', 'bob', 'alice');
    expect(r.deltaA).toBe(16);
    expect(r.deltaB).toBe(-16);
    expect(r.eloA).toBe(1016);
    expect(r.eloB).toBe(984);
    expect(elos.get('alice')).toBe(1016);
    expect(elos.get('bob')).toBe(984);
    expect(updates).toHaveLength(2);
  });

  it('égalité : deltas nuls à ELO égaux ; double abandon (null) : aucun changement', async () => {
    const { db, updates } = fakeD1({ alice: 1000, bob: 1000 });
    const egalite = await appliquerEloDuel(envAvec(db), 'alice', 'bob', 'egalite');
    expect(egalite.deltaA).toBe(0);
    expect(egalite.deltaB).toBe(0);
    const abandon = await appliquerEloDuel(envAvec(db), 'alice', 'bob', null);
    expect(abandon.deltaA).toBe(0);
    expect(abandon.deltaB).toBe(0);
    expect(updates).toHaveLength(2); // seuls les 2 UPDATE de l'égalité
  });

  it('normalise les pseudos, gère compte manquant, pseudo identique et vainqueur invalide', async () => {
    const { db, elos } = fakeD1({ alice: 1000, bob: 1200 });
    // Pseudo avec casse : normalisé avant la requête.
    const r = await appliquerEloDuel(envAvec(db), 'Alice', 'BOB', 'alice');
    expect(r.deltaA).not.toBeNull();
    expect(elos.get('alice')).toBe(1000 + (r.deltaA ?? 0));
    // Compte manquant -> sans effet.
    const manquant = await appliquerEloDuel(envAvec(db), 'alice', 'inconnu', 'alice');
    expect(manquant.deltaA).toBeNull();
    // Même joueur des 2 côtés -> sans effet.
    const meme = await appliquerEloDuel(envAvec(db), 'alice', 'Alice', 'alice');
    expect(meme.deltaA).toBeNull();
    // Vainqueur qui n'est aucun des 2 -> sans effet.
    const invalide = await appliquerEloDuel(envAvec(db), 'alice', 'bob', 'carol');
    expect(invalide.deltaA).toBeNull();
    // Pas de binding DB -> sans effet.
    const sansDb = await appliquerEloDuel(envAvec(undefined), 'alice', 'bob', 'alice');
    expect(sansDb.deltaA).toBeNull();
  });
});
