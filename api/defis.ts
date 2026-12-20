/* global Env */
// api/defis.ts — défis entre amis (V2 phase 3) : invitation à un duel avec
// notification dans l'app. Le créateur crée la room KV à l'envoi du défi ;
// le destinataire accepte puis rejoint la room (même flux que ?duel=<code>).
// Tables : defis + amis (vérification d'amitié) — migration 0005_duel_online.sql.
// Un défi expire après 24 h (expiration paresseuse à la lecture/réponse).
import { json, jsonError, readBody } from './http.js';
import { exigerSession } from './session.js';
import { normalizePseudo } from './pseudo.js';
import { lireConfigDuel } from '../durable-objects/duel-types.js';
import type { ConfigDuel } from '../durable-objects/duel-types.js';
import { creerRoomKV } from './room.js';

const DUREE_DEFI_MS = 24 * 3600 * 1000; // un défi expire après 24 h
const TTL_ROOM_DEFI_S = 90_000; // la room KV vit 25 h (couvre la durée du défi)

interface LigneDefi {
  id: string;
  de: string;
  vers: string;
  room_id: string;
  theme_id: string | null;
  niveau: string | null;
  mode_questions: string;
  statut: string; // 'en_attente' | 'accepte' | 'refuse' | 'annule' | 'expire'
  cree_le: string;
  expire_le: string | null;
}

async function estAmis(env: Env, a: string, b: string): Promise<boolean> {
  const row = await env.DB.prepare(
    "SELECT id FROM amis WHERE statut = 'accepte' AND ((demandeur = ? AND destinataire = ?) OR (demandeur = ? AND destinataire = ?)) LIMIT 1"
  )
    .bind(a, b, b, a)
    .first();
  return !!row;
}

/** Expiration paresseuse : les défis en attente dont l'échéance est dépassée
 *  passent à 'expire' (évite un cron ; fait à chaque lecture/réponse). */
async function expirerDefis(env: Env): Promise<void> {
  await env.DB.prepare(
    "UPDATE defis SET statut = 'expire' WHERE statut = 'en_attente' AND expire_le < ?"
  )
    .bind(new Date().toISOString())
    .run();
}

async function ficheDefi(env: Env, l: LigneDefi, moi: string): Promise<Record<string, unknown>> {
  const comptes = await env.DB.prepare(
    'SELECT pseudo_normalise, pseudo FROM comptes WHERE pseudo_normalise IN (?, ?)'
  )
    .bind(l.de, l.vers)
    .all<{ pseudo_normalise: string; pseudo: string }>();
  const noms = new Map((comptes.results || []).map((c) => [c.pseudo_normalise, c.pseudo]));
  const autre = l.de === moi ? l.vers : l.de;
  return {
    id: l.id,
    roomId: l.room_id,
    statut: l.statut,
    de: l.de,
    deAffiche: noms.get(l.de) || l.de,
    vers: l.vers,
    versAffiche: noms.get(l.vers) || l.vers,
    autreAffiche: noms.get(autre) || autre,
    themeId: l.theme_id,
    niveau: l.niveau,
    modeQuestions: l.mode_questions,
    creeLe: l.cree_le,
    expireLe: l.expire_le,
  };
}

async function ligneDefi(env: Env, id: string): Promise<LigneDefi | null> {
  return env.DB.prepare('SELECT * FROM defis WHERE id = ?').bind(id).first<LigneDefi>();
}

// POST /api/defis { ami, themeId?, niveau?, modeQuestions? } — créateur.
// `moi` = pseudo NORMALISÉ (colonnes de/vers, jointures) ; le createur de la
// room KV reste le pseudo d'AFFICHAGE de la session, comme POST /api/room.
async function creerDefi(
  env: Env,
  moi: string,
  pseudoAffiche: string,
  body: Record<string, unknown>
): Promise<Response> {
  const cible = normalizePseudo(typeof body?.ami === 'string' ? body.ami : '');
  if (!cible) return jsonError('Pseudo de l’ami requis.', 400);
  if (cible === moi) return jsonError('Tu ne peux pas te défier toi-même.', 400);
  if (!(await estAmis(env, moi, cible))) {
    return jsonError('Vous devez être amis pour vous défier.', 403);
  }
  // Même validation de config que les rooms ; le type est FORCÉ 'amical' :
  // les duels entre amis sont hors ELO (décision produit).
  const config = lireConfigDuel({
    type: 'amical',
    themeId: body?.themeId,
    niveau: body?.niveau,
    modeQuestions: body?.modeQuestions,
  });
  if (typeof config === 'string') return jsonError(config, 400);
  const configDefi: ConfigDuel = { ...config, type: 'amical' };
  const roomId = await creerRoomKV(env, pseudoAffiche, configDefi, TTL_ROOM_DEFI_S);
  const id = crypto.randomUUID();
  const maintenant = new Date();
  await env.DB.prepare(
    'INSERT INTO defis (id, de, vers, room_id, theme_id, niveau, mode_questions, statut, cree_le, expire_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(
      id,
      moi,
      cible,
      roomId,
      configDefi.themeId,
      configDefi.niveau,
      configDefi.modeQuestions,
      'en_attente',
      maintenant.toISOString(),
      new Date(maintenant.getTime() + DUREE_DEFI_MS).toISOString()
    )
    .run();
  return json({ ok: true, id, roomId });
}

// GET /api/defis — défis reçus (en attente) et envoyés par moi.
async function listeDefis(env: Env, moi: string): Promise<Response> {
  await expirerDefis(env);
  const res = await env.DB.prepare(
    'SELECT * FROM defis WHERE de = ? OR vers = ? ORDER BY cree_le DESC LIMIT 100'
  )
    .bind(moi, moi)
    .all<LigneDefi>();
  const recus: unknown[] = [];
  const envoyes: unknown[] = [];
  for (const l of res.results || []) {
    const fiche = await ficheDefi(env, l, moi);
    if (l.vers === moi && l.statut === 'en_attente') recus.push(fiche);
    else if (l.de === moi) envoyes.push(fiche);
  }
  return json({ ok: true, recus, envoyes });
}

// Action sur un défi : accepter/refuser (destinataire) ou annuler (créateur).
async function actionDefi(
  env: Env,
  moi: string,
  id: string,
  action: string
): Promise<Response> {
  await expirerDefis(env);
  const ligne = await ligneDefi(env, id);
  if (!ligne) return jsonError('Défi introuvable.', 404);
  if (ligne.de !== moi && ligne.vers !== moi) {
    return jsonError('Tu n’es pas participant à ce défi.', 403);
  }
  if (action === 'annuler') {
    if (ligne.de !== moi) return jsonError('Seul le créateur peut annuler ce défi.', 403);
  } else if (ligne.vers !== moi) {
    return jsonError('Seul le destinataire peut répondre à ce défi.', 403);
  }
  if (ligne.statut !== 'en_attente') return jsonError('Ce défi n’est plus en attente.', 409);
  const statut =
    action === 'accepter' ? 'accepte' : action === 'refuser' ? 'refuse' : 'annule';
  await env.DB.prepare('UPDATE defis SET statut = ? WHERE id = ?').bind(statut, id).run();
  return json({ ok: true, statut, roomId: ligne.room_id });
}

export async function routeDefis(
  request: Request,
  env: Env,
  url: URL,
  segments: string[]
): Promise<Response> {
  if (!env.ROOMS) return jsonError('KV ROOMS non configuré.', 503);
  const s = await exigerSession(request, env);
  if (s instanceof Response) return s;
  const moi = normalizePseudo(s.pseudo);

  if (segments.length === 0 && request.method === 'GET') return listeDefis(env, moi);
  if (segments.length === 0 && request.method === 'POST') {
    return creerDefi(env, moi, s.pseudo, (await readBody(request)) || {});
  }
  if (segments.length === 1 && request.method === 'GET') {
    await expirerDefis(env);
    const ligne = await ligneDefi(env, segments[0]);
    if (!ligne) return jsonError('Défi introuvable.', 404);
    if (ligne.de !== moi && ligne.vers !== moi) {
      return jsonError('Tu n’es pas participant à ce défi.', 403);
    }
    return json({ ok: true, defi: await ficheDefi(env, ligne, moi) });
  }
  if (segments.length === 2 && request.method === 'POST') {
    const action = segments[1];
    if (action !== 'accepter' && action !== 'refuser' && action !== 'annuler') {
      return jsonError('Action de défi invalide.', 404);
    }
    return actionDefi(env, moi, segments[0], action);
  }
  return jsonError('Route défis invalide.', 404);
}
