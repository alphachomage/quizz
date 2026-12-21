import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import PartieDuel from '@/features/duel-online/components/PartieDuel.js';
import { etatInitialDuel, type EtatDuelClient } from '@/features/duel-online/duelReducer.js';
import type { DuelEnLigne } from '@/features/duel-online/useDuelEnLigne.js';
import type { ConfigDuelClient, QuestionPubliqueClient } from '@lib/duelProtocol.js';
import { makeThemes } from '../../fixtures/questions.fixture.js';

const THEMES = makeThemes(1, 10);
const QUESTIONS: QuestionPubliqueClient[] = Array.from({ length: 10 }, (_, index) => ({
  index,
  q: `Question ${index} ?`,
  reponses: ['a', 'b', 'c', 'd'],
  niveau: 'facile',
  themeId: THEMES[0].id,
  duree: 10,
}));

function mancheFactice(index: number) {
  if (index < 4) return { round: 1, bonus: false };
  if (index < 8) return { round: 2, bonus: false };
  return { round: 3, bonus: true };
}

function duelAvec(type: ConfigDuelClient['type'], indexQuestion: number): DuelEnLigne {
  const maintenant = Date.now();
  const etat: EtatDuelClient = {
    ...etatInitialDuel,
    phase: 'partie',
    config: { type, themeId: null, niveau: null, modeQuestions: 'aleatoire' },
    pseudoLocal: 'alice',
    joueurs: [
      { pseudo: 'Alice', normalise: 'alice', connecte: true, score: 0 },
      { pseudo: 'Bob', normalise: 'bob', connecte: true, score: 0 },
    ],
    questions: QUESTIONS.map((q, index) => ({
      ...q,
      manche: type === 'amical' ? mancheFactice(index) : undefined,
    })),
    indexQuestion,
    debutLe: maintenant,
    maintenant,
    dureeQuestion: 10,
    scores: { alice: 0, bob: 0 },
  };
  return {
    etat,
    creerDuel: vi.fn(),
    rejoindreDuel: vi.fn(),
    rejoindreMatchmaking: vi.fn(),
    annulerMatchmaking: vi.fn(),
    repondre: vi.fn(),
    abandonner: vi.fn(),
    revanche: vi.fn(),
    retourLobby: vi.fn(),
    fermer: vi.fn(),
  };
}

function afficher(type: ConfigDuelClient['type'], indexQuestion: number) {
  return render(<PartieDuel duel={duelAvec(type, indexQuestion)} pseudo="Alice" themes={THEMES} />);
}

describe('affichage des manches dans un duel en ligne', () => {
  it('reprend les manches du solo et affiche le x2 sur les 2 dernières questions amicales', () => {
    const vue = afficher('amical', 7);
    expect(screen.getByText('Manche 2/3')).toBeTruthy();
    expect(screen.queryByText(/BONUS ×2/)).toBeNull();

    vue.rerender(<PartieDuel duel={duelAvec('amical', 8)} pseudo="Alice" themes={THEMES} />);
    expect(screen.getByText(/Manche 3\/3 · BONUS ×2/)).toBeTruthy();

    vue.rerender(<PartieDuel duel={duelAvec('amical', 9)} pseudo="Alice" themes={THEMES} />);
    expect(screen.getByText(/Manche 3\/3 · BONUS ×2/)).toBeTruthy();
  });

  it('ne change pas l affichage du classé', () => {
    afficher('classe', 8);
    expect(screen.queryByText(/Manche [123]\/3/)).toBeNull();
    expect(screen.queryByText(/BONUS ×2/)).toBeNull();
  });

  it("n'affiche pas de x2 avec un ancien payload sans manche", () => {
    const duel = duelAvec('amical', 8);
    duel.etat.questions = QUESTIONS;
    render(<PartieDuel duel={duel} pseudo="Alice" themes={THEMES} />);
    expect(screen.queryByText(/Manche [123]\/3/)).toBeNull();
    expect(screen.queryByText(/BONUS ×2/)).toBeNull();
  });
});
