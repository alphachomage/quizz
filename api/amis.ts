/* global Env */
// api/amis.ts — système d'amis (V2 phase 3) : recherche par pseudo, demande
// d'ami (par pseudo OU code ami VQ-XXXXXX), acceptation/refus, liste, retrait.
// Tables : amis + comptes.code_ami (migration 0005_duel_online.sql).
// Session requise sur toutes les routes ; les pseudos échangés sont NORMALISÉS
// (normalizePseudo) comme partout dans l'API, l'affichage utilise comptes.pseudo.
import { json, jsonError, readBody } from './http.js';
import { exigerSession } from './session.js';
import { genererCodeAmi, normalizePseudo } from './pseudo.js';

interface LigneAmi {
  id: string;
  demandeur: string;
  destinataire: string;
  statut: string; // 'attente' | 'accepte' | 'refuse'
  cree_le: string;
  repondu_le: string | null;
}

interface CompteLite {
  pseudo_normalise: string;
  pseudo: string;
  elo: number;
  code_ami: string | null;
}

async function compteParNormalise(env: Env, normalise: string): Promise<CompteLite | null> {
  return env.DB.prepare(
    'SELECT pseudo_normalise, pseudo, elo, code_ami FROM comptes WHERE pseudo_normalise = ?'
  )
    .bind(normalise)
    .first<CompteLite>();
}

async function comptesParNormalises(
  env: Env,
  normalises: string[]
): Promise<Map<string, CompteLite>> {
  const map = new Map<string, CompteLite>();
  if (normalises.length === 0) return map;
  const placeholders = normalises.map(() => '?').join(',');
  const res = await env.DB.prepare(
    `SELECT pseudo_normalise, pseudo, elo, code_ami FROM comptes WHERE pseudo_normalise IN (${placeholders})`
  )
    .bind(...normalises)
    .all<CompteLite>();
  for (const c of res.results || []) map.set(c.pseudo_normalise, c);
  return map;
}

/** Paire A/B dans les DEUX sens : une relation d'amitié n'a pas de direction
 *  une fois acceptée, et une seule ligne existe par paire. */
async function paireExistante(env: Env, a: string, b: string): Promise<LigneAmi | null> {
  return env.DB.prepare(
    'SELECT * FROM amis WHERE (demandeur = ? AND destinataire = ?) OR (demandeur = ? AND destinataire = ?) LIMIT 1'
  )
    .bind(a, b, b, a)
    .first<LigneAmi>();
}

/** Fiche du compte courant, avec génération paresseuse du code ami pour les
 *  comptes créés avant la migration 0005 (code_ami NULL). Retry anti-collision
 *  comme à l'inscription (index UNIQUE code_ami), 3 essais max. */
async function ficheMoi(env: Env, moi: string, compte: CompteLite | undefined) {
  let codeAmi = compte?.code_ami ?? null;
  if (!codeAmi) {
    for (let essai = 0; essai < 3 && !codeAmi; essai++) {
      try {
        const candidat = genererCodeAmi();
        await env.DB.prepare('UPDATE comptes SET code_ami = ? WHERE pseudo_normalise = ?')
          .bind(candidat, moi)
          .run();
        codeAmi = candidat;
      } catch {
        // Collision de code ami (rare) : nouvel essai avec un autre code.
      }
    }
    if (!codeAmi) codeAmi = 'VQ-000000'; // repli affiché si 3 collisions (quasi impossible)
  }
  return {
    pseudo: moi,
    pseudoAffiche: compte?.pseudo || moi,
    elo: compte?.elo ?? 1000,
    codeAmi,
  };
}

// GET /api/amis : amis acceptés + demandes reçues/envoyées + sa propre fiche.
async function listeAmis(env: Env, moi: string): Promise<Response> {
  const res = await env.DB.prepare(
    'SELECT * FROM amis WHERE demandeur = ? OR destinataire = ? ORDER BY cree_le DESC'
  )
    .bind(moi, moi)
    .all<LigneAmi>();
  const lignes = res.results || [];
  const normalises = new Set<string>([moi]);
  for (const l of lignes) {
    normalises.add(l.demandeur);
    normalises.add(l.destinataire);
  }
  const comptes = await comptesParNormalises(env, [...normalises]);
  const fiche = (normalise: string) => {
    const c = comptes.get(normalise);
    return { pseudo: normalise, pseudoAffiche: c?.pseudo || normalise, elo: c?.elo ?? 1000 };
  };
  const amis: unknown[] = [];
  const recus: unknown[] = [];
  const envoyes: unknown[] = [];
  for (const l of lignes) {
    if (l.statut === 'accepte') {
      const autre = l.demandeur === moi ? l.destinataire : l.demandeur;
      amis.push({ id: l.id, ...fiche(autre), depuis: l.repondu_le || l.cree_le });
    } else if (l.statut === 'attente' && l.destinataire === moi) {
      recus.push({ id: l.id, ...fiche(l.demandeur), creeLe: l.cree_le });
    } else if (l.statut === 'attente' && l.demandeur === moi) {
      envoyes.push({ id: l.id, ...fiche(l.destinataire), creeLe: l.cree_le });
    }
  }
  return json({
    ok: true,
    moi: await ficheMoi(env, moi, comptes.get(moi)),
    amis,
    demandesRecues: recus,
    demandesEnvoyes: envoyes,
  });
}

// GET /api/amis/recherche?pseudo=... : compte trouvé + relation avec moi.
async function recherche(env: Env, url: URL, moi: string): Promise<Response> {
  const normalise = normalizePseudo(url.searchParams.get('pseudo') || '');
  if (!normalise) return jsonError('Pseudo requis.', 400);
  if (normalise === moi) return jsonError('C’est ton propre pseudo.', 400);
  const compte = await compteParNormalise(env, normalise);
  if (!compte) return json({ ok: true, trouve: false });
  const paire = await paireExistante(env, moi, normalise);
  let relation = 'aucune';
  if (paire) {
    if (paire.statut === 'accepte') relation = 'amis';
    else if (paire.statut === 'attente') {
      relation = paire.demandeur === moi ? 'demande_envoyee' : 'demande_recue';
    }
  }
  return json({
    ok: true,
    trouve: true,
    pseudo: compte.pseudo,
    pseudoNormalise: normalise,
    elo: compte.elo,
    relation,
  });
}

// POST /api/amis/demande { pseudo? } ou { codeAmi? }.
// Si une demande RÉCIPROQUE est en attente, elle est acceptée automatiquement
// (les deux joueurs voulaient se ajouter : pas de ping-pong de demandes).
async function demander(env: Env, moi: string, body: Record<string, unknown>): Promise<Response> {
  let cible: CompteLite | null;
  const codeAmi = typeof body?.codeAmi === 'string' ? body.codeAmi.trim().toUpperCase() : '';
  if (codeAmi) {
    if (!/^VQ-[0-9A-F]{6}$/.test(codeAmi)) {
      return jsonError('Code ami invalide (format VQ-XXXXXX).', 400);
    }
    cible = await env.DB.prepare(
      'SELECT pseudo_normalise, pseudo, elo, code_ami FROM comptes WHERE code_ami = ?'
    )
      .bind(codeAmi)
      .first<CompteLite>();
  } else {
    const normalise = normalizePseudo(typeof body?.pseudo === 'string' ? body.pseudo : '');
    if (!normalise) return jsonError('Pseudo ou code ami requis.', 400);
    cible = await compteParNormalise(env, normalise);
  }
  if (!cible) return jsonError('Aucun compte trouvé avec ce pseudo ou ce code.', 404);
  if (cible.pseudo_normalise === moi) return jsonError('Tu ne peux pas t’ajouter toi-même.', 400);

  const paire = await paireExistante(env, moi, cible.pseudo_normalise);
  const maintenant = new Date().toISOString();
  if (paire) {
    if (paire.statut === 'accepte') return jsonError('Vous êtes déjà amis.', 409);
    if (paire.statut === 'attente' && paire.demandeur === moi) {
      return jsonError('Demande déjà envoyée à ce joueur.', 409);
    }
    if (paire.statut === 'attente' && paire.destinataire === moi) {
      // Demande réciproque en attente : acceptation automatique.
      await env.DB.prepare(
        "UPDATE amis SET statut = 'accepte', repondu_le = ? WHERE id = ?"
      )
        .bind(maintenant, paire.id)
        .run();
      return json({
        ok: true,
        accepte: true,
        ami: { pseudo: cible.pseudo_normalise, pseudoAffiche: cible.pseudo, elo: cible.elo },
      });
    }
    // Ancienne demande refusée : on la transforme en nouvelle demande.
    await env.DB.prepare(
      "UPDATE amis SET statut = 'attente', demandeur = ?, destinataire = ?, cree_le = ?, repondu_le = NULL WHERE id = ?"
    )
      .bind(moi, cible.pseudo_normalise, maintenant, paire.id)
      .run();
    return json({ ok: true, accepte: false });
  }
  await env.DB.prepare(
    "INSERT INTO amis (id, demandeur, destinataire, statut, cree_le) VALUES (?, ?, ?, 'attente', ?)"
  )
    .bind(crypto.randomUUID(), moi, cible.pseudo_normalise, maintenant)
    .run();
  return json({ ok: true, accepte: false });
}

// POST /api/amis/reponse { id, action: 'accepte' | 'refuse' } — destinataire seul.
async function reponse(env: Env, moi: string, body: Record<string, unknown>): Promise<Response> {
  const id = typeof body?.id === 'string' ? body.id : '';
  const action = body?.action;
  if (!id || (action !== 'accepte' && action !== 'refuse')) {
    return jsonError('id et action (accepte|refuse) requis.', 400);
  }
  const ligne = await env.DB.prepare('SELECT * FROM amis WHERE id = ?').bind(id).first<LigneAmi>();
  if (!ligne) return jsonError('Demande introuvable.', 404);
  if (ligne.destinataire !== moi) {
    return jsonError('Seul le destinataire peut répondre à cette demande.', 403);
  }
  if (ligne.statut !== 'attente') return jsonError('Demande déjà traitée.', 409);
  await env.DB.prepare('UPDATE amis SET statut = ?, repondu_le = ? WHERE id = ?')
    .bind(action === 'accepte' ? 'accepte' : 'refuse', new Date().toISOString(), id)
    .run();
  return json({ ok: true, statut: action === 'accepte' ? 'accepte' : 'refuse' });
}

// POST /api/amis/retirer { pseudo } — supprime la paire dans les deux sens.
async function retirer(env: Env, moi: string, body: Record<string, unknown>): Promise<Response> {
  const normalise = normalizePseudo(typeof body?.pseudo === 'string' ? body.pseudo : '');
  if (!normalise) return jsonError('Pseudo requis.', 400);
  const paire = await paireExistante(env, moi, normalise);
  if (!paire) return jsonError('Aucune relation avec ce joueur.', 404);
  await env.DB.prepare('DELETE FROM amis WHERE id = ?').bind(paire.id).run();
  return json({ ok: true });
}

export async function routeAmis(
  request: Request,
  env: Env,
  url: URL,
  segment: string | null
): Promise<Response> {
  const s = await exigerSession(request, env);
  if (s instanceof Response) return s;
  const moi = normalizePseudo(s.pseudo);

  if (!segment && request.method === 'GET') return listeAmis(env, moi);
  if (segment === 'moi' && request.method === 'GET') {
    const compte = await compteParNormalise(env, moi);
    return json({ ok: true, moi: await ficheMoi(env, moi, compte ?? undefined) });
  }
  if (segment === 'recherche' && request.method === 'GET') return recherche(env, url, moi);
  if (segment === 'demande' && request.method === 'POST') {
    return demander(env, moi, (await readBody(request)) || {});
  }
  if (segment === 'reponse' && request.method === 'POST') {
    return reponse(env, moi, (await readBody(request)) || {});
  }
  if (segment === 'retirer' && request.method === 'POST') {
    return retirer(env, moi, (await readBody(request)) || {});
  }
  return jsonError('Route amis invalide.', 404);
}
