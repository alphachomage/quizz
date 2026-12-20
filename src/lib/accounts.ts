// Comptes : en mode 'd1' (défaut), inscription/connexion passent par le serveur
// (POST /api/auth/*, hash PBKDF2 côté worker) ; le localStorage ne garde qu'un
// CACHE du profil (pseudo, e-mail, avatar — JAMAIS de hash ni mot de passe).
// L'inscription reste en attente tant que le code e-mail n'est pas validé.
// Le mode 'local' (?stockage=local) ne permet plus de créer ni d'utiliser un compte :
// seul le mode invité y reste disponible, car aucun e-mail ne peut y être vérifié.
import { normalizePseudo, isValidPseudo } from './moderation.js';
import {
  read,
  write,
  remove,
  STORAGE_KEYS,
  STORAGE_MODE,
  ecrireTokenSession,
  supprimerTokenSession,
} from './storage.js';
import { authSignup, authLogin, authVerify, authResend, ApiError } from './api.js';
import type { Account, Session } from './types.js';

// Cache local du profil, sans secret en mode 'd1'. Les champs hash/sel restent
// facultatifs uniquement pour lire d'éventuelles anciennes entrées locales ; ils ne
// sont plus jamais écrits. Le champ `date` historique est conservé tel quel.
type StoredAccount = Omit<Account, 'hash' | 'sel' | 'email'> & {
  hash?: string;
  sel?: string;
  email?: string;
  date?: string;
};

// Traduit une erreur de l'appel API serveur en message utilisateur.
function messageErreurServeur(e: unknown): string {
  if (e instanceof TypeError) {
    return 'Serveur injoignable — réessaie avec une connexion en ligne.';
  }
  return e instanceof Error ? e.message : 'Erreur serveur.';
}

// Met à jour le cache local du profil (sans secret) à partir d'un compte serveur.
function upsertCompteLocal(compte: {
  pseudo: string;
  pseudoNormalise: string;
  email?: string;
  avatar?: string | null;
}): void {
  const accounts = loadAccounts();
  const i = accounts.findIndex((c) => c.pseudoNormalise === compte.pseudoNormalise);
  const entree: StoredAccount = {
    pseudo: compte.pseudo,
    pseudoNormalise: compte.pseudoNormalise,
    email: compte.email ?? (i >= 0 ? accounts[i].email : undefined),
    avatar: compte.avatar ?? (i >= 0 ? accounts[i].avatar : null),
    date: i >= 0 ? accounts[i].date : new Date().toISOString(),
  };
  if (i >= 0) accounts[i] = entree;
  else accounts.push(entree);
  saveAccounts(accounts);
}

// Session telle que persistée : le mode invité pose `guest: true` (champ historique).
type StoredSession = Session & { guest?: boolean };

// Résultat d'une création de compte, d'une vérification ou d'une connexion.
// `verificationRequired` demande à l'écran d'afficher la saisie du code, sans session.
type AccountResult =
  | { ok: true; pseudo: string; verificationRequired?: boolean; email?: string }
  | {
      ok: false;
      error: string;
      verificationRequired?: boolean;
      pseudo?: string;
      email?: string;
    };

function detailsVerification(e: unknown): { pseudo?: string; email?: string } | null {
  if (!(e instanceof ApiError) || !e.data || typeof e.data !== 'object') return null;
  const data = e.data as { verificationRequired?: boolean; pseudo?: string; email?: string };
  return data.verificationRequired ? data : null;
}
export function loadAccounts(): StoredAccount[] {
  // read() vient de storage.js (JS) : sa valeur par défaut est inférée `null`, d'où le cast.
  return (read(STORAGE_KEYS.accounts, null) || []) as StoredAccount[];
}
function saveAccounts(list: StoredAccount[]): void {
  write(STORAGE_KEYS.accounts, list);
}
export function listPseudos(): string[] {
  return STORAGE_MODE === 'local' ? [] : loadAccounts().map((c) => c.pseudo);
}
function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email || '');
}

// Crée un compte en attente : le profil et la session ne sont enregistrés qu'après
// la validation du code e-mail. Le mode local ne peut pas vérifier d'e-mail.
export async function createAccount({
  pseudo,
  email,
  password: password,
}: {
  pseudo: string;
  email: string;
  password: string;
}): Promise<AccountResult> {
  if (STORAGE_MODE !== 'd1') {
    return {
      ok: false,
      error: 'La création de compte hors ligne est désactivée : utilise le mode en ligne.',
    };
  }
  const pseudoError = isValidPseudo(pseudo);
  if (pseudoError) return { ok: false, error: pseudoError };
  if (!isValidEmail(email)) return { ok: false, error: "L'adresse e-mail semble invalide." };
  if (!password || password.length < 8) {
    return { ok: false, error: 'Le mot de passe doit faire au moins 8 caractères.' };
  }
  try {
    const r = await authSignup(pseudo, email, password);
    if (!r.verificationRequired) {
      return { ok: false, error: 'Le serveur n’a pas demandé de vérification e-mail.' };
    }
    return { ok: true, pseudo: r.pseudo, email, verificationRequired: true };
  } catch (e) {
    return { ok: false, error: messageErreurServeur(e) };
  }
}

// Valide le code reçu, puis seulement à cet instant enregistre le token et la session.
export async function verifyAccount(pseudo: string, code: string): Promise<AccountResult> {
  if (STORAGE_MODE !== 'd1') {
    return { ok: false, error: 'La vérification e-mail nécessite le mode en ligne.' };
  }
  if (!/^\d{6}$/.test(code)) return { ok: false, error: 'Le code doit contenir 6 chiffres.' };
  try {
    const r = await authVerify(pseudo, code);
    if (!r.token) return { ok: false, error: 'Le serveur n’a pas renvoyé de session.' };
    const n = normalizePseudo(r.pseudo);
    ecrireTokenSession(r.token);
    upsertCompteLocal({
      pseudo: r.pseudo,
      pseudoNormalise: n,
      email: r.email,
      avatar: currentAvatarCache(n),
    });
    write(STORAGE_KEYS.session, { pseudo: r.pseudo, avatar: currentAvatarCache(n) });
    return { ok: true, pseudo: r.pseudo };
  } catch (e) {
    return { ok: false, error: messageErreurServeur(e) };
  }
}

export async function resendVerification(
  pseudo: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (STORAGE_MODE !== 'd1') {
    return { ok: false, error: 'Le renvoi d’e-mail nécessite le mode en ligne.' };
  }
  try {
    await authResend(pseudo);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: messageErreurServeur(e) };
  }
}

// Connexion serveur : le mot de passe est vérifié avant de révéler qu'un compte
// attend encore son code e-mail. Le mode local ne permet plus de connexion de compte.
export async function connect(pseudo: string, password: string): Promise<AccountResult> {
  if (STORAGE_MODE !== 'd1') {
    return {
      ok: false,
      error: 'La connexion de compte hors ligne est désactivée : utilise le mode en ligne.',
    };
  }
  const n = normalizePseudo(pseudo);
  try {
    const r = await authLogin(pseudo, password || '');
    if (!r.token) return { ok: false, error: 'Le serveur n’a pas renvoyé de session.' };
    ecrireTokenSession(r.token);
    upsertCompteLocal({
      pseudo: r.pseudo,
      pseudoNormalise: n,
      email: r.email,
      avatar: currentAvatarCache(n),
    });
    write(STORAGE_KEYS.session, {
      pseudo: r.pseudo,
      avatar: currentAvatarCache(n),
    });
    return { ok: true, pseudo: r.pseudo };
  } catch (e) {
    const verification = detailsVerification(e);
    if (verification) {
      return {
        ok: false,
        error: messageErreurServeur(e),
        verificationRequired: true,
        pseudo: verification.pseudo || pseudo,
        email: verification.email,
      };
    }
    return { ok: false, error: messageErreurServeur(e) };
  }
}

// Avatar en cache local pour un pseudo normalisé (évite de relire toute la liste).
function currentAvatarCache(pseudoNormalise: string): string | null {
  const c = loadAccounts().find((x) => x.pseudoNormalise === pseudoNormalise);
  return c?.avatar || null;
}
export function currentSession(): StoredSession | null {
  try {
    const session = read(STORAGE_KEYS.session, null) as StoredSession | null;
    // Une ancienne session de compte local ne doit plus ouvrir l'application.
    if (STORAGE_MODE === 'local' && session && !session.guest) return null;
    return session;
  } catch {
    return null;
  }
}

// Mode invité : pseudo automatique "user-xxxxxxx", session marquée invite:true.
// Un invité joue tout de suite, mais SANS XP (compte ni thèmes), badges, titres ni leaderboard.
export function startGuest(): string {
  const caracteres = 'abcdefghjkmnpqrstuvwxyz23456789';
  let alea = '';
  for (let i = 0; i < 7; i++) alea += caracteres[Math.floor(Math.random() * caracteres.length)];
  const pseudo = `user-${alea}`;
  write(STORAGE_KEYS.session, {
    pseudo,
    guest: true,
    avatar: null,
  });
  return pseudo;
}
function isGuest(): boolean {
  const s = currentSession();
  return !!(s && s.guest);
}

// Avatar du compte connecté (dataURL stockée dans le compte).
export { isGuest };
export function currentAvatar(): string | null {
  const s = currentSession();
  if (!s) return null;
  if (s.avatar) return s.avatar;
  const c = loadAccounts().find((x) => x.pseudoNormalise === normalizePseudo(s.pseudo));
  return c?.avatar || null;
}

// Enregistre l'avatar (déjà validé et réduit) sur le compte + la session.
export function setAvatar(pseudo: string, dataUrl: string): void {
  const accounts = loadAccounts();
  const c = accounts.find((x) => x.pseudoNormalise === normalizePseudo(pseudo));
  if (c) {
    c.avatar = dataUrl;
    saveAccounts(accounts);
  }
  const s = currentSession();
  if (s)
    write(STORAGE_KEYS.session, {
      ...s,
      avatar: dataUrl,
    });
}
export function disconnect(): void {
  remove(STORAGE_KEYS.session);
  supprimerTokenSession(); // révoque le token côté client (30 j côté serveur sinon)
}

// Tuto de bienvenue : affiché UNE SEULE FOIS par compte (première connexion).

export function hasSeenTutorial(pseudo: string): boolean {
  try {
    const vu = (read(STORAGE_KEYS.tutorial, null) || {}) as Record<string, boolean>;
    return !!vu[normalizePseudo(pseudo)];
  } catch {
    return false;
  }
}
export function markTutorialSeen(pseudo: string): void {
  try {
    const vu = (read(STORAGE_KEYS.tutorial, null) || {}) as Record<string, boolean>;
    vu[normalizePseudo(pseudo)] = true;
    write(STORAGE_KEYS.tutorial, vu);
  } catch {
    /* stockage indisponible : on ignore */
  }
}
