// Test composant de l'écran Amis (features/amis/Amis.tsx) : affichage des amis,
// demandes et défis reçus depuis l'API mockée, actions (accepter une demande,
// accepter un défi -> onDuel, rechercher/ajouter par pseudo, défier un ami,
// retirer) et gate invité (aucun appel API). Pattern des tests features existants.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Amis from '@/features/amis/Amis.js';
import { makeThemes } from '../../fixtures/questions.fixture.js';

// --- API mockée (vi.hoisted : vi.mock est hissé au-dessus des initialisations) ---
const mocks = vi.hoisted(() => ({
  apiAmis: vi.fn(),
  apiDefis: vi.fn(),
  apiRechercheAmi: vi.fn(),
  apiDemandeAmi: vi.fn(),
  apiReponseAmi: vi.fn(),
  apiRetirerAmi: vi.fn(),
  apiCreerDefi: vi.fn(),
  apiAccepterDefi: vi.fn(),
  apiRefuserDefi: vi.fn(),
  apiAnnulerDefi: vi.fn(),
  apiDefi: vi.fn(),
}));
vi.mock('@lib/api.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@lib/api.js')>();
  return {
    ...original,
    apiAmis: mocks.apiAmis,
    apiDefis: mocks.apiDefis,
    apiRechercheAmi: mocks.apiRechercheAmi,
    apiDemandeAmi: mocks.apiDemandeAmi,
    apiReponseAmi: mocks.apiReponseAmi,
    apiRetirerAmi: mocks.apiRetirerAmi,
    apiCreerDefi: mocks.apiCreerDefi,
    apiAccepterDefi: mocks.apiAccepterDefi,
    apiRefuserDefi: mocks.apiRefuserDefi,
    apiAnnulerDefi: mocks.apiAnnulerDefi,
    apiDefi: mocks.apiDefi,
  };
});

const THEMES = makeThemes(3, 10);

const MOI = { pseudo: 'alice', pseudoAffiche: 'Alice', elo: 1000, codeAmi: 'VQ-AAAA11' };
const AMIS = [
  { id: 'a1', pseudo: 'bob', pseudoAffiche: 'Bob', elo: 1200, depuis: '2026-01-01T00:00:00Z' },
];
const DEMANDES_RECUES = [
  { id: 'd1', pseudo: 'cara', pseudoAffiche: 'Cara', elo: 900, creeLe: '2026-01-02T00:00:00Z' },
];
const DEFIS_RECUS = [
  {
    id: 'def1',
    roomId: 'room1234',
    statut: 'en_attente',
    de: 'bob',
    deAffiche: 'Bob',
    vers: 'alice',
    versAffiche: 'Alice',
    autreAffiche: 'Bob',
    themeId: null,
    niveau: null,
    modeQuestions: 'aleatoire',
    creeLe: '2026-01-03T00:00:00Z',
    expireLe: '2026-01-04T00:00:00Z',
  },
];

function rendre(onDuel = vi.fn()) {
  const onHome = vi.fn();
  render(
    <Amis isGuest={false} themes={THEMES} onHome={onHome} onDuel={onDuel} />
  );
  return { onDuel, onHome };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiAmis.mockResolvedValue({
    ok: true,
    moi: MOI,
    amis: AMIS,
    demandesRecues: DEMANDES_RECUES,
    demandesEnvoyes: [],
  });
  mocks.apiDefis.mockResolvedValue({ ok: true, recus: DEFIS_RECUS, envoyes: [] });
  mocks.apiReponseAmi.mockResolvedValue({ ok: true });
  mocks.apiRetirerAmi.mockResolvedValue({ ok: true });
  mocks.apiAccepterDefi.mockResolvedValue({ ok: true, statut: 'accepte', roomId: 'room1234' });
  mocks.apiRefuserDefi.mockResolvedValue({ ok: true, statut: 'refuse' });
  mocks.apiRechercheAmi.mockResolvedValue({
    ok: true,
    trouve: true,
    pseudo: 'Bob',
    pseudoNormalise: 'bob',
    elo: 1200,
    relation: 'aucune',
  });
  mocks.apiDemandeAmi.mockResolvedValue({ ok: true, accepte: false });
  mocks.apiCreerDefi.mockResolvedValue({ ok: true, id: 'def9', roomId: 'room9876' });
});

describe('écran Amis — affichage', () => {
  it('affiche amis, demandes reçues, défis reçus et son code ami', async () => {
    rendre();
    // Au moins un « Bob » (ami + défi) et « Cara » (demande) apparaissent.
    expect((await screen.findAllByText('Bob')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('Cara')).length).toBeGreaterThan(0);
    expect(await screen.findByText('VQ-AAAA11')).toBeTruthy();
    expect(screen.getByText(/te défie/)).toBeTruthy();
  });

  it('gate invité : panneau « Compte requis » et AUCUN appel API', async () => {
    render(
      <Amis isGuest={true} themes={THEMES} onHome={vi.fn()} onDuel={vi.fn()} />
    );
    expect(await screen.findByText('Compte requis')).toBeTruthy();
    expect(mocks.apiAmis).not.toHaveBeenCalled();
    expect(mocks.apiDefis).not.toHaveBeenCalled();
  });
});

describe('écran Amis — actions', () => {
  it('accepte une demande d’ami (apiReponseAmi accepte)', async () => {
    rendre();
    const section = await screen.findByLabelText("Demandes d'ami");
    fireEvent.click(within(section).getByRole('button', { name: /Accepter/ }));
    await waitFor(() => expect(mocks.apiReponseAmi).toHaveBeenCalledWith('d1', 'accepte'));
  });

  it('accepte un défi puis ouvre le duel sur la room (onDuel)', async () => {
    const { onDuel } = rendre();
    const section = await screen.findByLabelText('Défis entre amis');
    fireEvent.click(within(section).getByRole('button', { name: /Accepter/ }));
    await waitFor(() => expect(mocks.apiAccepterDefi).toHaveBeenCalledWith('def1'));
    await waitFor(() =>
      expect(onDuel).toHaveBeenCalledWith({ roomId: 'room1234', defiId: null })
    );
  });

  it('recherche un pseudo puis envoie une demande', async () => {
    rendre();
    const input = await screen.findByPlaceholderText('ex. Camille');
    fireEvent.change(input, { target: { value: 'Bob' } });
    fireEvent.click(screen.getByRole('button', { name: /Rechercher/ }));
    await waitFor(() => expect(mocks.apiRechercheAmi).toHaveBeenCalledWith('Bob'));
    const bouton = await screen.findByRole('button', { name: /Envoyer une demande/ });
    fireEvent.click(bouton);
    await waitFor(() => expect(mocks.apiDemandeAmi).toHaveBeenCalledWith({ pseudo: 'bob' }));
  });

  it('défie un ami : apiCreerDefi puis onDuel avec le defiId (salon surveillé)', async () => {
    const { onDuel } = rendre();
    const section = await screen.findByLabelText('Mes amis');
    fireEvent.click(within(section).getByRole('button', { name: /Défier/ }));
    const envoyer = await within(section).findByRole('button', { name: /Envoyer le défi/ });
    fireEvent.click(envoyer);
    await waitFor(() =>
      expect(mocks.apiCreerDefi).toHaveBeenCalledWith({
        ami: 'bob',
        modeQuestions: 'aleatoire',
        themeId: null,
        niveau: null,
      })
    );
    await waitFor(() =>
      expect(onDuel).toHaveBeenCalledWith({ roomId: 'room9876', defiId: 'def9' })
    );
  });

  it('retire un ami après confirmation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    rendre();
    const section = await screen.findByLabelText('Mes amis');
    fireEvent.click(within(section).getByRole('button', { name: /Retirer/ }));
    await waitFor(() => expect(mocks.apiRetirerAmi).toHaveBeenCalledWith('bob'));
    vi.restoreAllMocks();
  });
});
