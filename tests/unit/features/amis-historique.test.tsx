// Test composant des sections historique & classement ELO de l'écran Amis
// (V2 phase 4) : « Mes duels récents » (résumés + détail à la demande),
// bascule du classement ELO global/amis, historique face à face d'un ami.
// API mockée (pattern des tests features existants).
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Amis from '@/features/amis/Amis.js';
import { makeThemes } from '../../fixtures/questions.fixture.js';

const mocks = vi.hoisted(() => ({
  apiAmis: vi.fn(),
  apiDefis: vi.fn(),
  apiDuels: vi.fn(),
  apiDuelDetail: vi.fn(),
  apiDuelsAmis: vi.fn(),
  apiClassementElo: vi.fn(),
}));
vi.mock('@lib/api.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@lib/api.js')>();
  return {
    ...original,
    apiAmis: mocks.apiAmis,
    apiDefis: mocks.apiDefis,
    apiDuels: mocks.apiDuels,
    apiDuelDetail: mocks.apiDuelDetail,
    apiDuelsAmis: mocks.apiDuelsAmis,
    apiClassementElo: mocks.apiClassementElo,
  };
});

const THEMES = makeThemes(3, 10);

const RESUME = {
  id: 'd1',
  type: 'amical',
  themeId: null,
  niveau: null,
  statut: 'termine',
  adversaire: 'bob',
  adversaireAffiche: 'Bob',
  scoreMoi: 120,
  scoreAdversaire: 80,
  resultat: 'victoire',
  eloDelta: null,
  creeLe: '2026-01-01T00:00:00Z',
  termineLe: '2026-01-01T00:10:00Z',
};

const DETAIL = {
  questions: [{ q: 'Capitale de la France ?', niveau: 'facile', bonne: 0 }],
  joueurs: [
    {
      pseudo: 'alice',
      pseudoAffiche: 'Alice',
      score: 20,
      bonnes: 1,
      reponses: [{ choix: 0, correct: true, points: 20, tempsMs: 3000 }],
    },
    {
      pseudo: 'bob',
      pseudoAffiche: 'Bob',
      score: 0,
      bonnes: 0,
      reponses: [{ choix: 1, correct: false, points: 0, tempsMs: 5000 }],
    },
  ],
};

function rendre() {
  render(<Amis isGuest={false} themes={THEMES} onHome={vi.fn()} onDuel={vi.fn()} />);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiAmis.mockResolvedValue({
    ok: true,
    moi: { pseudo: 'alice', pseudoAffiche: 'Alice', elo: 1050, codeAmi: 'VQ-AAAA11' },
    amis: [
      { id: 'a1', pseudo: 'bob', pseudoAffiche: 'Bob', elo: 980, depuis: '2026-01-01T00:00:00Z' },
    ],
    demandesRecues: [],
    demandesEnvoyes: [],
  });
  mocks.apiDefis.mockResolvedValue({ ok: true, recus: [], envoyes: [] });
  mocks.apiDuels.mockResolvedValue({ ok: true, duels: [RESUME] });
  mocks.apiDuelDetail.mockResolvedValue({ ok: true, duel: RESUME, detail: DETAIL });
  mocks.apiDuelsAmis.mockResolvedValue({
    ok: true,
    ami: { pseudo: 'bob', pseudoAffiche: 'Bob' },
    stats: { victoires: 2, defaites: 1, egalites: 0, total: 3 },
    duels: [RESUME],
  });
  mocks.apiClassementElo.mockResolvedValue({
    ok: true,
    rows: [
      { rang: 1, pseudo: 'alice', pseudoAffiche: 'Alice', elo: 1050, moi: true },
      { rang: 2, pseudo: 'bob', pseudoAffiche: 'Bob', elo: 980, moi: false },
    ],
    entreAmis: false,
  });
});

describe('écran Amis — historique & classement ELO (phase 4)', () => {
  it('affiche mes duels récents et le classement ELO global', async () => {
    rendre();
    expect(await screen.findByText('Mes duels récents')).toBeTruthy();
    expect(await screen.findByText('Classement ELO')).toBeTruthy();
    // Le résumé du duel : victoire contre Bob, 120 à 80.
    expect((await screen.findAllByText(/120 à/)).length).toBeGreaterThan(0);
    // Le classement : ELO 1050 affiché.
    expect((await screen.findAllByText('1050')).length).toBeGreaterThan(0);
  });

  it('déplie le détail d’un duel à la demande (apiDuelDetail)', async () => {
    rendre();
    const section = await screen.findByLabelText('Mes duels récents');
    const bouton = await within(section).findByRole('button', { name: /Détail/ });
    fireEvent.click(bouton);
    await waitFor(() => expect(mocks.apiDuelDetail).toHaveBeenCalledWith('d1'));
    expect(await screen.findByText(/Capitale de la France/)).toBeTruthy();
  });

  it('bascule le classement ELO sur « Mes amis » (?amis=1)', async () => {
    rendre();
    const section = await screen.findByLabelText('Classement ELO');
    fireEvent.click(within(section).getByRole('button', { name: /Mes amis/ }));
    await waitFor(() => expect(mocks.apiClassementElo).toHaveBeenCalledWith(true));
  });

  it('ouvre l’historique face à face d’un ami (V/D/égalités)', async () => {
    rendre();
    const section = await screen.findByLabelText('Mes amis');
    fireEvent.click(within(section).getByRole('button', { name: /Historique/ }));
    await waitFor(() => expect(mocks.apiDuelsAmis).toHaveBeenCalledWith('bob'));
    expect(await screen.findByText(/Face à face/)).toBeTruthy();
    // Les stats sont coupées par des <strong> : on vérifie les libellés.
    expect(await screen.findByText(/victoire\(s\)/)).toBeTruthy();
    expect(await screen.findByText(/défaite\(s\)/)).toBeTruthy();
  });
});
