// Tests des routes historique & classement ELO (api/duels.ts, V2 phase 4) :
// mes duels (résumés orientés « vu par moi », SANS le détail), détail complet
// réservé aux participants, V/D/égalités contre un ami (amitié acceptée
// requise), classement ELO global et filtré « mes amis ». D1 factice stateful
// (même pattern que api-amis-defis.test.ts).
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
interface DuelRow {
  id: string;
  type: string;
  format: string;
  theme_id: string | null;
  niveau: string | null;
  seed: string | null;
  statut: string;
  joueur_a: string;
  joueur_b: string;
  score_a: number;
  score_b: number;
  vainqueur: string | null;
  detail: string | null;
  elo_delta_a: number | null;
  elo_delta_b: number | null;
  cree_le: string;
  termine_le: string | null;
}

function fakeEnv() {
  const sessions = new Map<string, string>();
  const comptes = new Map<string, CompteRow>();
  const amis: AmiRow[] = [];
  const duels: DuelRow[] = [];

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
          if (sql.includes('FROM duels WHERE id = ?')) {
            return duels.find((d) => d.id === String(params[0])) ?? null;
          }
          return null;
        },
        async all(): Promise<unknown> {
          if (sql.includes('FROM comptes WHERE pseudo_normalise IN')) {
            const rows = params
              .map((p) => comptes.get(String(p)))
              .filter((c): c is CompteRow => !!c)
              .map((c) => ({ pseudo_normalise: c.pseudo_normalise, pseudo: c.pseudo }));
            return { results: rows, success: true };
          }
          if (sql.includes('FROM duels WHERE joueur_a = ? OR joueur_b = ?')) {
            const moi = String(params[0]);
            return {
              results: duels.filter((d) => d.joueur_a === moi || d.joueur_b === moi),
              success: true,
            };
          }
          if (sql.includes('FROM duels WHERE (joueur_a = ? AND joueur_b = ?)')) {
            const [a, b] = [String(params[0]), String(params[1])];
            return {
              results: duels.filter(
                (d) =>
                  (d.joueur_a === a && d.joueur_b === b) ||
                  (d.joueur_a === b && d.joueur_b === a)
              ),
              success: true,
            };
          }
          if (sql.includes('FROM comptes WHERE pseudo_normalise = ? OR pseudo_normalise IN')) {
            // classement ELO ?amis=1 : moi + amis acceptés
            const moi = String(params[0]);
            const amisAcceptes = new Set<string>([moi]);
            for (const r of amis) {
              if (r.statut !== 'accepte') continue;
              if (r.demandeur === moi) amisAcceptes.add(r.destinataire);
              if (r.destinataire === moi) amisAcceptes.add(r.demandeur);
            }
            const rows = [...comptes.values()]
              .filter((c) => amisAcceptes.has(c.pseudo_normalise))
              .map((c) => ({
                pseudo_normalise: c.pseudo_normalise,
                pseudo: c.pseudo,
                elo: c.elo,
              }));
            return { results: rows, success: true };
          }
          if (sql.includes('FROM comptes ORDER BY elo DESC')) {
            const rows = [...comptes.values()]
              .map((c) => ({
                pseudo_normalise: c.pseudo_normalise,
                pseudo: c.pseudo,
                elo: c.elo,
              }))
              .sort((x, y) => y.elo - x.elo || x.pseudo_normalise.localeCompare(y.pseudo_normalise));
            return { results: rows, success: true };
          }
          return { results: [], success: true };
        },
        async run(): Promise<unknown> {
          return { success: true };
        },
      };
      return self;
    },
  } as unknown as Env['DB'];

  const env = {
    DB: db,
    ENVIRONMENT: 'production',
    APP_VERSION: '0.1.0',
    ALLOWED_ORIGINS: '',
  } as unknown as Env;

  function ajouterCompte(pseudoAffiche: string, elo = 1000): void {
    const normalise = normalizePseudo(pseudoAffiche);
    comptes.set(normalise, {
      pseudo: pseudoAffiche,
      pseudo_normalise: normalise,
      elo,
      code_ami: `VQ-${normalise.slice(0, 6).toUpperCase()}`,
    });
  }
  function connecter(pseudoAffiche: string, token: string): void {
    sessions.set(token, pseudoAffiche);
  }
  function ajouterAmi(a: string, b: string, statut = 'accepte'): void {
    amis.push({
      id: `ami-${a}-${b}`,
      demandeur: normalizePseudo(a),
      destinataire: normalizePseudo(b),
      statut,
      cree_le: new Date().toISOString(),
      repondu_le: null,
    });
  }
  function ajouterDuel(partiel: Partial<DuelRow> & { id: string; joueur_a: string; joueur_b: string }): void {
    duels.push({
      type: 'amical',
      format: 'simultane',
      theme_id: null,
      niveau: null,
      seed: 'seed',
      statut: 'termine',
      score_a: 0,
      score_b: 0,
      vainqueur: null,
      detail: null,
      elo_delta_a: null,
      elo_delta_b: null,
      cree_le: new Date().toISOString(),
      termine_le: new Date().toISOString(),
      ...partiel,
      joueur_a: normalizePseudo(partiel.joueur_a),
      joueur_b: normalizePseudo(partiel.joueur_b),
    });
  }

  return { env, duels, ajouterCompte, connecter, ajouterAmi, ajouterDuel };
}

async function appel(
  env: Env,
  chemin: string,
  init?: { method?: string; token?: string | null }
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (init?.token) headers['Authorization'] = `Bearer ${init.token}`;
  const req = new Request(`https://voltquiz.test${chemin}`, {
    method: init?.method ?? 'GET',
    headers,
  });
  const res = await apiRouter(req, env, new URL(req.url));
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

function envPeuple() {
  const f = fakeEnv();
  f.ajouterCompte('Alice', 1050);
  f.ajouterCompte('Bob', 980);
  f.ajouterCompte('Cara', 1200);
  f.connecter('Alice', 'tok-alice');
  f.connecter('Bob', 'tok-bob');
  f.connecter('Cara', 'tok-cara');
  return f;
}

describe('GET /api/duels — mes duels, résumés orientés', () => {
  it('401 sans session', async () => {
    const { env } = fakeEnv();
    expect((await appel(env, '/api/duels')).status).toBe(401);
  });

  it('résume les duels vus par moi (adversaire, scores, résultat) SANS le détail', async () => {
    const f = envPeuple();
    // Duel 1 : Alice (joueur_a) bat Bob.
    f.ajouterDuel({
      id: 'd1',
      joueur_a: 'Alice',
      joueur_b: 'Bob',
      score_a: 120,
      score_b: 80,
      vainqueur: 'alice',
      detail: '{"questions":[],"joueurs":[]}',
    });
    // Duel 2 : Bob (joueur_a) bat Alice — les scores doivent s'INVERSER pour Alice.
    f.ajouterDuel({
      id: 'd2',
      joueur_a: 'Bob',
      joueur_b: 'Alice',
      score_a: 200,
      score_b: 90,
      vainqueur: 'bob',
    });
    // Duel 3 : égalité.
    f.ajouterDuel({ id: 'd3', joueur_a: 'Alice', joueur_b: 'Bob', vainqueur: 'egalite' });
    // Duel 4 : classé avec deltas ELO.
    f.ajouterDuel({
      id: 'd4',
      joueur_a: 'Cara',
      joueur_b: 'Alice',
      type: 'classe',
      vainqueur: 'alice',
      elo_delta_a: -16,
      elo_delta_b: 16,
    });
    // Duel 5 : en cours (pas terminé).
    f.ajouterDuel({ id: 'd5', joueur_a: 'Alice', joueur_b: 'Bob', statut: 'en_cours', vainqueur: null, termine_le: null });

    const r = await appel(f.env, '/api/duels', { token: 'tok-alice' });
    expect(r.status).toBe(200);
    const duels = r.data.duels as Record<string, unknown>[];
    expect(duels).toHaveLength(5);
    const d1 = duels.find((d) => d.id === 'd1')!;
    expect(d1.adversaireAffiche).toBe('Bob');
    expect(d1.scoreMoi).toBe(120);
    expect(d1.scoreAdversaire).toBe(80);
    expect(d1.resultat).toBe('victoire');
    expect(d1).not.toHaveProperty('detail'); // résumé SANS le détail JSON
    const d2 = duels.find((d) => d.id === 'd2')!;
    expect(d2.scoreMoi).toBe(90); // inversé : Alice était joueur_b
    expect(d2.scoreAdversaire).toBe(200);
    expect(d2.resultat).toBe('defaite');
    expect(duels.find((d) => d.id === 'd3')!.resultat).toBe('egalite');
    const d4 = duels.find((d) => d.id === 'd4')!;
    expect(d4.eloDelta).toBe(16); // delta d'Alice (joueur_b)
    expect(d4.adversaireAffiche).toBe('Cara');
    expect(duels.find((d) => d.id === 'd5')!.resultat).toBe('en_cours');
    // Bob ne voit que SES duels (4 : d1, d2, d3, d5).
    const rBob = await appel(f.env, '/api/duels', { token: 'tok-bob' });
    expect(rBob.data.duels).toHaveLength(4);
  });
});

describe('GET /api/duels/<id> — détail réservé aux participants', () => {
  it('404 inconnu, 403 pour un tiers, détail parsé pour un participant', async () => {
    const f = envPeuple();
    const detail = {
      questions: [{ q: 'Q1 ?', niveau: 'facile', bonne: 1 }],
      joueurs: [
        { pseudo: 'alice', pseudoAffiche: 'Alice', score: 20, bonnes: 1, reponses: [{ choix: 1, correct: true, points: 20, tempsMs: 3000 }] },
        { pseudo: 'bob', pseudoAffiche: 'Bob', score: 0, bonnes: 0, reponses: [{ choix: 0, correct: false, points: 0, tempsMs: 5000 }] },
      ],
    };
    f.ajouterDuel({
      id: 'd1',
      joueur_a: 'Alice',
      joueur_b: 'Bob',
      vainqueur: 'alice',
      detail: JSON.stringify(detail),
    });
    expect((await appel(f.env, '/api/duels/inexistant', { token: 'tok-alice' })).status).toBe(404);
    expect((await appel(f.env, '/api/duels/d1', { token: 'tok-cara' })).status).toBe(403);
    const r = await appel(f.env, '/api/duels/d1', { token: 'tok-bob' });
    expect(r.status).toBe(200);
    const d = r.data.detail as { questions: unknown[]; joueurs: unknown[] };
    expect(d.questions).toHaveLength(1);
    expect(d.joueurs).toHaveLength(2);
  });
});

describe('GET /api/duels/amis/<pseudo> — V/D contre un ami', () => {
  it('403 sans amitié acceptée, stats V/D/E et liste sinon', async () => {
    const f = envPeuple();
    // Pas amis : 403.
    expect(
      (await appel(f.env, '/api/duels/amis/Bob', { token: 'tok-alice' })).status
    ).toBe(403);
    f.ajouterAmi('Alice', 'Bob');
    f.ajouterDuel({ id: 'd1', joueur_a: 'Alice', joueur_b: 'Bob', vainqueur: 'alice' });
    f.ajouterDuel({ id: 'd2', joueur_a: 'Bob', joueur_b: 'Alice', vainqueur: 'bob' });
    f.ajouterDuel({ id: 'd3', joueur_a: 'Alice', joueur_b: 'Bob', vainqueur: 'egalite' });
    f.ajouterDuel({ id: 'd4', joueur_a: 'Alice', joueur_b: 'Bob', statut: 'en_cours', vainqueur: null });
    // Un duel contre Cara ne doit pas compter.
    f.ajouterDuel({ id: 'd5', joueur_a: 'Alice', joueur_b: 'Cara', vainqueur: 'alice' });

    const r = await appel(f.env, '/api/duels/amis/Bob', { token: 'tok-alice' });
    expect(r.status).toBe(200);
    expect(r.data.stats).toEqual({ victoires: 1, defaites: 1, egalites: 1, total: 3 });
    expect(r.data.duels).toHaveLength(4); // d4 en cours inclus dans la liste
    expect((r.data.ami as Record<string, unknown>).pseudoAffiche).toBe('Bob');
  });

  it("le segment 'amis' n'est pas pris pour un id de duel", async () => {
    const f = envPeuple();
    f.ajouterAmi('Alice', 'Bob');
    // /api/duels/amis/Bob doit router vers duelsContreAmi, pas detailDuel('amis').
    const r = await appel(f.env, '/api/duels/amis/Bob', { token: 'tok-alice' });
    expect(r.status).toBe(200);
    expect(r.data).toHaveProperty('stats');
  });
});

describe('GET /api/classement-elo', () => {
  it('global : tri ELO décroissant, rangs et drapeau « moi »', async () => {
    const f = envPeuple();
    const r = await appel(f.env, '/api/classement-elo', { token: 'tok-alice' });
    expect(r.status).toBe(200);
    const rows = r.data.rows as Record<string, unknown>[];
    expect(rows.map((x) => x.pseudoAffiche)).toEqual(['Cara', 'Alice', 'Bob']);
    expect(rows[0].rang).toBe(1);
    expect(rows[1].moi).toBe(true); // Alice
    expect(rows[0].moi).toBe(false);
  });

  it('?amis=1 : moi + amis acceptés uniquement', async () => {
    const f = envPeuple();
    f.ajouterAmi('Alice', 'Bob');
    // Cara n'est pas amie avec Alice : exclue du filtre.
    const r = await appel(f.env, '/api/classement-elo?amis=1', { token: 'tok-alice' });
    expect(r.status).toBe(200);
    const rows = r.data.rows as Record<string, unknown>[];
    expect(rows.map((x) => x.pseudoAffiche).sort()).toEqual(['Alice', 'Bob']);
    expect(r.data.entreAmis).toBe(true);
  });

  it('401 sans session', async () => {
    const { env } = fakeEnv();
    expect((await appel(env, '/api/classement-elo')).status).toBe(401);
  });
});
