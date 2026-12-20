// api.ts — client HTTP de l'API VQuizz (worker-api.ts). La base D1 est le stockage
// par défaut (mode 'd1' de lib/storage.ts) : ce fichier expose toutes les routes
// (sync_client, auth, parties, records, XP, soumissions, admin check, rooms).
// Zéro dépendance, fetch natif.
import { currentOrigin } from './nav.js';
import type { ConfigDuelClient } from './duelProtocol.js';

const BASE = '/api';

// --- Token de session (Bearer) ---
// Le token est émis par /api/auth/* et persisté côté client en clé localStorage LOCALE
// (hors STORAGE_KEYS, donc jamais synchronisée via /api/kv). Pour éviter un cycle
// storage <-> api, storage.ts enregistre ici un fournisseur : api.ts lit le token à
// chaque appel via ce fournisseur (aucun import de storage dans api).
let fournisseurToken: (() => string | null) | null = null;
export function definirFournisseurToken(f: () => string | null): void {
  fournisseurToken = f;
}
function tokenActuel(): string | null {
  try {
    return fournisseurToken ? fournisseurToken() : null;
  } catch {
    return null;
  }
}

// --- Formes des réponses JSON du worker (worker-api.ts) ---
// Chaque route répond { ok: true, ... } ou { ok: false, error } (voir jsonError).

/** /api/ping et /api/health (routes de santé, toujours ouvertes). */
export interface HealthResponse {
  ok: boolean;
  app?: string;
  version?: string;
  resetGeneration?: string;
  hour?: string;
}

/** /api/stats : rooms KV, rapports CSP, hits 429 (tableau de bord admin). */
export interface StatsResponse {
  ok: boolean;
  rooms?: number;
  rapportsCsp?: number;
  hits429?: number;
  hour?: string;
}

/** GET /api/kv/<cle> : la valeur stockée côté serveur (null si absente). */
export interface KvGetResponse {
  ok: boolean;
  key: string;
  value: unknown;
}

export interface KvSetResponse {
  ok: boolean;
  key: string;
}

export interface AuthResponse {
  ok: boolean;
  pseudo: string;
  /** Token de session (Bearer) renvoyé après vérification ou connexion. */
  token?: string;
  /** Inscription ou connexion en attente du code e-mail. */
  verificationRequired?: boolean;
  email?: string;
}

export interface AddGameResponse {
  ok: boolean;
  id: string;
}

/** Partie envoyée à POST /api/parties (table D1 « parties », colonne pseudo indexée). */
export interface GamePayload {
  id?: string;
  mode: string;
  niveau: string | null;
  themeId: string | null;
  /** Compte connecté (normalisé côté serveur) : filtre GET /api/parties?pseudo=. */
  pseudo?: string | null;
  players: { nom: string; score: number; bonnes: number }[];
  scores: number[];
  bonnes: number[];
  total: number;
  details?: unknown[];
  date?: string;
}

/** Soumission de question envoyée à POST /api/soumissions. */
export interface SubmissionPayload {
  id: string;
  pseudo?: string | null;
  themeId: string;
  q: string;
  reponses: string[];
  bonne: number;
  niveau: string;
  info?: string;
  date?: string;
}

export interface SubmissionsResponse {
  ok: boolean;
  soumissions: unknown[];
}

/** Réponse de GET /api/admin/check?pseudo=... : admin:true si le compte a admin=1 (table comptes). */
export interface AdminCheckResponse {
  ok: boolean;
  admin: boolean;
}

export interface GamesResponse {
  ok: boolean;
  games: unknown[];
}

/** Ligne du classement global (GET /api/classement, agrégé côté serveur sur D1). */
export interface ClassementRow {
  nom: string;
  score: number;
  bonnes: number;
  total: number;
  themeId: string | null;
  niveau: string | null;
  date: string;
}

export interface ClassementResponse {
  ok: boolean;
  rows?: ClassementRow[];
  error?: string;
}

/** Ligne de la table D1 « records ». */
export interface RecordRow {
  cle: string;
  valeur: number;
  pseudo: string | null;
  date: string;
}

export interface RecordResponse {
  ok: boolean;
  record: RecordRow | null;
}

export interface OkResponse {
  ok: boolean;
}

export interface XpResponse {
  ok: boolean;
  xp: number;
}

/** Room de duel éphémère stockée en KV (TTL 1 h), avec sa config validée serveur. */
export interface Room {
  id: string;
  createur: string | null;
  createdAt: string;
  config?: ConfigDuelClient & { format?: string };
}

export interface CreateRoomResponse {
  ok: boolean;
  id: string;
  config?: Room['config'];
}

export interface RoomResponse {
  ok: boolean;
  room: Room;
}

// Options de fetch utilisées par ce client (sous-ensemble de RequestInit — on le
// redéclare localement car ESLint (no-undef) ne connaît pas les types globaux du lib DOM).
interface AppelOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

// Erreur API avec le corps conservé : l'authentification doit pouvoir distinguer
// une connexion classique d'un compte qui attend encore son code e-mail.
export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(message: string, status: number, data: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

// Appel générique : JSON des deux côtés, header Authorization: Bearer <token> si une
// session est active, lève une ApiError avec le message serveur si !r.ok.
// Le corps est re-typé ici (r.json() renvoie Promise<any> côté lib DOM).
async function appel<T = unknown>(chemin: string, options: AppelOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  const token = tokenActuel();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const r = await fetch(`${BASE}${chemin}`, {
    ...options,
    headers,
  });
  const data = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) {
    throw new ApiError((data && data.error) || `Erreur API ${r.status}`, r.status, data);
  }
  return data as T;
}

// Stockage clé/valeur générique : miroir serveur (table D1 sync_client) du localStorage.
export const kvGet = (key: string): Promise<KvGetResponse> =>
  appel(`/kv/${encodeURIComponent(key)}`);
export const kvSet = (key: string, value: unknown): Promise<KvSetResponse> =>
  appel(`/kv/${encodeURIComponent(key)}`, {
    method: 'POST',
    body: JSON.stringify({
      value: value,
    }),
  });
export const kvDelete = (key: string): Promise<OkResponse> =>
  appel(`/kv/${encodeURIComponent(key)}`, { method: 'DELETE' });

// Santé de l'API (routes ouvertes) + stats (rooms KV, rapports CSP, hits 429).
export const apiHealth = (): Promise<HealthResponse> => appel('/health');
export const apiStats = (): Promise<StatsResponse> => appel('/stats');

// Accès admin : 200 { admin: true } si le compte DU TOKEN a admin=1 en table D1
// comptes (le pseudo vient du token, pas d'un paramètre), 401 sans session, 403 sinon.
export const apiAdminCheck = (): Promise<AdminCheckResponse> => appel('/admin/check');

// Soumissions de questions (table D1 soumissions, modération admin cross-device).
export const apiSubmissions = (etat?: string): Promise<SubmissionsResponse> =>
  appel(`/soumissions${etat ? `?etat=${encodeURIComponent(etat)}` : ''}`);
export const apiAddSubmission = (s: SubmissionPayload): Promise<AddGameResponse> =>
  appel('/soumissions', {
    method: 'POST',
    body: JSON.stringify(s),
  });
// Validation/refus d'une soumission côté serveur (admin requis) : etat -> 'validee'/'refusee'.
export const apiValidateSubmission = (id: string): Promise<OkResponse> =>
  appel('/soumissions/valider', {
    method: 'POST',
    body: JSON.stringify({ id }),
  });
export const apiRefuseSubmission = (id: string): Promise<OkResponse> =>
  appel('/soumissions/refuser', {
    method: 'POST',
    body: JSON.stringify({ id }),
  });

/** GET /api/questions?themeId=&page=&limit= : questions communautaires validées (paginé). */
export interface CommunityQuestionsResponse {
  ok: boolean;
  questions: unknown[];
  total: number;
  page: number;
  limit: number;
}
export const apiCommunityQuestions = (
  themeId?: string,
  page = 0,
  limit = 100
): Promise<CommunityQuestionsResponse> => {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (themeId) params.set('themeId', themeId);
  return appel(`/questions?${params.toString()}`);
};

// Auth (hash vérifié côté serveur, PBKDF2 en V2).
export const authSignup = (
  pseudo: string,
  email: string,
  password: string
): Promise<AuthResponse> =>
  appel('/auth/inscription', {
    method: 'POST',
    body: JSON.stringify({
      pseudo,
      email,
      password: password,
    }),
  });
export const authLogin = (pseudo: string, password: string): Promise<AuthResponse> =>
  appel('/auth/connexion', {
    method: 'POST',
    body: JSON.stringify({
      pseudo,
      password: password,
    }),
  });
export const authVerify = (pseudo: string, code: string): Promise<AuthResponse> =>
  appel('/auth/verifier', {
    method: 'POST',
    body: JSON.stringify({ pseudo, code }),
  });
export const authResend = (pseudo: string): Promise<OkResponse> =>
  appel('/auth/renvoyer', {
    method: 'POST',
    body: JSON.stringify({ pseudo }),
  });

// Parties / records / XP.
export const apiAddGame = (game: GamePayload): Promise<AddGameResponse> =>
  appel('/parties', {
    method: 'POST',
    body: JSON.stringify(game),
  });
export const apiGames = (pseudo?: string): Promise<GamesResponse> =>
  appel(`/parties${pseudo ? `?pseudo=${encodeURIComponent(pseudo)}` : ''}`);
/** GET /api/classement?mode=&niveau=&periode= : top 20 global (meilleur score par joueur). */
export const apiClassement = (
  mode: string,
  niveau?: string,
  periode?: string
): Promise<ClassementResponse> => {
  const params = new URLSearchParams({ mode });
  if (niveau && niveau !== 'tous') params.set('niveau', niveau);
  if (periode) params.set('periode', periode);
  return appel(`/classement?${params.toString()}`);
};
export const apiRecord = (key: string): Promise<RecordResponse> =>
  appel(`/records/${encodeURIComponent(key)}`);
export const apiSaveRecord = (key: string, value: number, pseudo?: string): Promise<OkResponse> =>
  appel('/records', {
    method: 'POST',
    body: JSON.stringify({
      key,
      value: value,
      pseudo,
    }),
  });
export const apiXp = (pseudo: string, themeId: string): Promise<XpResponse> =>
  appel(`/xp/${encodeURIComponent(pseudo)}/${encodeURIComponent(themeId)}`);
export const apiSaveXp = (pseudo: string, themeId: string, xp: number): Promise<OkResponse> =>
  appel('/xp', {
    method: 'POST',
    body: JSON.stringify({
      pseudo,
      themeId,
      xp,
    }),
  });

// Rooms de duel éphémères (KV) + WebSocket vers le Durable Object (V2).
// La config du duel est validée côté serveur (lireConfigDuel, duel-types.ts) :
// type 'amical' | 'classe', thème+niveau ou aléatoire. Le pseudo n'est PLUS envoyé
// dans le body : le serveur le déduit du token de session (anti-usurpation).
export interface ConfigRoomPayload {
  type?: 'amical' | 'classe';
  themeId?: string | null;
  niveau?: string | null;
  modeQuestions?: 'theme' | 'aleatoire';
}
export const apiCreateRoom = (config: ConfigRoomPayload = {}): Promise<CreateRoomResponse> =>
  appel('/room', {
    method: 'POST',
    body: JSON.stringify(config),
  });
export const apiJoinRoom = (id: string): Promise<RoomResponse> =>
  appel('/room/rejoindre', {
    method: 'POST',
    body: JSON.stringify({
      id,
    }),
  });
export const apiRoom = (id: string): Promise<RoomResponse> =>
  appel(`/room/${encodeURIComponent(id)}`);
export function apiDuelSocket(roomId: string): WebSocket {
  // Origine ws déduite de l'origine courante (via nav.js, seul habilité à lire l'URL — R5).
  // Un WebSocket navigateur ne peut pas poser de header Authorization custom : le token
  // passe en query ?token= (vérifié côté worker AVANT l'upgrade 101).
  const wsOrigin = currentOrigin().replace(/^http/, 'ws');
  const token = tokenActuel() || '';
  return new WebSocket(
    `${wsOrigin}/api/duel/${encodeURIComponent(roomId)}?token=${encodeURIComponent(token)}`
  );
}

// --- Amis & défis entre amis (V2 phase 3, routes api/amis.ts + api/defis.ts) ---
// Les pseudos échangés sont NORMALISÉS côté serveur ; pseudoAffiche = pseudo de
// comptes.pseudo pour l'affichage. Les défis créent une room KV dès l'envoi :
// l'ami accepte puis rejoint la room (même flux que le lien ?duel=<code>).

/** Fiche publique d'un joueur (liste d'amis, recherche, demandes). */
export interface FicheAmi {
  pseudo: string;
  pseudoAffiche: string;
  elo: number;
}

export interface Ami extends FicheAmi {
  id: string;
  depuis: string;
}

export interface DemandeAmi extends FicheAmi {
  id: string;
  creeLe: string;
}

export interface MoiAmis {
  pseudo: string;
  pseudoAffiche: string;
  elo: number;
  codeAmi: string;
}

export interface AmisResponse {
  ok: boolean;
  moi: MoiAmis;
  amis: Ami[];
  demandesRecues: DemandeAmi[];
  demandesEnvoyes: DemandeAmi[];
}

export interface RechercheAmiResponse {
  ok: boolean;
  trouve: boolean;
  pseudo?: string;
  pseudoNormalise?: string;
  elo?: number;
  relation?: 'aucune' | 'amis' | 'demande_envoyee' | 'demande_recue';
}

export interface DemandeAmiResponse {
  ok: boolean;
  /** true = demande réciproque acceptée automatiquement. */
  accepte?: boolean;
  ami?: FicheAmi;
}

/** Défi entre amis (table defis) : roomId = room KV créée à l'envoi. */
export interface Defi {
  id: string;
  roomId: string;
  statut: 'en_attente' | 'accepte' | 'refuse' | 'annule' | 'expire';
  de: string;
  deAffiche: string;
  vers: string;
  versAffiche: string;
  /** Pseudo d'affichage de l'autre participant (vu par le lecteur). */
  autreAffiche: string;
  themeId: string | null;
  niveau: string | null;
  modeQuestions: string;
  creeLe: string;
  expireLe: string | null;
}

export interface DefisResponse {
  ok: boolean;
  recus: Defi[];
  envoyes: Defi[];
}

export interface DefiResponse {
  ok: boolean;
  defi: Defi;
}

export interface CreerDefiResponse {
  ok: boolean;
  id: string;
  roomId: string;
}

export interface ActionDefiResponse {
  ok: boolean;
  statut?: string;
  roomId?: string;
}

export const apiAmis = (): Promise<AmisResponse> => appel('/amis');
export const apiRechercheAmi = (pseudo: string): Promise<RechercheAmiResponse> =>
  appel(`/amis/recherche?pseudo=${encodeURIComponent(pseudo)}`);
export const apiDemandeAmi = (cible: {
  pseudo?: string;
  codeAmi?: string;
}): Promise<DemandeAmiResponse> =>
  appel('/amis/demande', { method: 'POST', body: JSON.stringify(cible) });
export const apiReponseAmi = (
  id: string,
  action: 'accepte' | 'refuse'
): Promise<OkResponse> =>
  appel('/amis/reponse', { method: 'POST', body: JSON.stringify({ id, action }) });
export const apiRetirerAmi = (pseudo: string): Promise<OkResponse> =>
  appel('/amis/retirer', { method: 'POST', body: JSON.stringify({ pseudo }) });

export const apiDefis = (): Promise<DefisResponse> => appel('/defis');
export const apiCreerDefi = (payload: {
  ami: string;
  themeId?: string | null;
  niveau?: string | null;
  modeQuestions?: 'theme' | 'aleatoire';
}): Promise<CreerDefiResponse> =>
  appel('/defis', { method: 'POST', body: JSON.stringify(payload) });
export const apiDefi = (id: string): Promise<DefiResponse> =>
  appel(`/defis/${encodeURIComponent(id)}`);
export const apiAccepterDefi = (id: string): Promise<ActionDefiResponse> =>
  appel(`/defis/${encodeURIComponent(id)}/accepter`, { method: 'POST', body: '{}' });
export const apiRefuserDefi = (id: string): Promise<ActionDefiResponse> =>
  appel(`/defis/${encodeURIComponent(id)}/refuser`, { method: 'POST', body: '{}' });
export const apiAnnulerDefi = (id: string): Promise<ActionDefiResponse> =>
  appel(`/defis/${encodeURIComponent(id)}/annuler`, { method: 'POST', body: '{}' });

// --- Historique des duels & classement ELO (V2 phase 4, routes api/duels.ts) ---
// La table `duels` est écrite par le Durable Object ; ces routes sont en
// LECTURE seule. Les résumés sont orientés « vu par moi » (adversaire, scores,
// résultat, delta ELO pour moi). Le détail JSON (DetailDuel) contient les
// questions et les réponses des 2 joueurs, points par question.

/** Résumé d'un duel vu par le lecteur (miroir de resumeDuel, api/duels.ts). */
export interface DuelResume {
  id: string;
  type: string;
  themeId: string | null;
  niveau: string | null;
  statut: string;
  adversaire: string;
  adversaireAffiche: string;
  scoreMoi: number;
  scoreAdversaire: number;
  resultat: 'victoire' | 'defaite' | 'egalite' | 'en_cours' | 'annule';
  eloDelta: number | null;
  creeLe: string;
  termineLe: string | null;
}

/** Réponse d'un joueur à une question (miroir de ReponseJoueur, duel-types.ts). */
export interface DetailReponse {
  choix: number | null;
  correct: boolean;
  points: number;
  tempsMs: number;
}

/** Détail persisté d'un duel (miroir de DetailDuel, duel-types.ts). */
export interface DetailDuel {
  questions: { id?: string; q: string; themeId?: string; niveau: string; bonne: number }[];
  joueurs: {
    pseudo: string;
    pseudoAffiche: string;
    score: number;
    bonnes: number;
    reponses: DetailReponse[];
  }[];
}

export interface DuelsResponse {
  ok: boolean;
  duels: DuelResume[];
}

export interface DuelDetailResponse {
  ok: boolean;
  duel: DuelResume;
  detail: DetailDuel | null;
}

export interface DuelsAmisResponse {
  ok: boolean;
  ami: { pseudo: string; pseudoAffiche: string };
  stats: { victoires: number; defaites: number; egalites: number; total: number };
  duels: DuelResume[];
}

export interface ClassementEloRow {
  rang: number;
  pseudo: string;
  pseudoAffiche: string;
  elo: number;
  moi: boolean;
}

export interface ClassementEloResponse {
  ok: boolean;
  rows: ClassementEloRow[];
  entreAmis: boolean;
}

export const apiDuels = (): Promise<DuelsResponse> => appel('/duels');
export const apiDuelDetail = (id: string): Promise<DuelDetailResponse> =>
  appel(`/duels/${encodeURIComponent(id)}`);
export const apiDuelsAmis = (pseudo: string): Promise<DuelsAmisResponse> =>
  appel(`/duels/amis/${encodeURIComponent(pseudo)}`);
export const apiClassementElo = (amis = false): Promise<ClassementEloResponse> =>
  appel(`/classement-elo${amis ? '?amis=1' : ''}`);

/** WebSocket du matchmaking (V2 phase 5) : file d'attente des duels classés.
 *  Token en ?token= vérifié avant l'upgrade ; le pseudo et l'ELO sont déduits
 *  côté serveur (token + base D1), jamais déclarés par le client. */
export function apiMatchmakingSocket(): WebSocket {
  const wsOrigin = currentOrigin().replace(/^http/, 'ws');
  const token = tokenActuel() || '';
  return new WebSocket(`${wsOrigin}/api/matchmaking?token=${encodeURIComponent(token)}`);
}
