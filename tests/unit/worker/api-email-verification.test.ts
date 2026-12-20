/* global Env */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRouter } from '../../../worker-api.js';
import { sessionValide } from '../../../api/session.js';

interface CompteFake {
  pseudo: string;
  pseudo_normalise: string;
  email: string;
  hash: string;
  sel: string;
  hash_version: number;
  code_ami: string;
  cree_le: string;
  dernier_login: string;
  admin: number;
  email_verifie: number;
}

interface VerificationFake {
  pseudo_normalise: string;
  pseudo: string;
  email: string;
  code_hash: string;
  sel: string;
  tentatives: number;
  cree_le: string;
  expire_le: string;
}

interface SessionFake {
  token: string;
  pseudo: string;
  cree_le: string;
  expire_le: string;
}

interface SentEmail {
  from: string;
  to: string[];
  subject: string;
  text: string;
}

function reponseJson(data: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
  } as unknown as Response;
}

function createHarness() {
  const comptes = new Map<string, CompteFake>();
  const verifications = new Map<string, VerificationFake>();
  const sessions = new Map<string, SessionFake>();
  const appState = new Map<string, string>();
  const sentEmails: SentEmail[] = [];

  const findByPseudo = (pseudo: string) =>
    [...comptes.values()].find((compte) => compte.pseudo === pseudo);

  const db = {
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      let params: unknown[] = [];
      const statement = {
        bind(...values: unknown[]) {
          params = values;
          return statement;
        },
        async first() {
          if (normalized.includes('FROM sessions')) {
            const session = sessions.get(String(params[0]));
            if (!session) return null;
            const compte = findByPseudo(session.pseudo);
            if (!compte?.email_verifie) return null;
            return { pseudo: session.pseudo, expire_le: session.expire_le };
          }
          if (normalized.includes('FROM verifications_email')) {
            const row = verifications.get(String(params[0]));
            return row ? { ...row } : null;
          }
          if (normalized.includes('FROM app_state')) {
            const valeur = appState.get('reset_generation');
            return valeur ? { valeur } : null;
          }
          if (normalized.includes('FROM comptes')) {
            const row = comptes.get(String(params[0]));
            return row ? { ...row } : null;
          }
          return null;
        },
        async all() {
          return { results: [], success: true, meta: {} };
        },
        async run() {
          if (normalized.startsWith('INSERT INTO comptes')) {
            const compte: CompteFake = {
              pseudo: String(params[0]),
              pseudo_normalise: String(params[1]),
              email: String(params[2]),
              hash: String(params[3]),
              sel: String(params[4]),
              hash_version: 2,
              code_ami: String(params[5]),
              cree_le: String(params[6]),
              dernier_login: String(params[7]),
              admin: 0,
              email_verifie: 0,
            };
            comptes.set(compte.pseudo_normalise, compte);
          } else if (normalized.startsWith('INSERT INTO verifications_email')) {
            const row: VerificationFake = {
              pseudo_normalise: String(params[0]),
              pseudo: String(params[1]),
              email: String(params[2]),
              code_hash: String(params[3]),
              sel: String(params[4]),
              tentatives: 0,
              cree_le: String(params[5]),
              expire_le: String(params[6]),
            };
            verifications.set(row.pseudo_normalise, row);
          } else if (normalized.startsWith('INSERT INTO sessions')) {
            const row: SessionFake = {
              token: String(params[0]),
              pseudo: String(params[1]),
              cree_le: String(params[2]),
              expire_le: String(params[3]),
            };
            sessions.set(row.token, row);
          } else if (normalized.startsWith('UPDATE comptes SET email_verifie = 1')) {
            const compte = comptes.get(String(params[0]));
            if (compte) compte.email_verifie = 1;
          } else if (normalized.startsWith('UPDATE comptes SET dernier_login')) {
            const compte = findByPseudo(String(params[1]));
            if (compte) compte.dernier_login = String(params[0]);
          } else if (normalized.startsWith('UPDATE verifications_email SET tentatives')) {
            const row = verifications.get(String(params[0]));
            if (row) row.tentatives += 1;
          } else if (normalized.startsWith('DELETE FROM verifications_email')) {
            verifications.delete(String(params[0]));
          } else if (normalized.startsWith('DELETE FROM comptes')) {
            const compte = findByPseudo(String(params[0]));
            if (compte?.email_verifie === 0) comptes.delete(compte.pseudo_normalise);
          } else if (normalized.startsWith('DELETE FROM sessions')) {
            for (const [token, session] of sessions) {
              if (session.pseudo === String(params[0])) sessions.delete(token);
            }
          }
          return { success: true, meta: {} };
        },
      };
      return statement;
    },
  } as unknown as Env['DB'];

  const env = {
    DB: db,
    ENVIRONMENT: 'production',
    APP_VERSION: '0.1.0',
    ALLOWED_ORIGINS: '',
    RESEND_API_KEY: 'cle-de-test',
    RESEND_FROM_EMAIL: 'VQuizz <no-reply@example.com>',
  } as unknown as Env;

  const fetchMock = vi.fn(async (input: unknown, init?: { body?: string }) => {
    if (String(input) === 'https://api.resend.com/emails') {
      sentEmails.push(JSON.parse(String(init?.body)) as SentEmail);
      return reponseJson({ id: 'email-de-test' });
    }
    return reponseJson({ ok: false }, 404);
  });

  return { env, comptes, verifications, sessions, appState, sentEmails, fetchMock };
}

let harness: ReturnType<typeof createHarness>;

beforeEach(() => {
  harness = createHarness();
  vi.stubGlobal('fetch', harness.fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function requestAuth(action: string, body: Record<string, unknown>): Promise<Response> {
  const url = new URL(`https://x.test/api/auth/${action}`);
  const request = new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return apiRouter(request, harness.env, url);
}

async function inscrire(): Promise<Response> {
  return requestAuth('inscription', {
    pseudo: 'Alice',
    email: 'alice@example.com',
    password: 'secret123',
  });
}

function dernierCode(): string {
  const email = harness.sentEmails.at(-1);
  const code = email?.text.match(/VQuizz est : (\d{6})/)?.[1];
  if (!code) throw new Error('Code absent du e-mail simulé');
  return code;
}

function autreCode(code: string): string {
  return String((Number(code) + 1) % 1000000).padStart(6, '0');
}

describe('vérification e-mail par code', () => {
  it("envoie un code hashé sans créer de session à l'inscription", async () => {
    const res = await inscrire();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; verificationRequired?: boolean; token?: string };
    expect(body).toMatchObject({ ok: true, verificationRequired: true });
    expect(body.token).toBeUndefined();
    expect(harness.comptes.size).toBe(1);
    expect(harness.sessions.size).toBe(0);
    expect(harness.sentEmails).toHaveLength(1);
    const verification = [...harness.verifications.values()][0];
    expect(verification.code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verification.code_hash).not.toBe(dernierCode());
  });

  it('refuse un mauvais code puis active le compte et crée la session avec le bon', async () => {
    await inscrire();
    const code = dernierCode();
    const bad = await requestAuth('verifier', { pseudo: 'Alice', code: autreCode(code) });
    expect(bad.status).toBe(401);
    expect([...harness.verifications.values()][0].tentatives).toBe(1);
    expect(harness.sessions.size).toBe(0);

    const good = await requestAuth('verifier', { pseudo: 'Alice', code });
    expect(good.status).toBe(200);
    const body = (await good.json()) as { token?: string };
    expect(body.token).toBeTruthy();
    expect([...harness.comptes.values()][0].email_verifie).toBe(1);
    expect(harness.verifications.size).toBe(0);
    expect(harness.sessions.size).toBe(1);
  });

  it('bloque la connexion avant vérification puis l’autorise après', async () => {
    await inscrire();
    const pending = await requestAuth('connexion', { pseudo: 'Alice', password: 'secret123' });
    expect(pending.status).toBe(403);
    expect(((await pending.json()) as { verificationRequired?: boolean }).verificationRequired).toBe(true);
    expect(harness.sessions.size).toBe(0);

    await requestAuth('verifier', { pseudo: 'Alice', code: dernierCode() });
    const login = await requestAuth('connexion', { pseudo: 'Alice', password: 'secret123' });
    expect(login.status).toBe(200);
  });

  it('refuse un code expiré', async () => {
    await inscrire();
    const verification = [...harness.verifications.values()][0];
    verification.expire_le = new Date(Date.now() - 1000).toISOString();
    const res = await requestAuth('verifier', { pseudo: 'Alice', code: dernierCode() });
    expect(res.status).toBe(400);
    expect(harness.sessions.size).toBe(0);
  });

  it('bloque après cinq mauvais codes', async () => {
    await inscrire();
    const badCode = autreCode(dernierCode());
    for (let i = 0; i < 5; i += 1) {
      expect((await requestAuth('verifier', { pseudo: 'Alice', code: badCode })).status).toBe(401);
    }
    expect((await requestAuth('verifier', { pseudo: 'Alice', code: badCode })).status).toBe(429);
    expect(harness.sessions.size).toBe(0);
  });

  it('renvoie un code et remet les tentatives à zéro', async () => {
    await inscrire();
    const badCode = autreCode(dernierCode());
    await requestAuth('verifier', { pseudo: 'Alice', code: badCode });
    expect([...harness.verifications.values()][0].tentatives).toBe(1);

    const res = await requestAuth('renvoyer', { pseudo: 'Alice' });
    expect(res.status).toBe(200);
    expect(harness.sentEmails).toHaveLength(2);
    expect([...harness.verifications.values()][0].tentatives).toBe(0);
    expect((await requestAuth('verifier', { pseudo: 'Alice', code: dernierCode() })).status).toBe(200);
  });

  it("refuse l'inscription sans configuration Resend et ne réserve aucun pseudo", async () => {
    delete harness.env.RESEND_API_KEY;
    const res = await inscrire();
    expect(res.status).toBe(503);
    expect(harness.comptes.size).toBe(0);
    expect(harness.sentEmails).toHaveLength(0);
  });

  it('refuse une session manuelle tant que le compte est non vérifié', async () => {
    await inscrire();
    const compte = [...harness.comptes.values()][0];
    const token = 'token-manuel';
    harness.sessions.set(token, {
      token,
      pseudo: compte.pseudo,
      cree_le: new Date().toISOString(),
      expire_le: new Date(Date.now() + 60000).toISOString(),
    });
    const request = new Request('https://x.test/api/kv/test', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(await sessionValide(request, harness.env)).toBeNull();
    compte.email_verifie = 1;
    expect(await sessionValide(request, harness.env)).toBe('Alice');
  });

  it('expose le marqueur de reset dans la route de santé', async () => {
    harness.appState.set('reset_generation', 'reset-de-test');
    const url = new URL('https://x.test/api/health');
    const res = await apiRouter(new Request(url), harness.env, url);
    expect(((await res.json()) as { resetGeneration?: string }).resetGeneration).toBe('reset-de-test');
  });
});
