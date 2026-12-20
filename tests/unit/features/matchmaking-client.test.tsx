// Test composant du parcours matchmaking (V2 phase 5) : clic sur « Jouer contre
// un inconnu (classé) » -> écran de recherche -> message 'apparie' du serveur ->
// nouvelle connexion WebSocket vers la room de duel classé ; et annulation ->
// retour au lobby. Faux WebSocket global (pattern du test duel-online existant).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DuelOnline from '@/features/duel-online/DuelOnline.js';
import { makeThemes } from '../../fixtures/questions.fixture.js';

class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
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
    this.closed = true;
    this.readyState = 3;
    this.onclose?.();
  }
  simulate(msg: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

const THEMES = makeThemes(3, 10);

// loadThemes mocké (le tirage n'est pas atteint dans ces tests, mais le module
// est importé par le hook).
vi.mock('@data/questions.js', async () => {
  const { makeThemes } = await import('../../fixtures/questions.fixture.js');
  return { loadThemes: vi.fn().mockResolvedValue(makeThemes(3, 10)) };
});

beforeEach(() => {
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function socketMatchmaking(): Promise<FakeWebSocket> {
  await waitFor(() => expect(FakeWebSocket.instances.length).toBeGreaterThan(0));
  const ws = FakeWebSocket.instances[0];
  await waitFor(() => expect(ws.readyState).toBe(FakeWebSocket.OPEN));
  return ws;
}

describe('DuelOnline — matchmaking classé (phase 5)', () => {
  it('clic « Jouer contre un inconnu » : écran de recherche + socket /api/matchmaking', async () => {
    render(<DuelOnline pseudo="Alice" isGuest={false} themes={THEMES} onHome={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Jouer contre un inconnu/ }));
    expect(await screen.findByText(/Recherche d'un adversaire/)).toBeTruthy();
    const ws = await socketMatchmaking();
    expect(ws.url).toContain('/api/matchmaking');
    expect(ws.url).toContain('token=');
  });

  it("message 'apparie' : ferme le socket de file et ouvre le socket de la room de duel", async () => {
    render(<DuelOnline pseudo="Alice" isGuest={false} themes={THEMES} onHome={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Jouer contre un inconnu/ }));
    const ws = await socketMatchmaking();
    ws.simulate({
      type: 'apparie',
      roomId: 'abc12345',
      adversaire: { pseudoAffiche: 'Bob', elo: 1000 },
    });
    // Le socket de matchmaking est fermé, un NOUVEAU socket vers /api/duel/<room> s'ouvre.
    await waitFor(() => expect(FakeWebSocket.instances.length).toBe(2));
    expect(ws.closed).toBe(true);
    const wsDuel = FakeWebSocket.instances[1];
    expect(wsDuel.url).toContain('/api/duel/abc12345');
    // L'écran passe en phase connexion (plus l'écran de recherche).
    await waitFor(() =>
      expect(screen.queryByText(/Recherche d'un adversaire/)).toBeNull()
    );
  });

  it('annulation : retourne au lobby et envoie « annuler » au serveur', async () => {
    render(<DuelOnline pseudo="Alice" isGuest={false} themes={THEMES} onHome={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Jouer contre un inconnu/ }));
    const ws = await socketMatchmaking();
    fireEvent.click(await screen.findByRole('button', { name: /Annuler la recherche/ }));
    expect(await screen.findByText('Créer un duel')).toBeTruthy();
    expect(ws.sent.map((s) => JSON.parse(s)).some((m) => m.type === 'annuler')).toBe(true);
    expect(ws.closed).toBe(true);
  });

  it('fermeture inattendue du socket de file : message d’erreur', async () => {
    render(<DuelOnline pseudo="Alice" isGuest={false} themes={THEMES} onHome={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Jouer contre un inconnu/ }));
    const ws = await socketMatchmaking();
    // Fermeture serveur inattendue (mmRef pointe encore sur ce socket).
    ws.readyState = 3;
    ws.onclose?.();
    expect(await screen.findByText(/Connexion perdue pendant la recherche/)).toBeTruthy();
  });
});
