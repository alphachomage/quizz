/* global Env */
// api/duels.ts — historique des duels en ligne (V2 phase 4) : lecture de la
// table `duels` (écrite par le Durable Object DuelRoom) + classement ELO.
// Routes : GET /api/duels (mes duels, résumé SANS le détail JSON),
// GET /api/duels/<id> (détail complet question par question, participants seuls),
// GET /api/duels/amis/<pseudo> (V/D/égalités + duels contre cet ami, amitié
// acceptée requise), GET /api/classement-elo (?amis=1 : moi + mes amis).
// Session requise partout ; pseudos NORMALISÉS (jointures comptes/amis).
import { json, jsonError } from './http.js';
import { exigerSession } from './session.js';
import { normalizePseudo } from './pseudo.js';

interface LigneDuel {
  id: string;
  type: string;
  format: string;
  theme_id: string | null;
  niveau: string | null;
  seed: string | null;
  statut: string; // 'en_cours' | 'termine' | 'abandonne'
  joueur_a: string;
  joueur_b: string;
  score_a: number;
  score_b: number;
  vainqueur: string | null; // pseudo normalisé, 'egalite' ou NULL (double abandon)
  detail: string | null; // JSON DetailDuel (duel-types.ts)
  elo_delta_a: number | null;
  elo_delta_b: number | null;
  cree_le: string;
  termine_le: string | null;
}

/** Noms d'affichage des comptes (pseudo normalisé -> pseudo affiché). */
async function nomsAffiches(env: Env, normalises: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const uniques = [...new Set(normalises)];
  if (uniques.length === 0) return map;
  const placeholders = uniques.map(() => '?').join(',');
  const res = await env.DB.prepare(
    `SELECT pseudo_normalise, pseudo FROM comptes WHERE pseudo_normalise IN (${placeholders})`
  )
    .bind(...uniques)
    .all<{ pseudo_normalise: string; pseudo: string }>();
  for (const c of res.results || []) map.set(c.pseudo_normalise, c.pseudo);
  return map;
}

/** Résumé d'un duel VU PAR `moi` (adversaire, scores inversés si besoin). */
function resumeDuel(l: LigneDuel, moi: string, noms: Map<string, string>) {
  const jeSuisA = l.joueur_a === moi;
  const adversaire = jeSuisA ? l.joueur_b : l.joueur_a;
  const scoreMoi = jeSuisA ? l.score_a : l.score_b;
  const scoreAdversaire = jeSuisA ? l.score_b : l.score_a;
  let resultat = 'en_cours';
  if (l.statut === 'abandonne') resultat = 'annule';
  else if (l.statut === 'termine') {
    if (l.vainqueur === moi) resultat = 'victoire';
    else if (l.vainqueur === 'egalite') resultat = 'egalite';
    else if (l.vainqueur === null) resultat = 'annule'; // double abandon
    else resultat = 'defaite';
  }
  const eloDelta =
    l.type === 'classe' ? (jeSuisA ? l.elo_delta_a : l.elo_delta_b) : null;
  return {
    id: l.id,
    type: l.type,
    themeId: l.theme_id,
    niveau: l.niveau,
    statut: l.statut,
    adversaire,
    adversaireAffiche: noms.get(adversaire) || adversaire,
    scoreMoi,
    scoreAdversaire,
    resultat,
    eloDelta: eloDelta ?? null,
    creeLe: l.cree_le,
    termineLe: l.termine_le,
  };
}

// GET /api/duels — mes duels (plus récents d'abord), résumés sans le détail.
async function mesDuels(env: Env, moi: string): Promise<Response> {
  const res = await env.DB.prepare(
    'SELECT * FROM duels WHERE joueur_a = ? OR joueur_b = ? ORDER BY cree_le DESC LIMIT 50'
  )
    .bind(moi, moi)
    .all<LigneDuel>();
  const lignes = res.results || [];
  const noms = await nomsAffiches(
    env,
    lignes.flatMap((l) => [l.joueur_a, l.joueur_b])
  );
  return json({ ok: true, duels: lignes.map((l) => resumeDuel(l, moi, noms)) });
}

// GET /api/duels/<id> — détail complet, participants seuls.
async function detailDuel(env: Env, moi: string, id: string): Promise<Response> {
  const l = await env.DB.prepare('SELECT * FROM duels WHERE id = ?')
    .bind(id)
    .first<LigneDuel>();
  if (!l) return jsonError('Duel introuvable.', 404);
  if (l.joueur_a !== moi && l.joueur_b !== moi) {
    return jsonError('Tu n’es pas participant à ce duel.', 403);
  }
  const noms = await nomsAffiches(env, [l.joueur_a, l.joueur_b]);
  let detail: unknown = null;
  if (l.detail) {
    try {
      detail = JSON.parse(l.detail);
    } catch {
      detail = null; // détail illisible : on renvoie le résumé seul
    }
  }
  return json({ ok: true, duel: resumeDuel(l, moi, noms), detail });
}

// GET /api/duels/amis/<pseudo> — V/D/égalités + duels contre cet ami.
// Amitié ACCEPTÉE requise (l'historique entre amis est une feature « amis »).
async function duelsContreAmi(env: Env, moi: string, pseudoBrut: string): Promise<Response> {
  const ami = normalizePseudo(pseudoBrut);
  if (!ami) return jsonError('Pseudo requis.', 400);
  const amitie = await env.DB.prepare(
    "SELECT id FROM amis WHERE statut = 'accepte' AND ((demandeur = ? AND destinataire = ?) OR (demandeur = ? AND destinataire = ?)) LIMIT 1"
  )
    .bind(moi, ami, ami, moi)
    .first();
  if (!amitie) return jsonError('Vous devez être amis pour voir cet historique.', 403);
  const res = await env.DB.prepare(
    `SELECT * FROM duels WHERE (joueur_a = ? AND joueur_b = ?) OR (joueur_a = ? AND joueur_b = ?) ORDER BY cree_le DESC LIMIT 50`
  )
    .bind(moi, ami, ami, moi)
    .all<LigneDuel>();
  const lignes = res.results || [];
  const noms = await nomsAffiches(env, [moi, ami]);
  let victoires = 0;
  let defaites = 0;
  let egalites = 0;
  for (const l of lignes) {
    if (l.statut !== 'termine') continue;
    if (l.vainqueur === moi) victoires++;
    else if (l.vainqueur === ami) defaites++;
    else egalites++; // 'egalite' ou NULL (double abandon)
  }
  return json({
    ok: true,
    ami: { pseudo: ami, pseudoAffiche: noms.get(ami) || ami },
    stats: { victoires, defaites, egalites, total: victoires + defaites + egalites },
    duels: lignes.map((l) => resumeDuel(l, moi, noms)),
  });
}

export async function routeDuels(
  request: Request,
  env: Env,
  url: URL,
  segments: string[]
): Promise<Response> {
  const s = await exigerSession(request, env);
  if (s instanceof Response) return s;
  const moi = normalizePseudo(s.pseudo);
  if (request.method !== 'GET') return jsonError('Méthode non autorisée.', 405);

  if (segments.length === 0) return mesDuels(env, moi);
  // ATTENTION à l'ordre : le segment 'amis' doit être testé AVANT ':id'.
  if (segments.length === 2 && segments[0] === 'amis') {
    return duelsContreAmi(env, moi, segments[1]);
  }
  if (segments.length === 1) return detailDuel(env, moi, segments[0]);
  return jsonError('Route duels invalide.', 404);
}

// GET /api/classement-elo (?amis=1 : moi + amis acceptés uniquement).
export async function routeClassementElo(
  request: Request,
  env: Env,
  url: URL
): Promise<Response> {
  const s = await exigerSession(request, env);
  if (s instanceof Response) return s;
  const moi = normalizePseudo(s.pseudo);
  if (request.method !== 'GET') return jsonError('Méthode non autorisée.', 405);

  const entreAmis = url.searchParams.get('amis') === '1';
  const res = entreAmis
    ? await env.DB.prepare(
        `SELECT pseudo_normalise, pseudo, elo FROM comptes WHERE pseudo_normalise = ? OR pseudo_normalise IN (
          SELECT demandeur FROM amis WHERE destinataire = ? AND statut = 'accepte'
          UNION
          SELECT destinataire FROM amis WHERE demandeur = ? AND statut = 'accepte'
        ) ORDER BY elo DESC, pseudo_normalise ASC LIMIT 50`
      )
        .bind(moi, moi, moi)
        .all<{ pseudo_normalise: string; pseudo: string; elo: number }>()
    : await env.DB.prepare(
        'SELECT pseudo_normalise, pseudo, elo FROM comptes ORDER BY elo DESC, pseudo_normalise ASC LIMIT 50'
      ).all<{ pseudo_normalise: string; pseudo: string; elo: number }>();

  const rows = (res.results || []).map((c, i) => ({
    rang: i + 1,
    pseudo: c.pseudo_normalise,
    pseudoAffiche: c.pseudo,
    elo: c.elo,
    moi: c.pseudo_normalise === moi,
  }));
  return json({ ok: true, rows, entreAmis });
}
