// duel-types.ts — types, constantes et validations du duel en ligne, partagés entre
// le moteur (duel-engine.ts), le Durable Object (DuelRoom.ts), les routes (api/room.ts)
// et les tests. Identifiants métier en français, comme le reste du serveur (api/,
// durable-objects/) ; commentaires en français (règle 2).

import { dureePourNiveau, type RoundInfo } from '../src/lib/scoring.js';

export const DUEL_QUESTIONS_EN_LIGNE = 10; // questions par duel en ligne (décision client)
export const RECONNEXION_MS = 25_000; // 1 reconnexion de 25 s par joueur et par duel
export const PAUSE_ENTRE_QUESTIONS_MS = 2_500; // feedback de manche avant la question suivante
export const INITIALISATION_MS = 60_000; // délai max pour que les 2 joueurs envoient leur tirage
export const STREAK_BONUS_MAX = 10; // bonus de série plafonné (règles docs/jeu.md)
export const VERSION_SCORING_DUEL = 2; // 2 = manches solo en amical ; absence = barème historique
export const TAILLE_MESSAGE_MAX = 64 * 1024; // plafond d'un message WebSocket entrant (anti-abus)

export type TypeDuel = 'amical' | 'classe'; // 'classe' = ELO (matchmaking), 'amical' = hors ELO
export type FormatDuel = 'simultane' | 'tour_par_tour' | 'asynchrone'; // seuls 'simultane' est actif
export type ModeQuestions = 'theme' | 'aleatoire';
export type StatutDuel = 'attente' | 'initialisation' | 'en_cours' | 'termine' | 'annule';
export type RaisonFin = 'score' | 'forfait' | 'questions_differentes' | 'corpus_different';

/** Config d'un duel, choisie à la création de la room (POST /api/room). */
export interface ConfigDuel {
  type: TypeDuel;
  format: FormatDuel;
  themeId: string | null; // null = tous thèmes (tirage aléatoire)
  niveau: string | null; // 'facile' | 'moyen' | 'dur' | null = tous niveaux
  modeQuestions: ModeQuestions;
}

/** Config d'une room créée avant la V2 duel (sans config en KV). */
export function configDuelParDefaut(): ConfigDuel {
  return { type: 'amical', format: 'simultane', themeId: null, niveau: null, modeQuestions: 'aleatoire' };
}

/** Valide le body de POST /api/room. Renvoie la config ou un message d'erreur. */
export function lireConfigDuel(body: Record<string, unknown> | null): ConfigDuel | string {
  const b = body ?? {};
  const type = b.type ?? 'amical';
  if (type !== 'amical' && type !== 'classe') return 'Type de duel inconnu.';
  const format = b.format ?? 'simultane';
  if (format !== 'simultane') return 'Seul le format simultané est disponible pour le moment.';
  const modeQuestions = b.modeQuestions ?? (b.themeId ? 'theme' : 'aleatoire');
  if (modeQuestions !== 'theme' && modeQuestions !== 'aleatoire') return 'Mode de questions inconnu.';
  const themeId = modeQuestions === 'theme' ? String(b.themeId ?? '') : null;
  if (modeQuestions === 'theme' && !themeId) return 'Thème requis pour un duel à thème.';
  const niveauBrut = b.niveau ?? null;
  const niveau = niveauBrut === null ? null : String(niveauBrut);
  if (niveau !== null && !['facile', 'moyen', 'dur'].includes(niveau)) return 'Niveau inconnu.';
  return { type, format, themeId, niveau, modeQuestions };
}

/** Une question côté SERVEUR : contient `bonne`, jamais diffusée telle quelle aux clients. */
export interface QuestionDuel {
  id?: string;
  q: string;
  reponses: string[];
  bonne: number;
  niveau: string;
  themeId?: string;
}

/** Une question diffusée aux clients : SANS la bonne réponse, avec sa durée de timer. */
export interface QuestionPublique {
  index: number;
  q: string;
  reponses: string[];
  niveau: string;
  themeId?: string;
  duree: number; // secondes (10 s, +3 s si niveau « dur »)
  manche?: RoundInfo; // annoncée en amical ; absente en classé et chez les anciens serveurs
}

export function questionPublique(q: QuestionDuel, index: number, manche?: RoundInfo): QuestionPublique {
  return {
    index,
    q: q.q,
    reponses: q.reponses,
    niveau: q.niveau,
    themeId: q.themeId,
    duree: dureePourNiveau(q.niveau),
    ...(manche ? { manche } : {}),
  };
}

/** Réponse d'un joueur à une question (enregistrée côté serveur, source de l'historique). */
export interface ReponseJoueur {
  choix: number | null; // null = temps écoulé sans réponse
  correct: boolean;
  points: number;
  tempsMs: number; // mesuré par le SERVEUR (jamais le temps déclarée par le client)
}

export interface JoueurDuel {
  pseudo: string; // pseudo NORMALISÉ (clé, jointures D1)
  pseudoAffiche: string; // pseudo tel qu'affiché
  connecte: boolean;
  score: number;
  bonnes: number;
  streak: number; // série de bonnes réponses en cours
  reconnexionsUtilisees: number; // 0 ou 1 (1 reconnexion de 25 s par duel)
  reponses: ReponseJoueur[]; // indexée par index de question (trous possible)
}

/** État complet du duel, sérialisable tel quel dans le storage du Durable Object. */
export interface EtatDuel {
  config: ConfigDuel;
  versionScoring?: number; // absent dans les anciennes rooms : conserve leur barème jusqu'à la fin
  seed: string; // graine serveur du tirage (les 2 clients tirent la même série)
  statut: StatutDuel;
  joueurs: JoueurDuel[]; // 0 à 2, dans l'ordre d'arrivée
  questions: QuestionDuel[]; // vérité serveur, remplie à la fin de l'initialisation
  propositions: Record<string, QuestionDuel[]>; // tirage proposé par chaque client (comparé)
  corpusRecus: Record<string, string>; // pseudo -> version de corpus déclarée
  indexQuestion: number; // -1 avant le départ
  debutQuestionLe: number | null; // timestamp serveur du début de la question courante
  vainqueur: string | null; // pseudo normalisé, 'egalite' ou null
  raisonFin: RaisonFin | null;
  creeLe: string;
  termineLe: string | null;
}

export interface MancheResultat {
  index: number;
  bonne: number;
  reponses: Record<string, ReponseJoueur>; // pseudo normalisé -> réponse
  scores: Record<string, number>;
}

/** Détail persisté dans duels.detail (historique entre amis, points par question). */
export interface DetailDuel {
  questions: { id?: string; q: string; themeId?: string; niveau: string; bonne: number }[];
  joueurs: {
    pseudo: string;
    pseudoAffiche: string;
    score: number;
    bonnes: number;
    reponses: ReponseJoueur[];
  }[];
}

export interface ResultatDuel {
  vainqueur: string | null;
  raisonFin: RaisonFin;
  scores: { pseudo: string; pseudoAffiche: string; score: number; bonnes: number }[];
  detail: DetailDuel;
}

/**
 * Valide la FORME des questions proposées par un client (anti-abus : un client
 * malveillant ne doit pas pouvoir faire stocker n'importe quoi). Renvoie un message
 * d'erreur ou null si c'est valide. Le FOND (bonne réponse exacte) est garanti par
 * la comparaison des tirages des 2 clients, pas par cette validation.
 */
export function validerQuestionsDuel(questions: unknown): string | null {
  if (!Array.isArray(questions)) return 'Questions invalides.';
  if (questions.length !== DUEL_QUESTIONS_EN_LIGNE) {
    return `Le duel attend exactement ${DUEL_QUESTIONS_EN_LIGNE} questions.`;
  }
  for (const q of questions as Record<string, unknown>[]) {
    if (!q || typeof q !== 'object') return 'Question invalide.';
    if (typeof q.q !== 'string' || !q.q || q.q.length > 500) return 'Énoncé de question invalide.';
    if (!Array.isArray(q.reponses) || q.reponses.length < 2 || q.reponses.length > 6) {
      return 'Réponses invalides.';
    }
    if (!q.reponses.every((r) => typeof r === 'string' && r.length > 0 && r.length <= 200)) {
      return 'Réponses invalides.';
    }
    if (typeof q.bonne !== 'number' || !Number.isInteger(q.bonne) || q.bonne < 0 || q.bonne >= q.reponses.length) {
      return 'Index de bonne réponse invalide.';
    }
    if (typeof q.niveau !== 'string' || !['facile', 'moyen', 'dur'].includes(q.niveau)) {
      return 'Niveau de question invalide.';
    }
    if (q.id !== undefined && typeof q.id !== 'string') return 'Identifiant de question invalide.';
    if (q.themeId !== undefined && typeof q.themeId !== 'string') return 'Thème de question invalide.';
  }
  return null;
}

/**
 * Forme canonique d'un tirage pour comparer les propositions des 2 clients :
 * l'ordre des clés JSON ne compte pas, seuls les valeurs métier comptent.
 */
export function canoniqueQuestions(questions: QuestionDuel[]): string {
  return JSON.stringify(
    questions.map((q) => [q.id ?? null, q.q, q.reponses, q.bonne, q.niveau, q.themeId ?? null])
  );
}
