// Tests des routes Amis & Défis (api/amis.ts + api/defis.ts, V2 phase 3) :
// recherche par pseudo, demande d'ami (pseudo ou code ami), auto-acceptation
// réciproque, réponse (destinataire seul), retrait, création de défi entre amis
// (amitié requise, room KV créée, type 'amical' forcé), acceptation/refus/
// annulation et expiration paresseuse (24 h). D1 factice stateful (Map + matching
// SQL) et KV factice, comme les autres tests worker.
/* global Env */
import { describe, expect, it } from 'vitest';
import { apiRouter } from '../../../worker-api.js';
import { normalizePseudo } from '../../../api/pseudo.js';

interface CompteRow {
  pseudo: string;
  pseudo_normalise: string;
  elo: number;
  code_ami: string | null;
}
interface AmiRow {
  id: string;
  demandeur: string;
  destinataire: string;
  statut: string;
  cree_le: string;
  repondu_le: string | null;
}
interface DefiRow {
  id: string;
  de: string;
  vers: string;
  room_id: string;
  theme_id: string | null;
  niveau: string | null;
  mode_questions: string;
  statut: string;
  cree_le: string;
  expire_le: string | null;
}

// D1 factice stateful : sessions (token -> pseudo AFFICHE), comptes (par pseudo
// normalisé), amis, defis. Le matching SQL repose sur les requêtes exactes de
// api/amis.ts et api/defis.ts.
function fakeEnv() {
  const sessions = new Map<string, string>();
  const comptes = new Map<string, CompteRow>();
  const amis: AmiRow[] = [];
  const defis: DefiRow[] = [];
  const kv = new Map<string, string>();

  const db = {
    prepare(sql: string) {
      let params: unknown[] = [];
      const self = {
        bind(...p: unknown[]) {
          params = p;
          return self;
        },
        async first(): Promise<unknown> {
          if (sql.includes('FROM sessions')) {
            const pseudo = sessions.get(String(params[0]));
            return pseudo
              ? { pseudo, expire_le: new Date(Date.now() + 1e9).toISOString() }
              : null;
          }
          if (sql.includes('FROM comptes WHERE pseudo_normalise IN')) return null; // (all)
          if (sql.includes('FROM comptes WHERE pseudo_normalise = ?')) {
            return comptes.get(String(params[0])) ?? null;
          }
          if (sql.includes('FROM comptes WHERE code_ami = ?')) {
            const code = String(params[0]);
            return [...comptes.values()].find((c) => c.code_ami === code) ?? null;
          }
          if (sql.includes("FROM amis WHERE statut = 'accepte'")) {
            const [a, b] = [String(params[0]), String(params[1])];
            return (
              amis.find(
                (r) =>
                  r.statut === 'accepte' &&
                  ((r.demandeur === a && r.destinataire === b) ||
                    (r.demandeur === b && r.destinataire === a))
              ) ?? null
            );
          }
          if (sql.includes('FROM amis WHERE (demandeur = ?')) {
            const [a, b] = [String(params[0]), String(params[1])];
            return (
              amis.find(
                (r) =>
                  (r.demandeur === a && r.destinataire === b) ||
                  (r.demandeur === b && r.destinataire === a)
              ) ?? null
            );
          }
          if (sql.includes('FROM amis WHERE id = ?')) {
            return amis.find((r) => r.id === String(params[0])) ?? null;
          }
          if (sql.includes('FROM defis WHERE id = ?')) {
            return defis.find((r) => r.id === String(params[0])) ?? null;
          }
          return null;
        },
        async all(): Promise<unknown> {
          if (sql.includes('FROM comptes WHERE pseudo_normalise IN')) {
            const rows = params
              .map((p) => comptes.get(String(p)))
              .filter((c): c is CompteRow => !!c);
            return { results: rows, success: true };
          }
          if (sql.includes('FROM amis WHERE demandeur = ? OR destinataire = ?')) {
            const moi = String(params[0]);
            return {
              results: amis.filter((r) => r.demandeur === moi || r.destinataire === moi),
              success: true,
            };
          }
          if (sql.includes('FROM defis WHERE de = ? OR vers = ?')) {
            const moi = String(params[0]);
            return {
              results: defis.filter((r) => r.de === moi || r.vers === moi),
              success: true,
            };
          }
          return { results: [], success: true };
        },
        async run(): Promise<unknown> {
          if (sql.startsWith('UPDATE comptes SET code_ami')) {
            const c = comptes.get(String(params[1]));
            if (c) c.code_ami = String(params[0]);
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO amis')) {
            amis.push({
              id: String(params[0]),
              demandeur: String(params[1]),
              destinataire: String(params[2]),
              statut: 'attente',
              cree_le: String(params[3]),
              repondu_le: null,
            });
            return { success: true };
          }
          if (sql.startsWith("UPDATE amis SET statut = 'accepte'")) {
            const r = amis.find((x) => x.id === String(params[1]));
            if (r) {
              r.statut = 'accepte';
              r.repondu_le = String(params[0]);
            }
            return { success: true };
          }
          if (sql.startsWith("UPDATE amis SET statut = 'attente'")) {
            const r = amis.find((x) => x.id === String(params[3]));
            if (r) {
              r.statut = 'attente';
              r.demandeur = String(params[0]);
              r.destinataire = String(params[1]);
              r.cree_le = String(params[2]);
              r.repondu_le = null;
            }
            return { success: true };
          }
          if (sql.startsWith('UPDATE amis SET statut = ?')) {
            const r = amis.find((x) => x.id === String(params[2]));
            if (r) {
              r.statut = String(params[0]);
              r.repondu_le = String(params[1]);
            }
            return { success: true };
          }
          if (sql.startsWith('DELETE FROM amis')) {
            const i = amis.findIndex((x) => x.id === String(params[0]));
            if (i >= 0) amis.splice(i, 1);
            return { success: true };
          }
          if (sql.startsWith('INSERT INTO defis')) {
            defis.push({
              id: String(params[0]),
              de: String(params[1]),
              vers: String(params[2]),
              room_id: String(params[3]),
              theme_id: (params[4] as string | null) ?? null,
              niveau: (params[5] as string | null) ?? null,
              mode_questions: String(params[6]),
              statut: String(params[7]),
              cree_le: String(params[8]),
              expire_le: String(params[9]),
            });
            return { success: true };
          }
          if (sql.startsWith("UPDATE defis SET statut = 'expire'")) {
            const maintenant = String(params[0]);
            for (const d of defis) {
              if (d.statut === 'en_attente' && d.expire_le && d.expire_le < maintenant) {
                d.statut = 'expire';
              }
            }
            return { success: true };
          }
          if (sql.startsWith('UPDATE defis SET statut = ?')) {
            const r = defis.find((x) => x.id === String(params[1]));
            if (r) r.statut = String(params[0]);
            return { success: true };
          }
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
  } as unknown as Env['ROOMS'];

  const env = {
    DB: db,
    ROOMS: rooms,
    ENVIRONMENT: 'production',
    APP_VERSION: '0.1.0',
    ALLOWED_ORIGINS: '',
  } as unknown as Env;

  // --- Helpers de seed ---
  function ajouterCompte(pseudoAffiche: string, options: { elo?: number; codeAmi?: string | null } = {}): void {
    const normalise = normalizePseudo(pseudoAffiche);
    comptes.set(normalise, {
      pseudo: pseudoAffiche,
      pseudo_normalise: normalise,
      elo: options.elo ?? 1000,
      code_ami: options.codeAmi === undefined ? `VQ-${normalise.slice(0, 6).toUpperCase()}` : options.codeAmi,
    });
  }
  function connecter(pseudoAffiche: string, token: string): void {
    sessions.set(token, pseudoAffiche);
  }

  return { env, kv, amis, defis, comptes, ajouterCompte, connecter };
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

// Deux comptes amis prêts à l'emploi : Alice (tok-alice) et Bob (tok-bob).
function envAvecAmis() {
  const f = fakeEnv();
  f.ajouterCompte('Alice', { codeAmi: 'VQ-AAAA11' });
  f.ajouterCompte('Bob', { codeAmi: 'VQ-BBBB22' });
  f.connecter('Alice', 'tok-alice');
  f.connecter('Bob', 'tok-bob');
  return f;
}

describe('GET /api/amis — liste et fiche moi', () => {
  it('401 sans session', async () => {
    const { env } = fakeEnv();
    expect((await appel(env, '/api/amis')).status).toBe(401);
  });

  it('retourne moi (code ami généré paresseusement) et les listes vides', async () => {
    const f = envAvecAmis();
    f.comptes.get('alice')!.code_ami = null; // compte d'avant la migration
    const r = await appel(f.env, '/api/amis', { token: 'tok-alice' });
    expect(r.status).toBe(200);
    const moi = r.data.moi as Record<string, unknown>;
    expect(moi.pseudoAffiche).toBe('Alice');
    expect(String(moi.codeAmi)).toMatch(/^VQ-[0-9A-F]{6}$/);
    expect(f.comptes.get('alice')!.code_ami).toBe(moi.codeAmi); // persisté
    expect(r.data.amis).toEqual([]);
    expect(r.data.demandesRecues).toEqual([]);
  });

  it('GET /api/amis/moi retourne la fiche du compte', async () => {
    const f = envAvecAmis();
    const r = await appel(f.env, '/api/amis/moi', { token: 'tok-bob' });
    expect(r.status).toBe(200);
    expect((r.data.moi as Record<string, unknown>).codeAmi).toBe('VQ-BBBB22');
  });
});

describe('GET /api/amis/recherche', () => {
  it('trouve un compte et sa relation, 400 pour son propre pseudo', async () => {
    const f = envAvecAmis();
    const inconnu = await appel(f.env, '/api/amis/recherche?pseudo=Inconnu', { token: 'tok-alice' });
    expect(inconnu.data.trouve).toBe(false);
    const trouve = await appel(f.env, '/api/amis/recherche?pseudo=bob', { token: 'tok-alice' });
    expect(trouve.data.trouve).toBe(true);
    expect(trouve.data.pseudo).toBe('Bob');
    expect(trouve.data.relation).toBe('aucune');
    const soi = await appel(f.env, '/api/amis/recherche?pseudo=Alice', { token: 'tok-alice' });
    expect(soi.status).toBe(400);
  });
});

describe('POST /api/amis/demande — cycle complet', () => {
  it('envoie une demande, refusée puis renvoyée, puis acceptée', async () => {
    const f = envAvecAmis();
    // Envoi initial.
    const r1 = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    expect(r1.status).toBe(200);
    expect(r1.data.accepte).toBe(false);
    expect(f.amis).toHaveLength(1);
    expect(f.amis[0].statut).toBe('attente');
    // Doublon : 409.
    const r2 = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    expect(r2.status).toBe(409);
    // Bob refuse.
    const id = f.amis[0].id;
    const r3 = await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id, action: 'refuse' },
    });
    expect(r3.status).toBe(200);
    expect(f.amis[0].statut).toBe('refuse');
    // Alice renvoie : la MÊME ligne redevient une demande en attente.
    const r4 = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    expect(r4.status).toBe(200);
    expect(f.amis).toHaveLength(1);
    expect(f.amis[0].statut).toBe('attente');
    // Bob accepte.
    const r5 = await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id, action: 'accepte' },
    });
    expect(r5.status).toBe(200);
    expect(f.amis[0].statut).toBe('accepte');
    // Déjà amis : 409.
    const r6 = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    expect(r6.status).toBe(409);
    // La liste d'Alice contient Bob en ami.
    const liste = await appel(f.env, '/api/amis', { token: 'tok-alice' });
    expect(liste.data.amis).toHaveLength(1);
    expect((liste.data.amis as Record<string, unknown>[])[0].pseudoAffiche).toBe('Bob');
  });

  it('auto-accepte une demande réciproque en attente', async () => {
    const f = envAvecAmis();
    await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    // Bob « demande » Alice alors que sa demande à lui est en attente chez Alice.
    const r = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-bob',
      body: { pseudo: 'Alice' },
    });
    expect(r.status).toBe(200);
    expect(r.data.accepte).toBe(true);
    expect(f.amis).toHaveLength(1);
    expect(f.amis[0].statut).toBe('accepte');
  });

  it('valide la cible : inconnue (404), soi-même (400), code ami invalide (400)', async () => {
    const f = envAvecAmis();
    const inconnu = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Personne' },
    });
    expect(inconnu.status).toBe(404);
    const soi = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Alice' },
    });
    expect(soi.status).toBe(400);
    const codeInvalide = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { codeAmi: 'XX-1' },
    });
    expect(codeInvalide.status).toBe(400);
    const codeInconnu = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { codeAmi: 'VQ-FFFF00' },
    });
    expect(codeInconnu.status).toBe(404);
  });

  it("ajoute par code ami valide", async () => {
    const f = envAvecAmis();
    const r = await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { codeAmi: 'vq-bbbb22' }, // minuscules acceptées (normalisées)
    });
    expect(r.status).toBe(200);
    expect(f.amis[0].destinataire).toBe('bob');
  });
});

describe('POST /api/amis/reponse — destinataire seul', () => {
  it('interdit au demandeur de répondre (403) et aux ids inconnus (404)', async () => {
    const f = envAvecAmis();
    await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    const id = f.amis[0].id;
    const demandeur = await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-alice',
      body: { id, action: 'accepte' },
    });
    expect(demandeur.status).toBe(403);
    const inconnu = await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id: 'inexistant', action: 'accepte' },
    });
    expect(inconnu.status).toBe(404);
    // Action invalide : 400.
    const invalide = await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id, action: 'peut-etre' },
    });
    expect(invalide.status).toBe(400);
    // Déjà traitée : 409.
    await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id, action: 'refuse' },
    });
    const deja = await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id, action: 'accepte' },
    });
    expect(deja.status).toBe(409);
  });
});

describe('POST /api/amis/retirer', () => {
  it('supprime la paire dans les deux sens, 404 sans relation', async () => {
    const f = envAvecAmis();
    await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id: f.amis[0].id, action: 'accepte' },
    });
    const r = await appel(f.env, '/api/amis/retirer', {
      method: 'POST',
      token: 'tok-bob',
      body: { pseudo: 'Alice' },
    });
    expect(r.status).toBe(200);
    expect(f.amis).toHaveLength(0);
    const sans = await appel(f.env, '/api/amis/retirer', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    expect(sans.status).toBe(404);
  });
});

describe('POST /api/defis — création entre amis', () => {
  it('403 sans amitié acceptée, 400 soi-même ou pseudo manquant', async () => {
    const f = envAvecAmis();
    const pasAmis = await appel(f.env, '/api/defis', {
      method: 'POST',
      token: 'tok-alice',
      body: { ami: 'Bob' },
    });
    expect(pasAmis.status).toBe(403);
    // Alice et Bob deviennent amis.
    await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id: f.amis[0].id, action: 'accepte' },
    });
    const soi = await appel(f.env, '/api/defis', {
      method: 'POST',
      token: 'tok-alice',
      body: { ami: 'Alice' },
    });
    expect(soi.status).toBe(400);
    const vide = await appel(f.env, '/api/defis', {
      method: 'POST',
      token: 'tok-alice',
      body: {},
    });
    expect(vide.status).toBe(400);
  });

  it('crée la room KV (type amical forcé) et la ligne de défi (expire à 24 h)', async () => {
    const f = envAvecAmis();
    await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id: f.amis[0].id, action: 'accepte' },
    });
    const r = await appel(f.env, '/api/defis', {
      method: 'POST',
      token: 'tok-alice',
      body: { ami: 'Bob', modeQuestions: 'theme', themeId: 'histoire', niveau: 'dur' },
    });
    expect(r.status).toBe(200);
    const roomId = String(r.data.roomId);
    // Room KV créée avec la config validée ET le type forcé 'amical' (hors ELO).
    const room = JSON.parse(f.kv.get(`room:${roomId}`) || '{}');
    expect(room.createur).toBe('Alice');
    expect(room.config.type).toBe('amical');
    expect(room.config.themeId).toBe('histoire');
    expect(room.config.niveau).toBe('dur');
    // Ligne de défi en attente, expiration ~24 h.
    expect(f.defis).toHaveLength(1);
    const d = f.defis[0];
    expect(d.statut).toBe('en_attente');
    expect(d.de).toBe('alice');
    expect(d.vers).toBe('bob');
    const delaiMs = new Date(d.expire_le!).getTime() - new Date(d.cree_le).getTime();
    expect(delaiMs).toBeGreaterThan(23 * 3600 * 1000);
    expect(delaiMs).toBeLessThanOrEqual(24 * 3600 * 1000);
    // Config invalide : thème requis en mode theme.
    const invalide = await appel(f.env, '/api/defis', {
      method: 'POST',
      token: 'tok-alice',
      body: { ami: 'Bob', modeQuestions: 'theme' },
    });
    expect(invalide.status).toBe(400);
  });
});

describe('GET /api/defis et actions sur un défi', () => {
  // Alice et Bob amis + un défi d'Alice vers Bob.
  async function envAvecDefi() {
    const f = envAvecAmis();
    f.ajouterCompte('Cara', { codeAmi: 'VQ-CCCC33' });
    f.connecter('Cara', 'tok-cara');
    await appel(f.env, '/api/amis/demande', {
      method: 'POST',
      token: 'tok-alice',
      body: { pseudo: 'Bob' },
    });
    await appel(f.env, '/api/amis/reponse', {
      method: 'POST',
      token: 'tok-bob',
      body: { id: f.amis[0].id, action: 'accepte' },
    });
    const r = await appel(f.env, '/api/defis', {
      method: 'POST',
      token: 'tok-alice',
      body: { ami: 'Bob' },
    });
    return { ...f, defiId: String(r.data.id), roomId: String(r.data.roomId) };
  }

  it('liste reçus pour le destinataire, envoyés pour le créateur', async () => {
    const f = await envAvecDefi();
    const bob = await appel(f.env, '/api/defis', { token: 'tok-bob' });
    expect(bob.data.recus).toHaveLength(1);
    expect((bob.data.recus as Record<string, unknown>[])[0].autreAffiche).toBe('Alice');
    const alice = await appel(f.env, '/api/defis', { token: 'tok-alice' });
    expect(alice.data.envoyes).toHaveLength(1);
    expect(alice.data.recus).toHaveLength(0);
  });

  it('GET /api/defis/:id réservé aux participants (403 pour un tiers)', async () => {
    const f = await envAvecDefi();
    const ok = await appel(f.env, `/api/defis/${f.defiId}`, { token: 'tok-bob' });
    expect(ok.status).toBe(200);
    expect((ok.data.defi as Record<string, unknown>).statut).toBe('en_attente');
    const tiers = await appel(f.env, `/api/defis/${f.defiId}`, { token: 'tok-cara' });
    expect(tiers.status).toBe(403);
  });

  it('accepter : destinataire seul, renvoie le roomId, 409 si déjà traité', async () => {
    const f = await envAvecDefi();
    const createur = await appel(f.env, `/api/defis/${f.defiId}/accepter`, {
      method: 'POST',
      token: 'tok-alice',
    });
    expect(createur.status).toBe(403);
    const tiers = await appel(f.env, `/api/defis/${f.defiId}/accepter`, {
      method: 'POST',
      token: 'tok-cara',
    });
    expect(tiers.status).toBe(403);
    const ok = await appel(f.env, `/api/defis/${f.defiId}/accepter`, {
      method: 'POST',
      token: 'tok-bob',
    });
    expect(ok.status).toBe(200);
    expect(ok.data.statut).toBe('accepte');
    expect(ok.data.roomId).toBe(f.roomId);
    const deja = await appel(f.env, `/api/defis/${f.defiId}/accepter`, {
      method: 'POST',
      token: 'tok-bob',
    });
    expect(deja.status).toBe(409);
  });

  it('refuser (destinataire) et annuler (créateur seul)', async () => {
    const f = await envAvecDefi();
    const annuleParDestinataire = await appel(f.env, `/api/defis/${f.defiId}/annuler`, {
      method: 'POST',
      token: 'tok-bob',
    });
    expect(annuleParDestinataire.status).toBe(403);
    const refuse = await appel(f.env, `/api/defis/${f.defiId}/refuser`, {
      method: 'POST',
      token: 'tok-bob',
    });
    expect(refuse.status).toBe(200);
    expect(f.defis[0].statut).toBe('refuse');

    // Second défi : annulation par le créateur.
    const r2 = await appel(f.env, '/api/defis', {
      method: 'POST',
      token: 'tok-alice',
      body: { ami: 'Bob' },
    });
    const annule = await appel(f.env, `/api/defis/${String(r2.data.id)}/annuler`, {
      method: 'POST',
      token: 'tok-alice',
    });
    expect(annule.status).toBe(200);
    expect(f.defis[1].statut).toBe('annule');
  });

  it('expiration paresseuse : un défi de plus de 24 h passe à expire et ne peut plus être accepté', async () => {
    const f = await envAvecDefi();
    // Vieillit le défi de 25 h.
    const vieux = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    f.defis[0].cree_le = vieux;
    f.defis[0].expire_le = new Date(new Date(vieux).getTime() + 24 * 3600 * 1000).toISOString();
    const liste = await appel(f.env, '/api/defis', { token: 'tok-bob' });
    expect(liste.data.recus).toHaveLength(0); // plus reçu (expiré)
    expect(f.defis[0].statut).toBe('expire');
    const accepter = await appel(f.env, `/api/defis/${f.defiId}/accepter`, {
      method: 'POST',
      token: 'tok-bob',
    });
    expect(accepter.status).toBe(409);
  });
});
