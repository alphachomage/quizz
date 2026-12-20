// durable-objects/matchmaking-engine.ts — logique PURE de la file de matchmaking
// (V2 phase 5) : aucune API workerd, testable unitairement sans runtime.
// Règle décidée avec le client : ELO proche au départ (±100, élargi de +10 par
// seconde d'attente), puis FIFO strict après 60 s d'attente.

/** Un joueur en file d'attente de matchmaking. */
export interface CandidatFile {
  pseudo: string; // normalisé (clé unique dans la file)
  pseudoAffiche: string;
  elo: number;
  inscritLe: number; // timestamp ms d'entrée dans la file
  /** true quand le client a envoyé 'sync' (handshake 101 terminé de son côté) :
   *  on ne notifie JAMAIS un socket pendant son upgrade (message perdu). */
  pret: boolean;
}

export const ELO_RANGE_INITIAL = 100; // ±100 ELO au départ
export const ELO_RANGE_PAR_SECONDE = 10; // +10 ELO de tolérance par seconde d'attente
export const FIFO_APRES_MS = 60_000; // après 60 s : premier arrivé, premier servi

/** Tolérance ELO applicable après `attenteMs` ms d'attente (bornée à 0). */
export function rangeElo(attenteMs: number): number {
  return ELO_RANGE_INITIAL + (ELO_RANGE_PAR_SECONDE * Math.max(0, attenteMs)) / 1000;
}

/**
 * Cherche un adversaire pour `moi` dans `file`.
 * Renvoie l'index du candidat choisi DANS `file`, ou -1 si personne ne convient.
 * - Attente < 60 s : candidat à l'ELO le plus proche dans la range élargie
 *   (100 + 10 × secondes écoulées) ; à égalité, le premier de la file.
 * - Attente ≥ 60 s : FIFO strict, le candidat le plus ancien (ELO ignoré).
 */
export function chercherAdversaire(
  moi: CandidatFile,
  file: CandidatFile[],
  maintenant: number
): number {
  const attenteMs = Math.max(0, maintenant - moi.inscritLe);
  const candidats = file
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => c.pseudo !== moi.pseudo);
  if (candidats.length === 0) return -1;

  if (attenteMs >= FIFO_APRES_MS) {
    let best = candidats[0];
    for (const cand of candidats) {
      if (cand.c.inscritLe < best.c.inscritLe) best = cand;
    }
    return best.i;
  }

  const range = rangeElo(attenteMs);
  let best: { c: CandidatFile; i: number } | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const cand of candidats) {
    const delta = Math.abs(cand.c.elo - moi.elo);
    if (delta <= range && delta < bestDelta) {
      best = cand;
      bestDelta = delta;
    }
  }
  return best ? best.i : -1;
}
