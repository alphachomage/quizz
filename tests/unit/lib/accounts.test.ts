// Tests des comptes (src/lib/accounts.ts + src/lib/moderation.ts) :
// - mode 'd1' : inscription en attente, vérification du code puis connexion ;
// - mode 'local' : création et connexion de compte refusées, invité conservé.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizePseudo, isValidPseudo, trouverTermeBloque } from '@/lib/moderation.js';

// Réponse fetch minimale conforme à ce que lit appel() (src/lib/api.ts).
function reponse(ok: boolean, data: unknown, status = ok ? 200 : 500): Response {
  return { ok, status, json: async () => data } as unknown as Response;
}

// "Serveur" factice : le mot de passe attendu est 'secret123' et le code '123456'.
// Le vrai PBKDF2 et l'envoi Resend sont couverts côté worker, hors périmètre ici.
let comptesServeur: Map<string, { pseudo: string; email: string; verifie: boolean }>;
let fetchMock: ReturnType<typeof vi.fn>;
let fetchEnPanne = false;

// Importe accounts.ts à neuf avec le mode de stockage voulu (STORAGE_MODE est lu
// au chargement du module via ?stockage=local).
async function importAccounts(mode: 'd1' | 'local') {
  window.history.replaceState(null, '', mode === 'local' ? '/?stockage=local' : '/');
  vi.resetModules();
  return import('@/lib/accounts.js');
}

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  comptesServeur = new Map();
  fetchEnPanne = false;
  fetchMock = vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    if (fetchEnPanne) throw new TypeError('fetch failed');
    const url = String(input);
    if (url.startsWith('/api/auth/inscription')) {
      const body = JSON.parse(String(init?.body)) as { pseudo: string; email: string; password: string };
      const n = body.pseudo.toLowerCase();
      if (comptesServeur.has(n)) {
        return reponse(false, { ok: false, error: 'Ce pseudo est déjà pris.' }, 409);
      }
      comptesServeur.set(n, { pseudo: body.pseudo, email: body.email, verifie: false });
      return reponse(true, { ok: true, pseudo: body.pseudo, verificationRequired: true });
    }
    if (url.startsWith('/api/auth/verifier')) {
      const body = JSON.parse(String(init?.body)) as { pseudo: string; code: string };
      const c = comptesServeur.get(body.pseudo.toLowerCase());
      if (!c || c.verifie) {
        return reponse(false, { ok: false, error: 'Code invalide ou compte introuvable.' }, 400);
      }
      if (body.code !== '123456') {
        return reponse(false, { ok: false, error: 'Code incorrect.' }, 401);
      }
      c.verifie = true;
      return reponse(true, {
        ok: true,
        pseudo: c.pseudo,
        email: c.email,
        token: 'tok-verification',
      });
    }
    if (url.startsWith('/api/auth/renvoyer')) return reponse(true, { ok: true });
    if (url.startsWith('/api/auth/connexion')) {
      const body = JSON.parse(String(init?.body)) as { pseudo: string; password: string };
      const c = comptesServeur.get(body.pseudo.toLowerCase());
      if (!c) return reponse(false, { ok: false, error: 'Aucun compte avec ce pseudo.' }, 404);
      if (body.password !== 'secret123') {
        return reponse(false, { ok: false, error: 'Mot de passe incorrect.' }, 401);
      }
      if (!c.verifie) {
        return reponse(
          false,
          {
            ok: false,
            error: 'Valide ton adresse e-mail avec le code reçu avant de te connecter.',
            verificationRequired: true,
            pseudo: c.pseudo,
          },
          403
        );
      }
      return reponse(true, { ok: true, pseudo: c.pseudo, token: 'tok-connexion' });
    }
    // /api/kv/* (push du stockage) et autres routes : succès générique.
    return reponse(true, { ok: true });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('modération des pseudos', () => {
  // pseudoValide renvoie null si OK, sinon le message d'erreur.
  it('accepte un pseudo correct', () => {
    expect(isValidPseudo('Joris')).toBeNull();
    expect(isValidPseudo('Cassandra')).toBeNull(); // pas de faux positif
  });
  it('rejette les termes bloqués, y compris en leetspeak', () => {
    expect(isValidPseudo('nazi')).toBeTruthy();
    expect(isValidPseudo('n4z1')).toBeTruthy(); // leetspeak décodé
    expect(trouverTermeBloque('n4z1')).toBeTruthy();
  });
  it('normalise le pseudo pour la comparaison', () => {
    expect(normalizePseudo('  N4z1 ')).toBe('nazi');
  });
  it('rejette les termes transphobes et anti-LGBTQ+', () => {
    expect(isValidPseudo('tr4nny')).toBeTruthy(); // leetspeak
    expect(isValidPseudo('shemale')).toBeTruthy();
    expect(isValidPseudo('transphobe')).toBeTruthy();
    expect(isValidPseudo('travelo')).toBeTruthy();
    expect(isValidPseudo('groomer')).toBeTruthy();
    expect(isValidPseudo('agendalgbt')).toBeTruthy();
    expect(isValidPseudo('ideologiedegenre')).toBeTruthy();
    expect(isValidPseudo('lesbophobe')).toBeTruthy();
    expect(isValidPseudo('biphobie')).toBeTruthy();
    // catégorie remontée
    const t = trouverTermeBloque('transphobe');
    expect(t?.categorie).toBe('transphobie');
  });
  it('ne bloque pas les faux positifs (travail, travesti légitime hors contexte haineux)', () => {
    expect(isValidPseudo('travail')).toBeNull(); // contient "trav" mais pas en exact
    expect(isValidPseudo('Cassandra')).toBeNull();
    expect(isValidPseudo('Thomas')).toBeNull();
  });
  it('bloque "trav" uniquement en égalité exacte', () => {
    expect(isValidPseudo('trav')).toBeTruthy();
    expect(isValidPseudo('travailleur')).toBeNull();
  });
});

describe('comptes en mode d1 (serveur, défaut)', () => {
  it("inscrit en attente sans session, puis crée le cache seulement après le bon code", async () => {
    const accounts = await importAccounts('d1');
    const res = await accounts.createAccount({
      pseudo: 'testeur',
      email: 't@example.com',
      password: 'secret123',
    });
    expect(res).toMatchObject({ ok: true, pseudo: 'testeur', verificationRequired: true });
    expect(accounts.currentSession()).toBe(null);
    expect(accounts.loadAccounts()).toHaveLength(0);
    expect(window.localStorage.getItem('voltquiz_token_local')).toBe(null);

    expect((await accounts.verifyAccount('testeur', '000000')).ok).toBe(false);
    expect(accounts.currentSession()).toBe(null);
    const verified = await accounts.verifyAccount('testeur', '123456');
    expect(verified).toMatchObject({ ok: true, pseudo: 'testeur' });
    const cache = accounts.loadAccounts().find((c) => c.pseudo === 'testeur');
    expect(cache).toBeTruthy();
    expect(cache!.hash).toBeUndefined();
    expect(cache!.sel).toBeUndefined();
    expect(JSON.stringify(accounts.loadAccounts())).not.toContain('secret123');
    expect(accounts.currentSession()!.pseudo).toBe('testeur');
    expect(window.localStorage.getItem('voltquiz_token_local')).toBe('tok-verification');
  });

  it('refuse un pseudo déjà pris (409 serveur) et propage le message', async () => {
    const accounts = await importAccounts('d1');
    await accounts.createAccount({ pseudo: 'testeur', email: 't@example.com', password: 'secret123' });
    const res = await accounts.createAccount({
      pseudo: 'testeur',
      email: 'autre@example.com',
      password: 'secret123',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('déjà pris');
  });

  it('serveur injoignable -> erreur claire (pas de crash)', async () => {
    const accounts = await importAccounts('d1');
    fetchEnPanne = true;
    const res = await accounts.createAccount({
      pseudo: 'testeur',
      email: 't@example.com',
      password: 'secret123',
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('injoignable');
  });

  it('demande le code à la connexion tant que le compte n’est pas vérifié', async () => {
    const accounts = await importAccounts('d1');
    await accounts.createAccount({ pseudo: 'testeur', email: 't@example.com', password: 'secret123' });
    const pending = await accounts.connect('testeur', 'secret123');
    expect(pending.ok).toBe(false);
    expect(pending.verificationRequired).toBe(true);
    expect(accounts.currentSession()).toBe(null);

    await accounts.verifyAccount('testeur', '123456');
    expect((await accounts.connect('testeur', 'mauvais')).ok).toBe(false);
    const res = await accounts.connect('testeur', 'secret123');
    expect(res.ok).toBe(true);
    expect(accounts.currentSession()!.pseudo).toBe('testeur');
    expect(window.localStorage.getItem('voltquiz_token_local')).toBe('tok-connexion');
    accounts.disconnect();
    expect(accounts.currentSession()).toBe(null);
    expect(window.localStorage.getItem('voltquiz_token_local')).toBe(null);
  });

  it('permet de demander un nouveau code', async () => {
    const accounts = await importAccounts('d1');
    await accounts.createAccount({ pseudo: 'testeur', email: 't@example.com', password: 'secret123' });
    expect((await accounts.resendVerification('testeur')).ok).toBe(true);
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/auth/renvoyer'))).toBe(true);
  });
});

describe('comptes en mode local (?stockage=local, hors-ligne)', () => {
  it('refuse la création et la connexion sans appel serveur ni hash local', async () => {
    const accounts = await importAccounts('local');
    const created = await accounts.createAccount({
      pseudo: 'testeur',
      email: 't@example.com',
      password: 'secret123',
    });
    expect(created.ok).toBe(false);
    if (!created.ok) expect(created.error).toContain('hors ligne');
    expect((await accounts.connect('testeur', 'secret123')).ok).toBe(false);
    expect(accounts.loadAccounts()).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/auth/'))).toBe(false);
  });

  it('ignore une ancienne session de compte local mais conserve le mode invité', async () => {
    window.localStorage.setItem('voltquiz_session', JSON.stringify({ pseudo: 'ancien', avatar: null }));
    const accounts = await importAccounts('local');
    expect(accounts.currentSession()).toBe(null);
    const pseudo = accounts.startGuest();
    expect(accounts.currentSession()).toEqual({ pseudo, guest: true, avatar: null });
    expect(accounts.isGuest()).toBe(true);
  });
});

describe('mode invité (identique dans les deux modes)', () => {
  it('session jetable, pseudo auto, isGuest à true', async () => {
    const accounts = await importAccounts('d1');
    const pseudo = accounts.startGuest();
    expect(pseudo).toMatch(/^user-[a-z2-9]{7}$/);
    expect(accounts.currentSession()).toEqual({
      pseudo,
      guest: true,
      avatar: null,
    });
    expect(accounts.isGuest()).toBe(true);
  });
});
