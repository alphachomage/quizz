/* global Env */
// api/auth.ts — inscription / connexion (PBKDF2 côté serveur, modération du pseudo).
import { trouverTermeBloque } from '../src/lib/moderation.js';
import { json, jsonError, readBody } from './http.js';
import { hashesEqual, pbkdf2 } from './crypto.js';
import { creerSession } from './session.js';
import { genererCodeAmi, normalizePseudo } from './pseudo.js';
import { emailConfigure } from './resend.js';
import { creerCodeVerification } from './verification-code.js';

// --- Auth : inscription / connexion (PBKDF2 côté serveur) ---
const MAX_MDP = 72; // au-delà, 400 (évite un PBKDF2 sur un body énorme)
// Ligne de la table D1 `comptes` (schéma : migrations/0001_init.sql + 0003_admin_flag.sql).
interface CompteRow {
  pseudo: string;
  pseudo_normalise: string;
  email: string | null;
  hash: string;
  sel: string;
  hash_version: number;
  cree_le: string | null;
  dernier_login: string | null;
  admin: number; // 0/1 — flag admin du compte (promu par UPDATE SQL, voir docs/features/admin.md)
  email_verifie: number; // 0 tant que le code e-mail n'a pas été validé (migration 0006)
}
export async function routeAuth(
  request: Request,
  env: Env,
  action: string | undefined
): Promise<Response> {
  const body = await readBody(request);
  if (!body || !body.pseudo || !body.password)
    return jsonError('Pseudo et mot de passe requis.', 400);
  if (!env.DB) return jsonError('Base non configurée (binding DB manquant).', 503);
  const pseudo = String(body.pseudo).slice(0, 20);
  const n = normalizePseudo(pseudo);
  const password = String(body.password);
  const email = String(body.email || '').trim();
  if (password.length > MAX_MDP) return jsonError(`Mot de passe trop long (${MAX_MDP} max).`, 400);
  if (action === 'inscription') {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))
      return jsonError('E-mail invalide.', 400);
    if (password.length < 8)
      return jsonError('Mot de passe : 8 caractères minimum.', 400);
    // Modération serveur du pseudo (même blocklist que le client, anti-contournement API).
    const bloque = trouverTermeBloque(pseudo);
    if (bloque) return jsonError(`Ce pseudo n'est pas autorisé (modération : ${bloque.categorie}).`, 400);
    const exists = await env.DB.prepare('SELECT pseudo FROM comptes WHERE pseudo_normalise = ?')
      .bind(n)
      .first();
    if (exists) return jsonError('Ce pseudo est déjà pris.', 409);
    // Ne crée pas de compte si le code ne peut pas être envoyé : l'inscription
    // resterait sinon bloquée avec un pseudo réservé sans possibilité de vérification.
    if (!emailConfigure(env)) {
      return jsonError("Le service d'envoi d'e-mail n'est pas configuré.", 503);
    }
    const sel = crypto.randomUUID();
    const hash = await pbkdf2(password, sel);
    const now = new Date().toISOString();
    // Code ami (migration 0005) : généré à l'inscription. L'index UNIQUE sur
    // code_ami peut provoquer une collision (rare) : on réessaie avec un nouveau
    // code, 3 essais max avant d'échouer proprement.
    let inscrit = false;
    for (let essai = 0; essai < 3 && !inscrit; essai++) {
      try {
        await env.DB.prepare(
          'INSERT INTO comptes (pseudo, pseudo_normalise, email, hash, sel, hash_version, code_ami, cree_le, dernier_login) VALUES (?, ?, ?, ?, ?, 2, ?, ?, ?)'
        )
          .bind(pseudo, n, email, hash, sel, genererCodeAmi(), now, now)
          .run();
        inscrit = true;
      } catch {
        // Collision de code ami (ou erreur transitoire) : nouvel essai.
      }
    }
    if (!inscrit) return jsonError('Inscription impossible pour le moment, réessaie.', 500);
    try {
      await creerCodeVerification(env, pseudo, email);
    } catch {
      // L'inscription est annulée si le code ne peut pas être envoyé : aucun
      // compte utilisable ni pseudo réservé sans possibilité de vérification.
      await env.DB.prepare('DELETE FROM comptes WHERE pseudo = ? AND email_verifie = 0')
        .bind(pseudo)
        .run()
        .catch(() => undefined);
      return jsonError("Le code de vérification n'a pas pu être envoyé. Réessaie.", 503);
    }
    // Aucune session n'est créée avant la validation du code à 6 chiffres.
    return json({
      ok: true,
      pseudo,
      verificationRequired: true,
    });
  }
  if (action === 'connexion') {
    const account = await env.DB.prepare('SELECT * FROM comptes WHERE pseudo_normalise = ?')
      .bind(n)
      .first<CompteRow>();
    if (!account) {
      // PBKDF2 factice au même coût : pas d'oracle de timing pour énumérer les pseudos.
      await pbkdf2(password, 'sel-factice');
      return jsonError('Aucun compte avec ce pseudo.', 404);
    }
    const hash = await pbkdf2(password, account.sel);
    if (!hashesEqual(hash, account.hash)) return jsonError('Mot de passe incorrect.', 401);
    if (!account.email_verifie) {
      return json(
        {
          ok: false,
          error: 'Valide ton adresse e-mail avec le code reçu avant de te connecter.',
          verificationRequired: true,
          pseudo: account.pseudo,
        },
        403
      );
    }
    await env.DB.prepare('UPDATE comptes SET dernier_login = ? WHERE pseudo = ?')
      .bind(new Date().toISOString(), account.pseudo)
      .run();
    return json({
      ok: true,
      pseudo: account.pseudo,
      token: await creerSession(env, account.pseudo),
    });
  }
  return jsonError('Action inconnue.', 404);
}
