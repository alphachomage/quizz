import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function reponse(data: unknown): Response {
  return { ok: true, status: 200, json: async () => data } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;

async function importStorage(): Promise<typeof import('@lib/storage.js')> {
  window.history.replaceState(null, '', '/');
  vi.resetModules();
  return import('@lib/storage.js');
}

beforeEach(() => {
  window.localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('reset global du cache local', () => {
  it('purge les clés VQuizz et la file pending avant de mémoriser la génération', async () => {
    fetchMock.mockResolvedValue(reponse({ ok: true, resetGeneration: 'reset-1' }));
    window.localStorage.setItem('voltquiz_session', '{"pseudo":"ancien"}');
    window.localStorage.setItem('voltquiz_comptes', '[{"pseudo":"ancien"}]');
    window.localStorage.setItem('voltquiz_pending_writes', '{"voltquiz_xp":{"cuisine":10}}');
    window.localStorage.setItem('voltquiz_token_local', 'ancien-token');
    window.localStorage.setItem('cle-etrangere', 'conservee');
    const storage = await importStorage();

    await storage.applyResetGeneration();

    expect(window.localStorage.getItem('voltquiz_session')).toBe(null);
    expect(window.localStorage.getItem('voltquiz_comptes')).toBe(null);
    expect(window.localStorage.getItem('voltquiz_pending_writes')).toBe(null);
    expect(window.localStorage.getItem('voltquiz_token_local')).toBe(null);
    expect(window.localStorage.getItem('voltquiz_reset_generation')).toBe('reset-1');
    expect(window.localStorage.getItem('cle-etrangere')).toBe('conservee');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/health');
  });

  it('ne purge pas une seconde fois pour la même génération, mais purge si elle change', async () => {
    fetchMock.mockResolvedValue(reponse({ ok: true, resetGeneration: 'reset-1' }));
    const storage = await importStorage();
    await storage.applyResetGeneration();
    window.localStorage.setItem('voltquiz_xp', '{"cuisine":10}');

    await storage.applyResetGeneration();
    expect(window.localStorage.getItem('voltquiz_xp')).toBe('{"cuisine":10}');

    fetchMock.mockResolvedValue(reponse({ ok: true, resetGeneration: 'reset-2' }));
    await storage.applyResetGeneration();
    expect(window.localStorage.getItem('voltquiz_xp')).toBe(null);
    expect(window.localStorage.getItem('voltquiz_reset_generation')).toBe('reset-2');
  });

  it('conserve le cache si la santé du serveur est injoignable', async () => {
    fetchMock.mockRejectedValue(new TypeError('offline'));
    window.localStorage.setItem('voltquiz_session', '{"pseudo":"ancien"}');
    const storage = await importStorage();

    await storage.applyResetGeneration();

    expect(window.localStorage.getItem('voltquiz_session')).toBe('{"pseudo":"ancien"}');
    expect(window.localStorage.getItem('voltquiz_reset_generation')).toBe(null);
  });
});
