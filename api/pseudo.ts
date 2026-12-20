// api/pseudo.ts — normalisation serveur des pseudos.
import { normalizePseudo as normalizePseudoClient } from '../src/lib/moderation.js';

// Normalisation serveur = CELLE DU CLIENT (avec décodage leetspeak) :
// sinon "Joris" et "J0ris" seraient deux comptes distincts (doublon visuel).
// On garde un wrapper `unknown -> string` pour les appels existants.
export function normalizePseudo(p: unknown): string {
  return normalizePseudoClient(String(p || ''));
}

/**
 * Code ami unique (ex. VQ-9F3A2C) : 3 octets aléatoires = 6 caractères hex.
 * Attribué à l'inscription (api/auth.ts) et backfillé par la migration 0005.
 * Collision possible mais rare (index UNIQUE idx_comptes_code_ami) : l'appelant
 * réessaie avec un nouveau code (voir api/auth.ts).
 */
export function genererCodeAmi(): string {
  const octets = new Uint8Array(3);
  crypto.getRandomValues(octets);
  const hex = [...octets].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  return `VQ-${hex}`;
}
