/* global Env */
// api/verification-code.ts — génération, hash et renouvellement des codes e-mail.
import { normalizePseudo } from './pseudo.js';
import { pbkdf2 } from './crypto.js';
import { envoyerCodeVerification } from './resend.js';

const DUREE_CODE_VERIFICATION_MS = 15 * 60 * 1000;

function genererCode(): string {
  const valeur = new Uint32Array(1);
  crypto.getRandomValues(valeur);
  return String(valeur[0] % 1000000).padStart(6, '0');
}

export async function hashCodeVerification(code: string, sel: string): Promise<string> {
  // Un code court ne doit pas être protégé par un simple SHA-256 : en cas de
  // fuite D1, PBKDF2 ralentit fortement les essais hors ligne.
  return pbkdf2(code, sel);
}

// Remplace le code précédent : une demande de renvoi invalide donc l'ancien code et
// remet le compteur de tentatives à zéro. Seul le hash du code est persisté.
export async function creerCodeVerification(
  env: Env,
  pseudo: string,
  email: string
): Promise<void> {
  const code = genererCode();
  const sel = crypto.randomUUID();
  const codeHash = await hashCodeVerification(code, sel);
  const now = new Date();
  const n = normalizePseudo(pseudo);
  await env.DB.prepare(
    `INSERT INTO verifications_email
      (pseudo_normalise, pseudo, email, code_hash, sel, tentatives, cree_le, expire_le)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(pseudo_normalise) DO UPDATE SET
       pseudo = excluded.pseudo,
       email = excluded.email,
       code_hash = excluded.code_hash,
       sel = excluded.sel,
       tentatives = 0,
       cree_le = excluded.cree_le,
       expire_le = excluded.expire_le`
  )
    .bind(
      n,
      pseudo,
      email,
      codeHash,
      sel,
      now.toISOString(),
      new Date(now.getTime() + DUREE_CODE_VERIFICATION_MS).toISOString()
    )
    .run();
  try {
    await envoyerCodeVerification(env, email, pseudo, code);
  } catch (error) {
    // Ne laisse pas un code inutilisable en base si Resend refuse l'envoi.
    await env.DB.prepare('DELETE FROM verifications_email WHERE pseudo_normalise = ?')
      .bind(n)
      .run()
      .catch(() => undefined);
    throw error;
  }
}
