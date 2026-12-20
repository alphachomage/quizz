// Tests du code ami à l'inscription (api/auth.ts + api/pseudo.ts, migration 0005) :
// format VQ-XXXXXX, attribué à la création du compte, retry sur collision de
// l'index UNIQUE, échec propre après 3 essais.
/* global Env */
import { describe, expect, it, vi } from 'vitest';
import { apiRouter } from '../../../worker-api.js';
import { genererCodeAmi } from '../../../api/pseudo.js';

// Le code ami est testé indépendamment de l'envoi Resend.
vi.mock('../../../api/resend.js', () => ({
  emailConfigure: () => true,
  envoyerCodeVerification: vi.fn().mockResolvedValue(undefined),
}));

// D1 factice : capture les INSERT INTO comptes ; `echecsInsert` premiers INSERT
// lèvent une erreur (simule une collision de code ami).
function fakeD1(echecsInsert = 0) {
  const inserts: unknown[][] = [];
  let restants = echecsInsert;
  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      const self = {
        bind(...p: unknown[]) {
          params = p;
          return self;
        },
        async first() {
          return null; // pseudo jamais pris, session absente
        },
        async all() {
          return { results: [], success: true };
        },
        async run() {
          if (sql.startsWith('INSERT INTO comptes')) {
            if (restants > 0) {
              restants -= 1;
              throw new Error('UNIQUE constraint failed: comptes.code_ami');
            }
            inserts.push(params);
          }
          return { success: true };
        },
      };
      return self;
    },
  } as unknown as Env['DB'];
  return { db, inserts };
}

function envAvec(db: Env['DB']): Env {
  return { DB: db, ENVIRONMENT: 'production', APP_VERSION: '0.1.0', ALLOWED_ORIGINS: '' } as unknown as Env;
}

async function inscription(env: Env, pseudo: string): Promise<Response> {
  const url = new URL('https://x.test/api/auth/inscription');
  const req = new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pseudo, email: 't@example.com', password: 'secret123' }),
  });
  return apiRouter(req, env, url);
}

describe('genererCodeAmi', () => {
  it('produit le format VQ-XXXXXX (6 hex majuscules)', () => {
    for (let i = 0; i < 200; i++) {
      expect(genererCodeAmi()).toMatch(/^VQ-[0-9A-F]{6}$/);
    }
  });
});

describe('code ami à l’inscription', () => {
  it('attribue un code ami au compte créé', async () => {
    const { db, inserts } = fakeD1();
    const res = await inscription(envAvec(db), 'AliceCode');
    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1);
    // Params : pseudo, pseudo_normalise, email, hash, sel, code_ami, cree_le, dernier_login
    expect(String(inserts[0][5])).toMatch(/^VQ-[0-9A-F]{6}$/);
  });

  it('réessaie avec un nouveau code après une collision (index UNIQUE)', async () => {
    const { db, inserts } = fakeD1(1); // 1er INSERT échoue
    const res = await inscription(envAvec(db), 'BobCode');
    expect(res.status).toBe(200);
    expect(inserts).toHaveLength(1); // seul le 2e essai aboutit
  });

  it('échoue proprement (500) après 3 collisions', async () => {
    const { db } = fakeD1(3);
    const res = await inscription(envAvec(db), 'CarolCode');
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(false);
  });
});
