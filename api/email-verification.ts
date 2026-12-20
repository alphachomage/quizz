/* global Env */
// api/email-verification.ts — validation du code et renvoi d'un e-mail de vérification.
import { json, jsonError, readBody } from './http.js';
import { hashesEqual } from './crypto.js';
import { creerSession } from './session.js';
import { normalizePseudo } from './pseudo.js';
import { creerCodeVerification, hashCodeVerification } from './verification-code.js';

const MAX_TENTATIVES = 5;

interface CompteVerificationRow {
  pseudo: string;
  pseudo_normalise: string;
  email: string | null;
  email_verifie: number;
}

interface VerificationRow {
  pseudo_normalise: string;
  pseudo: string;
  email: string;
  code_hash: string;
  sel: string;
  tentatives: number;
  expire_le: string;
}

function erreurEnvoi(error: unknown): Response {
  if (error instanceof Error && error.message === 'EMAIL_NOT_CONFIGURED') {
    return jsonError("Le service d'envoi d'e-mail n'est pas configuré.", 503);
  }
  return jsonError("L'e-mail n'a pas pu être envoyé. Réessaie dans un instant.", 503);
}

async function trouverCompte(env: Env, pseudoNormalise: string) {
  return env.DB.prepare(
    'SELECT pseudo, pseudo_normalise, email, email_verifie FROM comptes WHERE pseudo_normalise = ?'
  )
    .bind(pseudoNormalise)
    .first<CompteVerificationRow>();
}

export async function routeEmailVerification(
  request: Request,
  env: Env,
  action: string | undefined
): Promise<Response> {
  const body = await readBody(request);
  if (!body || !body.pseudo) return jsonError('Pseudo requis.', 400);
  if (!env.DB) return jsonError('Base non configurée (binding DB manquant).', 503);
  const pseudo = String(body.pseudo).slice(0, 20);
  const n = normalizePseudo(pseudo);

  if (action === 'renvoyer') {
    const account = await trouverCompte(env, n);
    // Réponse identique pour un pseudo inconnu ou déjà vérifié : pas d'énumération.
    if (!account || account.email_verifie) return json({ ok: true });
    if (!account.email) return jsonError('Aucune adresse e-mail associée à ce compte.', 400);
    try {
      await creerCodeVerification(env, account.pseudo, account.email);
      return json({ ok: true });
    } catch (error) {
      return erreurEnvoi(error);
    }
  }

  if (action === 'verifier') {
    const code = String(body.code || '').trim();
    if (!/^\d{6}$/.test(code)) return jsonError('Le code doit contenir 6 chiffres.', 400);
    const account = await trouverCompte(env, n);
    if (!account) return jsonError('Code invalide ou compte introuvable.', 400);
    if (account.email_verifie) return jsonError('Ce compte est déjà vérifié.', 409);
    const verification = await env.DB.prepare(
      'SELECT * FROM verifications_email WHERE pseudo_normalise = ?'
    )
      .bind(n)
      .first<VerificationRow>();
    if (!verification) return jsonError('Demande un nouveau code de vérification.', 400);
    if (new Date(verification.expire_le).getTime() <= Date.now()) {
      await env.DB.prepare('DELETE FROM verifications_email WHERE pseudo_normalise = ?')
        .bind(n)
        .run();
      return jsonError('Ce code a expiré. Demande un nouveau code.', 400);
    }
    if (verification.tentatives >= MAX_TENTATIVES) {
      return jsonError('Trop de tentatives. Demande un nouveau code.', 429);
    }
    const hash = await hashCodeVerification(code, verification.sel);
    if (!hashesEqual(hash, verification.code_hash)) {
      await env.DB.prepare(
        'UPDATE verifications_email SET tentatives = tentatives + 1 WHERE pseudo_normalise = ?'
      )
        .bind(n)
        .run();
      return jsonError('Code incorrect.', 401);
    }
    await env.DB.prepare('UPDATE comptes SET email_verifie = 1 WHERE pseudo_normalise = ?')
      .bind(n)
      .run();
    await env.DB.prepare('DELETE FROM verifications_email WHERE pseudo_normalise = ?')
      .bind(n)
      .run();
    return json({
      ok: true,
      pseudo: account.pseudo,
      email: account.email,
      token: await creerSession(env, account.pseudo),
    });
  }

  return jsonError('Action inconnue.', 404);
}
