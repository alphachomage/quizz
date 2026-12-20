// Test composant du duel en ligne (features/duel-online/DuelOnline.tsx) :
// parcours complet lobby → salon → partie → résultat avec un faux WebSocket et
// une API mockée, plus les gates (invité, code invalide). Le tirage utilise le
// vrai module duelDraw sur un corpus factice (loadThemes mocké).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DuelOnline from '@/features/duel-online/DuelOnline.js';
import { makeThemes } from '../../fixtures/questions.fixture.js';
import type { MessageServeur } from '@lib/duelProtocol.js';

// --- Faux WebSocket : capture les instances, simule open/message/close ---
class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
    setTimeout(() => {
      this.readyState = FakeWebSocket.OPEN;
      this.onopen?.();
    }, 0);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
  simulate(msg: MessageServeur): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  derniersMessages(type: string): Record<string, unknown>[] {
    return this.sent
      .map((s) => JSON.parse(s) as Record<string, unknown>)
      .filter((m) => m.type === type);
  }
}

// --- Mocks réseau (vi.hoisted : vi.mock est hissé au-dessus des initialisations) ---
const mocks = vi.hoisted(() => ({
  apiCreateRoom: vi.fn(),
  apiJoinRoom: vi.fn(),
}));
vi.mock('@lib/api.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@lib/api.js')>();
  return {
    ...original,
    apiCreateRoom: mocks.apiCreateRoom,
    apiJoinRoom: mocks.apiJoinRoom,
  };
});
vi.mock('@data/questions.js', async () => {
  const { makeThemes } = await import('../../fixtures/questions.fixture.js');
  return { loadThemes: vi.fn().mockResolvedValue(makeThemes(3, 10)) };
});

const THEMES = makeThemes(3, 10);
const CONFIG = { type: 'amical', themeId: null, niveau: null, modeQuestions: 'aleatoire' } as const;

function bienvenue(over: Record<string, unknown> = {}): MessageServeur {
  return {
    type: 'bienvenue',
    pseudo: 'alice',
    roomId: 'abc12345',
    statut: 'attente',
    config: CONFIG,
    seed: 'seed-test',
    joueurs: [{ pseudo: 'Alice', normalise: 'alice', connecte: true, score: 0 }],
    indexQuestion: -1,
    debutQuestionLe: null,
    maintenantServeur: Date.now(),
    scores: { alice: 0 },
    mesReponses: [],
    ...over,
  } as MessageServeur;
}

function questionsPubliques(): Record<string, unknown>[] {
  return Array.from({ length: 10 }, (_, i) => ({
    index: i,
    q: `Question publique ${i} ?`,
    reponses: ['a', 'b', 'c', 'd'],
    niveau: 'facile',
    duree: 10,
  }));
}

async function wsCourant(): Promise<FakeWebSocket> {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  await waitFor(() => expect(ws.readyState).toBe(FakeWebSocket.OPEN));
  return ws;
}

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  mocks.apiCreateRoom.mockReset().mockResolvedValue({ ok: true, id: 'abc12345' });
  mocks.apiJoinRoom.mockReset().mockResolvedValue({
    ok: true,
    room: {
      id: 'abc12345',
      createur: 'Bob',
      createdAt: '2026-01-01T00:00:00.000Z',
      config: { type: 'amical', themeId: null, niveau: null, modeQuestions: 'aleatoire' },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DuelOnline — gates', () => {
  it('invité : panneau « Compte requis », aucun réseau', () => {
    render(<DuelOnline pseudo="invite" isGuest={true} themes={THEMES} onHome={vi.fn()} />);
    expect(screen.getByText('Compte requis')).toBeTruthy();
    expect(mocks.apiCreateRoom).not.toHaveBeenCalled();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('code invalide : erreur inline au lobby, pas d appel réseau', async () => {
    render(<DuelOnline pseudo="Alice" isGuest={false} themes={THEMES} onHome={vi.fn()} />);
    const input = screen.getByPlaceholderText('ex. 1a2b3c4d');
    fireEvent.change(input, { target: { value: 'xx' } });
    fireEvent.click(screen.getByText('Rejoindre'));
    expect(await screen.findByText(/Code invalide/)).toBeTruthy();
    expect(mocks.apiJoinRoom).not.toHaveBeenCalled();
  });
});

describe('DuelOnline — parcours complet', () => {
  it('créer → salon → initialisation → partie → réponse → résultat (victoire)', async () => {
    render(<DuelOnline pseudo="Alice" isGuest={false} themes={THEMES} onHome={vi.fn()} />);

    // 1) Lobby : choisir « Aléatoire » puis créer.
    fireEvent.click(screen.getByText('Aléatoire'));
    fireEvent.click(screen.getByText('Créer le duel'));
    await waitFor(() =>
      expect(mocks.apiCreateRoom).toHaveBeenCalledWith({
        type: 'amical',
        themeId: null,
        niveau: null,
        modeQuestions: 'aleatoire',
      })
    );

    // 2) Socket ouvert : le client envoie 'sync'.
    const ws = await wsCourant();
    await waitFor(() => expect(ws.derniersMessages('sync')).toHaveLength(1));

    // 3) Bienvenue → salon d'attente avec le code.
    act(() => ws.simulate(bienvenue()));
    expect(await screen.findByText('abc12345')).toBeTruthy();
    expect(screen.getByText(/Salon du duel/)).toBeTruthy();

    // 4) L'adversaire rejoint : initialisation → le client tire et envoie 'pret'.
    act(() =>
      ws.simulate(
        bienvenue({
          statut: 'initialisation',
          joueurs: [
            { pseudo: 'Alice', normalise: 'alice', connecte: true, score: 0 },
            { pseudo: 'Bob', normalise: 'bob', connecte: true, score: 0 },
          ],
        })
      )
    );
    act(() =>
      ws.simulate({ type: 'initialisation', seed: 'seed-test', config: CONFIG, maintenantServeur: Date.now() } as MessageServeur)
    );
    await waitFor(() => expect(ws.derniersMessages('pret')).toHaveLength(1));
    const pret = ws.derniersMessages('pret')[0];
    expect((pret.questions as unknown[]).length).toBe(10);
    expect(typeof pret.corpusVersion).toBe('string');

    // 5) Debut + question 0 : la question s'affiche.
    const questions = questionsPubliques();
    act(() => ws.simulate({ type: 'debut', questions, maintenantServeur: Date.now() } as unknown as MessageServeur));
    act(() =>
      ws.simulate({
        type: 'question',
        index: 0,
        question: questions[0],
        debutLe: Date.now(),
        maintenantServeur: Date.now(),
      } as unknown as MessageServeur)
    );
    expect(await screen.findByText('Question publique 0 ?')).toBeTruthy();
    expect(screen.getByText('Question 1/10')).toBeTruthy();

    // 6) Clic sur la 1re réponse : 'reponse' envoyé, boutons désactivés.
    const boutons = screen.getAllByRole('button').filter((b) => b.className.includes('duel-reponse'));
    fireEvent.click(boutons[0]);
    await waitFor(() => expect(ws.derniersMessages('reponse')).toHaveLength(1));
    expect(ws.derniersMessages('reponse')[0]).toMatchObject({ index: 0, choix: 0 });
    expect((boutons[0] as HTMLButtonElement).disabled).toBe(true);

    // 7) Fin du duel : victoire affichée (vainqueur = pseudo local 'alice').
    act(() =>
      ws.simulate({
        type: 'fin',
        resultat: {
          vainqueur: 'alice',
          raisonFin: 'score',
          scores: [
            { pseudo: 'alice', pseudoAffiche: 'Alice', score: 120, bonnes: 9 },
            { pseudo: 'bob', pseudoAffiche: 'Bob', score: 90, bonnes: 7 },
          ],
        },
        elo: null,
        maintenantServeur: Date.now(),
      } as unknown as MessageServeur)
    );
    expect(await screen.findByText('Victoire !')).toBeTruthy();
    expect(screen.getByText(/120/)).toBeTruthy();
    expect(screen.getByText('Revanche')).toBeTruthy();
  });

  it('rejoindre par code : apiJoinRoom appelé puis socket connecté', async () => {
    render(<DuelOnline pseudo="Alice" isGuest={false} themes={THEMES} onHome={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText('ex. 1a2b3c4d'), { target: { value: 'ABC12345' } });
    fireEvent.click(screen.getByText('Rejoindre'));
    await waitFor(() => expect(mocks.apiJoinRoom).toHaveBeenCalledWith('abc12345'));
    const ws = await wsCourant();
    expect(ws.url).toContain('/api/duel/abc12345');
  });
});
