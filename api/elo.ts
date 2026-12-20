/* global Env */
// api/elo.ts — ELO des duels CLASSÉS (matchmaking contre des inconnus).
// Les duels 'amical' (entre amis) n'y touchent PAS (décision client) : ils se
// comptent en victoires/défaites dans l'historique, sans modifier l'ELO.
// Formule standard : attendu = 1 / (1 + 10^((eloAdversaire - elo) / 400)),
// delta = round(K * (résultat - attendu)), K = 32, ELO initial 1000.

import { normalizePseudo } from './pseudo.js';

// ELO initial 1000 : défaut SQL de la colonne comptes.elo (migration 0005).
export const ELO_K = 32;

/** Probabilité de victoire attendue d'un joueur contre un adversaire. */
export function scoreAttendu(elo: number, eloAdversaire: number): number {
  return 1 / (1 + 10 ** ((eloAdversaire - elo) / 400));
}

/** Variation d'ELO : resultat = 1 (victoire), 0.5 (égalité), 0 (défaite). */
export function deltaElo(elo: number, eloAdversaire: number, resultat: 1 | 0.5 | 0): number {
  return Math.round(ELO_K * (resultat - scoreAttendu(elo, eloAdversaire)));
}

export interface ResultatElo {
  deltaA: number | null;
  deltaB: number | null;
  eloA: number | null; // ELO après application
  eloB: number | null;
}

const SANS_EFFET: ResultatElo = { deltaA: null, deltaB: null, eloA: null, eloB: null };

/**
 * Applique le résultat d'un duel classé aux 2 comptes (colonne comptes.elo).
 * `vainqueur` = pseudo normalisé de A, de B, 'egalite', ou null (double abandon :
 * aucun changement). Renvoie les deltas pour les afficher au client et les
 * persister dans duels.elo_delta_a/b. Comptes introuvables -> sans effet.
 */
export async function appliquerEloDuel(
  env: Env,
  pseudoA: string,
  pseudoB: string,
  vainqueur: string | null
): Promise<ResultatElo> {
  const a = normalizePseudo(pseudoA);
  const b = normalizePseudo(pseudoB);
  if (!env.DB || !a || !b || a === b) return SANS_EFFET;
  if (vainqueur === null) return { deltaA: 0, deltaB: 0, eloA: null, eloB: null };
  if (vainqueur !== 'egalite' && vainqueur !== a && vainqueur !== b) return SANS_EFFET;
  const lignes = await env.DB.prepare(
    'SELECT pseudo_normalise, elo FROM comptes WHERE pseudo_normalise IN (?, ?)'
  )
    .bind(a, b)
    .all<{ pseudo_normalise: string; elo: number }>();
  const rows = lignes.results || [];
  const eloA = rows.find((r) => r.pseudo_normalise === a)?.elo;
  const eloB = rows.find((r) => r.pseudo_normalise === b)?.elo;
  if (eloA === undefined || eloB === undefined) return SANS_EFFET;
  const resultatA: 1 | 0.5 | 0 = vainqueur === 'egalite' ? 0.5 : vainqueur === a ? 1 : 0;
  const resultatB: 1 | 0.5 | 0 = vainqueur === 'egalite' ? 0.5 : vainqueur === b ? 1 : 0;
  const dA = deltaElo(eloA, eloB, resultatA);
  const dB = deltaElo(eloB, eloA, resultatB);
  await env.DB.prepare('UPDATE comptes SET elo = ? WHERE pseudo_normalise = ?')
    .bind(eloA + dA, a)
    .run();
  await env.DB.prepare('UPDATE comptes SET elo = ? WHERE pseudo_normalise = ?')
    .bind(eloB + dB, b)
    .run();
  return { deltaA: dA, deltaB: dB, eloA: eloA + dA, eloB: eloB + dB };
}
