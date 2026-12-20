// Tests du hook useBadgeAmis (src/shared/hooks) : compte les demandes d'ami et
// défis reçus en attente, inactif pour les invités (aucun appel API), silencieux
// en cas d'erreur réseau.
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useBadgeAmis } from '@shared/hooks/useBadgeAmis.js';

const mocks = vi.hoisted(() => ({
  apiAmis: vi.fn(),
  apiDefis: vi.fn(),
}));
vi.mock('@lib/api.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('@lib/api.js')>();
  return { ...original, apiAmis: mocks.apiAmis, apiDefis: mocks.apiDefis };
});

function Sonde({ actif }: { actif: boolean }): ReactElement {
  return <div data-testid="badge">{useBadgeAmis(actif)}</div>;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.apiAmis.mockResolvedValue({
    ok: true,
    moi: { pseudo: 'alice', pseudoAffiche: 'Alice', elo: 1000, codeAmi: 'VQ-AAAA11' },
    amis: [],
    demandesRecues: [{ id: 'd1' }, { id: 'd2' }],
    demandesEnvoyes: [],
  });
  mocks.apiDefis.mockResolvedValue({
    ok: true,
    recus: [{ id: 'def1' }],
    envoyes: [],
  });
});

describe('useBadgeAmis', () => {
  it('compte demandes reçues + défis reçus (2 + 1 = 3)', async () => {
    render(<Sonde actif={true} />);
    await waitFor(() => expect(screen.getByTestId('badge').textContent).toBe('3'));
  });

  it('inactif (invité) : aucun appel API, badge à 0', async () => {
    render(<Sonde actif={false} />);
    // Laisse le temps à un éventuel appel de partir.
    await new Promise((r) => setTimeout(r, 50));
    expect(mocks.apiAmis).not.toHaveBeenCalled();
    expect(mocks.apiDefis).not.toHaveBeenCalled();
    expect(screen.getByTestId('badge').textContent).toBe('0');
  });

  it("erreur réseau : silencieux, garde la dernière valeur (0 au départ)", async () => {
    mocks.apiAmis.mockRejectedValue(new Error('réseau coupé'));
    mocks.apiDefis.mockRejectedValue(new Error('réseau coupé'));
    render(<Sonde actif={true} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByTestId('badge').textContent).toBe('0');
  });
});
