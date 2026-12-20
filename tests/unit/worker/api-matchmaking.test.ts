// Tests de la route /api/matchmaking (api/matchmaking.ts, V2 phase 5) :
// token vérifié avant l'upgrade, pseudo = celui du token, ELO LU EN BASE D1
// (jamais déclaré par le client) posé en header x-voltquiz-elo pour le DO
// singleton (idFromName('global')), 503 sans binding.
/* global Env */
import { describe, expect, it } from 'vitest';
import { apiRouter } from '../../../worker-api.js';

function fakeEnv(options: { avecBinding?: boolean; elo?: number | null } = {}) {
  const { avecBinding = true, elo = 1234 } = options;
  const sessions = new Map<string, string>([['tok-alice', 'Alice']]);
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      const self = {
        bind(...p: unknown[]) {
          params = p;
          return self;
        },
        async first() {
          if (sql.includes('FROM sessions')) {
            const pseudo = sessions.get(String(params[0]));
            return pseudo
              ? { pseudo, expire_le: new Date(Date.now() + 1e9).toISOString() }
              : null;
          }
          if (sql.includes('FROM comptes')) {
            // Compte d'Alice avec son ELO en base (ou absent si elo = null).
            return elo === null ? null : { elo };
          }
          return null;
        },
        async all() {
          return { results: [], success: true };
        },
        async run() {
          return { success: true };
        },
      };
      return self;
    },
  } as unknown as Env['DB'];

  const captures: { pseudo?: string | null; elo?: string | null; nom?: string } = {};
  const matchmaking = {
    idFromName: (nom: string) => {
      captures.nom = nom;
      return { name: nom };
    },
    get: () => ({
      fetch: async (req: Request) => {
        captures.pseudo = req.headers.get('x-voltquiz-pseudo');
        captures.elo = req.headers.get('x-voltquiz-elo');
        return Response.json({ ok: true });
      },
    }),
  } as unknown as Env['MATCHMAKING'];

  const env = {
    DB: db,
    MATCHMAKING: avecBinding ? matchmaking : undefined,
    ENVIRONMENT: 'production',
    APP_VERSION: '0.1.0',
    ALLOWED_ORIGINS: '',
  } as unknown as Env;
  return { env, captures };
}

async function appel(env: Env, chemin: string) {
  const req = new Request(`https://voltquiz.test${chemin}`, {
    headers: { Upgrade: 'websocket' },
  });
  const res = await apiRouter(req, env, new URL(req.url));
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

describe('GET /api/matchmaking', () => {
  it('401 sans token valide', async () => {
    const { env } = fakeEnv();
    expect((await appel(env, '/api/matchmaking')).status).toBe(401);
    expect((await appel(env, '/api/matchmaking?token=faux')).status).toBe(401);
  });

  it('503 sans binding MATCHMAKING', async () => {
    const { env } = fakeEnv({ avecBinding: false });
    expect((await appel(env, '/api/matchmaking?token=tok-alice')).status).toBe(503);
  });

  it('403 si le compte est introuvable en base', async () => {
    const { env } = fakeEnv({ elo: null });
    expect((await appel(env, '/api/matchmaking?token=tok-alice')).status).toBe(403);
  });

  it('pose x-voltquiz-pseudo (token) et x-voltquiz-elo (LU EN BASE) sur le DO singleton', async () => {
    const { env, captures } = fakeEnv({ elo: 1234 });
    const r = await appel(env, '/api/matchmaking?token=tok-alice');
    expect(r.status).toBe(200);
    expect(captures.nom).toBe('global'); // singleton : une seule file
    expect(captures.pseudo).toBe('Alice');
    expect(captures.elo).toBe('1234'); // pas déclaré par le client : lu en base
  });
});
