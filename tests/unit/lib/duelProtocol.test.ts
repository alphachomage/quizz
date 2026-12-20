// Tests des helpers purs du protocole duel (src/lib/duelProtocol.ts) :
// décalage d'horloge serveur/client et temps restant borné.
import { describe, expect, it } from 'vitest';
import {
  DUEL_QUESTIONS_EN_LIGNE,
  offsetHorloge,
  tempsRestantMs,
} from '@lib/duelProtocol.js';

describe('duelProtocol — horloge synchronisée', () => {
  it('offset = horloge serveur - horloge client', () => {
    expect(offsetHorloge(10_000, 9_500)).toBe(500);
    expect(offsetHorloge(10_000, 10_500)).toBe(-500);
    expect(offsetHorloge(10_000, 10_000)).toBe(0);
  });

  it('temps restant = durée - écoulé corrigé par l offset, borné à 0', () => {
    // Début serveur 10 000, durée 10 s, offset +500 (serveur en avance),
    // client à 12 000 -> écoulé = 12 000 + 500 - 10 000 = 2 500 ms -> restant 7 500.
    expect(tempsRestantMs(10_000, 10, 500, 12_000)).toBe(7_500);
    // Au tout début : durée entière.
    expect(tempsRestantMs(10_000, 10, 0, 10_000)).toBe(10_000);
    // Pile à la fin puis après : borné à 0 (jamais négatif).
    expect(tempsRestantMs(10_000, 10, 0, 20_000)).toBe(0);
    expect(tempsRestantMs(10_000, 10, 500, 30_000)).toBe(0);
  });

  it('constante protocole : 10 questions par duel', () => {
    expect(DUEL_QUESTIONS_EN_LIGNE).toBe(10);
  });
});
