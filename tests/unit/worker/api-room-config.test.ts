// Tests de la création de room de duel (POST /api/room) : config validée côté
// serveur (type, format, thème, niveau, mode de questions), stockée en KV avec le
// créateur = compte du token. Et routeDuel : headers pseudo + room posés pour le DO.
/* global Env */
import { describe, expect, it } from 'vitest';
import { apiRouter } from '../../../worker-api.js';

// KV factice (Map) + D1 factice minimale (sessions token -> pseudo).
function fakeEnv() {
  const kv = new Map<string, string>();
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
  const rooms = {
    get: async (cle: string) => kv.get(cle) ?? null,
    put: async (cle: string, valeur: string) => {
      kv.set(cle, valeur);
    },
    list: async () => ({ keys: [...kv.keys()].map((name) => ({ name })) }),
  } as unknown as Env['ROOMS'];
  const captures: { pseudo?: string | null; room?: string | null } = {};
  const duelRooms = {
    idFromName: () => ({}),
    get: () => ({
      fetch: async (req: Request) => {
        captures.pseudo = req.headers.get('x-voltquiz-pseudo');
        captures.room = req.headers.get('x-voltquiz-room');
        return Response.json({ ok: true });
      },
    }),
  } as unknown as Env['DUEL_ROOMS'];
  const env = {
    DB: db,
    ROOMS: rooms,
    DUEL_ROOMS: duelRooms,
    ENVIRONMENT: 'production',
    APP_VERSION: '0.1.0',
    ALLOWED_ORIGINS: '',
  } as unknown as Env;
  return { env, kv, captures };
}

async function appel(
  env: Env,
  chemin: string,
  init?: { method?: string; body?: unknown; token?: string | null }
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init?.token) headers['Authorization'] = `Bearer ${init.token}`;
  const req = new Request(`https://voltquiz.test${chemin}`, {
    method: init?.method ?? 'GET',
    headers,
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const res = await apiRouter(req, env, new URL(req.url));
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

describe('POST /api/room — config du duel validée et stockée en KV', () => {
  it('401 sans session', async () => {
    const { env } = fakeEnv();
    expect((await appel(env, '/api/room', { method: 'POST' })).status).toBe(401);
  });

  it('sans body : config par défaut (amical, aléatoire) et créateur = token', async () => {
    const { env, kv } = fakeEnv();
    const r = await appel(env, '/api/room', { method: 'POST', token: 'tok-alice' });
    expect(r.status).toBe(200);
    const config = r.data.config as Record<string, unknown>;
    expect(config).toEqual({
      type: 'amical',
      format: 'simultane',
      themeId: null,
      niveau: null,
      modeQuestions: 'aleatoire',
    });
    const stockee = JSON.parse(kv.get(`room:${r.data.id}`) || '{}');
    expect(stockee.createur).toBe('Alice');
    expect(stockee.config.type).toBe('amical');
  });

  it('accepte une config complète (classé, thème + niveau) et déduit modeQuestions', async () => {
    const { env, kv } = fakeEnv();
    const r = await appel(env, '/api/room', {
      method: 'POST',
      token: 'tok-alice',
      body: { type: 'classe', modeQuestions: 'theme', themeId: 'histoire', niveau: 'dur' },
    });
    expect(r.status).toBe(200);
    expect(r.data.config).toEqual({
      type: 'classe',
      format: 'simultane',
      themeId: 'histoire',
      niveau: 'dur',
      modeQuestions: 'theme',
    });
    // themeId seul -> modeQuestions 'theme' déduit.
    const r2 = await appel(env, '/api/room', {
      method: 'POST',
      token: 'tok-alice',
      body: { themeId: 'espace' },
    });
    expect((r2.data.config as Record<string, unknown>).modeQuestions).toBe('theme');
    expect(kv.size).toBe(2);
  });

  it('refuse les configs invalides (400)', async () => {
    const { env } = fakeEnv();
    const cas: Record<string, unknown>[] = [
      { type: 'x' },
      { format: 'tour_par_tour' }, // format futur, pas encore actif
      { modeQuestions: 'x' },
      { modeQuestions: 'theme' }, // thème requis
      { niveau: 'expert' },
    ];
    for (const body of cas) {
      const r = await appel(env, '/api/room', { method: 'POST', token: 'tok-alice', body });
      expect(r.status).toBe(400);
      expect(r.data.ok).toBe(false);
    }
  });
});

describe('routeDuel — headers pour le Durable Object', () => {
  it('pose x-voltquiz-pseudo (token) ET x-voltquiz-room', async () => {
    const { env, captures } = fakeEnv();
    const r = await appel(env, '/api/duel/abcd1234?token=tok-alice');
    expect(r.status).toBe(200);
    expect(captures.pseudo).toBe('Alice');
    expect(captures.room).toBe('abcd1234');
  });

  it('401 sans token valide', async () => {
    const { env } = fakeEnv();
    expect((await appel(env, '/api/duel/abcd1234')).status).toBe(401);
    expect((await appel(env, '/api/duel/abcd1234?token=faux')).status).toBe(401);
  });
});
