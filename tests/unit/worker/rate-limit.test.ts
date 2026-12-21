/* global Env, ExecutionContext */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  apiRouter: vi.fn(),
  internalCounters: { hits429: 0, rapportsCsp: 0 },
}));

vi.mock('../../../worker-api.js', () => mocks);
vi.mock('../../../durable-objects/DuelRoom.js', () => ({ DuelRoom: class {} }));
vi.mock('../../../durable-objects/Matchmaking.js', () => ({ Matchmaking: class {} }));

import worker from '../../../worker.js';

const env = {
  ENVIRONMENT: 'development',
  CSP_REPORT_ONLY: 'true',
} as unknown as Env;
const context = {} as ExecutionContext;

function authRequest(ip: string): Request {
  return new Request('https://vquizz.test/api/auth/connexion', {
    headers: { 'cf-connecting-ip': ip },
  });
}

describe('Rate limiting des routes auth', () => {
  beforeEach(() => {
    mocks.apiRouter.mockReset();
    mocks.apiRouter.mockResolvedValue(Response.json({ ok: true }));
    mocks.internalCounters.hits429 = 0;
  });

  it('autorise 10 requêtes par minute et par IP puis bloque la 11e', async () => {
    const ip = '192.0.2.10';

    for (let tentative = 0; tentative < 10; tentative += 1) {
      const response = await worker.fetch(authRequest(ip), env, context);
      expect(response.status).toBe(200);
    }

    const blocked = await worker.fetch(authRequest(ip), env, context);
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({
      ok: false,
      error: 'Trop de requêtes, réessaie dans une minute.',
    });

    const otherIp = await worker.fetch(authRequest('192.0.2.11'), env, context);
    expect(otherIp.status).toBe(200);
    expect(mocks.apiRouter).toHaveBeenCalledTimes(11);
    expect(mocks.internalCounters.hits429).toBe(1);
  });
});
