// Tests du moteur PUR de matchmaking (durable-objects/matchmaking-engine.ts) :
// range ELO qui s'élargit avec le temps d'attente, choix de l'ELO le plus
// proche, FIFO strict après 60 s, auto-exclusion. Aucune API workerd requise.
import { describe, expect, it } from 'vitest';
import {
  ELO_RANGE_INITIAL,
  FIFO_APRES_MS,
  chercherAdversaire,
  rangeElo,
  type CandidatFile,
} from '../../../durable-objects/matchmaking-engine.js';

const T0 = 1_000_000;

function candidat(pseudo: string, elo: number, inscritLe: number): CandidatFile {
  return { pseudo, pseudoAffiche: pseudo, elo, inscritLe, pret: true };
}

describe('rangeElo', () => {
  it('vaut 100 au départ, +10 par seconde, bornée à 0 pour un temps négatif', () => {
    expect(ELO_RANGE_INITIAL).toBe(100);
    expect(rangeElo(0)).toBe(100);
    expect(rangeElo(10_000)).toBe(200);
    expect(rangeElo(30_000)).toBe(400);
    expect(rangeElo(FIFO_APRES_MS)).toBe(700);
    expect(rangeElo(-5000)).toBe(100);
  });
});

describe('chercherAdversaire', () => {
  it('renvoie -1 si la file est vide ou si on est seul', () => {
    const moi = candidat('moi', 1000, T0);
    expect(chercherAdversaire(moi, [], T0)).toBe(-1);
    expect(chercherAdversaire(moi, [moi], T0)).toBe(-1);
  });

  it('choisit l’ELO le plus proche dans la range au départ (±100)', () => {
    const moi = candidat('moi', 1000, T0);
    const file = [
      moi,
      candidat('loin', 1500, T0), // delta 500 : hors range
      candidat('proche', 1050, T0), // delta 50 : dans la range
      candidat('moyen', 1090, T0), // delta 90 : dans la range mais plus loin
    ];
    expect(chercherAdversaire(moi, file, T0)).toBe(2); // index de 'proche'
  });

  it('ignore les candidats hors range au départ', () => {
    const moi = candidat('moi', 1000, T0);
    const file = [moi, candidat('loin', 1200, T0)]; // delta 200 > 100
    expect(chercherAdversaire(moi, file, T0)).toBe(-1);
  });

  it('élargit la range avec le temps d’attente (+10/s)', () => {
    const moi = candidat('moi', 1000, T0);
    const file = [moi, candidat('moyen', 1350, T0)]; // delta 350
    // À 0 s : range 100 -> refus. À 30 s : range 400 -> accepté.
    expect(chercherAdversaire(moi, file, T0)).toBe(-1);
    expect(chercherAdversaire(moi, file, T0 + 30_000)).toBe(1);
  });

  it('applique le FIFO strict après 60 s (ELO ignoré, plus ancien choisi)', () => {
    const moi = candidat('moi', 1000, T0);
    const file = [
      candidat('recent', 1000, T0 + 50_000), // ELO identique mais récent
      moi,
      candidat('ancien', 3000, T0 - 10_000), // ELO très lointain mais le plus ancien
    ];
    // À 59 s : range 690, 'recent' (delta 0) gagne.
    expect(chercherAdversaire(moi, file, T0 + 59_000)).toBe(0);
    // À 60 s : FIFO -> 'ancien' (inscritLe le plus petit), malgré son ELO 3000.
    expect(chercherAdversaire(moi, file, T0 + FIFO_APRES_MS)).toBe(2);
  });

  it('ne se choisit jamais soi-même, même après 60 s', () => {
    const moi = candidat('moi', 1000, T0 - 120_000); // attend depuis 2 min
    const file = [moi];
    expect(chercherAdversaire(moi, file, T0)).toBe(-1);
  });

  it('à delta égal, garde le premier de la file', () => {
    const moi = candidat('moi', 1000, T0);
    const file = [moi, candidat('a', 1050, T0), candidat('b', 950, T0)]; // deltas 50/50
    expect(chercherAdversaire(moi, file, T0)).toBe(1);
  });
});
