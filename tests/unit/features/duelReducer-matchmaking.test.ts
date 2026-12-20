// Tests des transitions matchmaking du reducer client (duelReducer.ts, V2
// phase 5) : entrée dans la file (phase + horodatage), sortie vers la room
// appariée (reset complet via 'connexion'), annulation (retour lobby).
import { describe, expect, it } from 'vitest';
import { duelReducer, etatInitialDuel } from '@/features/duel-online/duelReducer.js';

describe('duelReducer — matchmaking (phase 5)', () => {
  it('matchmaking_debut : phase matchmaking + horodatage, reste réinitialisé', () => {
    const etat = duelReducer(etatInitialDuel, { type: 'matchmaking_debut', maintenant: 5000 });
    expect(etat.phase).toBe('matchmaking');
    expect(etat.matchmakingDepuis).toBe(5000);
    expect(etat.maintenant).toBe(5000);
    expect(etat.roomId).toBe(null);
    expect(etat.messageErreur).toBe(null);
  });

  it('le tick met à jour maintenant pendant le matchmaking (temps affiché)', () => {
    let etat = duelReducer(etatInitialDuel, { type: 'matchmaking_debut', maintenant: 5000 });
    etat = duelReducer(etat, { type: 'tick', maintenant: 8000 });
    expect(etat.phase).toBe('matchmaking');
    expect(etat.maintenant).toBe(8000);
    expect(etat.matchmakingDepuis).toBe(5000); // inchangé : 3 s écoulées
  });

  it("apparié : 'connexion' quitte le matchmaking et réinitialise tout", () => {
    let etat = duelReducer(etatInitialDuel, { type: 'matchmaking_debut', maintenant: 5000 });
    etat = duelReducer(etat, {
      type: 'connexion',
      roomId: 'abc12345',
      config: { type: 'classe', themeId: null, niveau: null, modeQuestions: 'aleatoire' },
      maintenant: 9000,
    });
    expect(etat.phase).toBe('connexion');
    expect(etat.roomId).toBe('abc12345');
    expect(etat.matchmakingDepuis).toBe(null); // reset
    expect(etat.config?.type).toBe('classe');
  });

  it('annulation : retour_lobby réinitialise (phase lobby, matchmakingDepuis null)', () => {
    let etat = duelReducer(etatInitialDuel, { type: 'matchmaking_debut', maintenant: 5000 });
    etat = duelReducer(etat, { type: 'retour_lobby', maintenant: 9000 });
    expect(etat.phase).toBe('lobby');
    expect(etat.matchmakingDepuis).toBe(null);
  });
});
