// duelProtocol.ts — miroir CLIENT du protocole WebSocket du duel en ligne.
// La source de vérité est le SERVEUR (durable-objects/duel-types.ts + DuelRoom.ts) :
// ce fichier répète les types échangés côté client et les helpers purs associés.
// Toute évolution du protocole se fait côté serveur PUIS ici (maintenir synchronisé).
// Module pur : aucune API DOM, testable unitairement.

import type { LevelId } from './types.js';
import type { RoundInfo } from './scoring.js';

/** Nombre de questions par duel — miroir de DUEL_QUESTIONS_EN_LIGNE (duel-types.ts). */
export const DUEL_QUESTIONS_EN_LIGNE = 10;

/** Config d'un duel côté client (validée côté serveur par lireConfigDuel). */
export interface ConfigDuelClient {
  type: 'amical' | 'classe';
  themeId: string | null;
  niveau: LevelId | null;
  modeQuestions: 'theme' | 'aleatoire';
}

/** Question proposée au serveur (avec la bonne réponse) lors du 'pret'. */
export interface QuestionDuelClient {
  id?: string;
  q: string;
  reponses: string[];
  bonne: number;
  niveau: string;
  themeId?: string;
}

/** Question reçue du serveur : SANS la bonne réponse, avec sa durée de timer. */
export interface QuestionPubliqueClient {
  index: number;
  q: string;
  reponses: string[];
  niveau: string;
  themeId?: string;
  duree: number;
  manche?: RoundInfo; // optionnel : absent chez les anciens serveurs et en classé
}

export interface JoueurPresence {
  pseudo: string;
  normalise: string;
  connecte: boolean;
  score: number;
}

export interface ReponseJoueurClient {
  choix: number | null;
  correct: boolean;
  points: number;
  tempsMs: number;
}

export interface MancheClient {
  index: number;
  bonne: number;
  reponses: Record<string, ReponseJoueurClient>;
  scores: Record<string, number>;
}

export interface ResultatDuelClient {
  vainqueur: string | null; // pseudo normalisé, 'egalite' ou null
  raisonFin: string; // 'score' | 'forfait' | 'questions_differentes' | 'corpus_different'
  scores: { pseudo: string; pseudoAffiche: string; score: number; bonnes: number }[];
}

export interface EloDuelClient {
  deltaA: number | null;
  deltaB: number | null;
}

/** Messages serveur -> client (lus par le reducer du feature duel-online). */
export type MessageServeur =
  | {
      type: 'bienvenue';
      pseudo: string;
      roomId: string;
      statut: string;
      config: ConfigDuelClient;
      seed: string;
      joueurs: JoueurPresence[];
      indexQuestion: number;
      debutQuestionLe: number | null;
      maintenantServeur: number;
      questions?: QuestionPubliqueClient[];
      scores: Record<string, number>;
      mesReponses: (ReponseJoueurClient | null)[];
      resultat?: ResultatDuelClient | null;
    }
  | { type: 'presence'; joueurs: JoueurPresence[] }
  | { type: 'initialisation'; seed: string; config: ConfigDuelClient; maintenantServeur: number }
  | { type: 'debut'; questions: QuestionPubliqueClient[]; maintenantServeur: number }
  | {
      type: 'question';
      index: number;
      question: QuestionPubliqueClient;
      debutLe: number;
      maintenantServeur: number;
    }
  | { type: 'progression'; joueurs: { pseudo: string; aRepondu: boolean; score: number }[] }
  | {
      type: 'manche';
      index: number;
      bonne: number;
      reponses: Record<string, ReponseJoueurClient>;
      scores: Record<string, number>;
    }
  | { type: 'reconnexion'; pseudo: string; jusquA: number; joueurs: JoueurPresence[] }
  | {
      type: 'fin';
      resultat: ResultatDuelClient;
      elo: EloDuelClient | null;
      maintenantServeur: number;
    }
  | { type: 'annule'; raison: string; message: string }
  | { type: 'erreur'; message: string }
  | { type: 'pong'; maintenantServeur: number };

/** Décalage d'horloge serveur − client (ms), recalculé à chaque message daté. */
export function offsetHorloge(maintenantServeur: number, maintenantClient: number): number {
  return maintenantServeur - maintenantClient;
}

/**
 * Temps restant d'une question en ms (borné à 0) : le début et la durée viennent du
 * serveur, le « maintenant » est l'horloge client CORRIGÉE par l'offset — le timer
 * affiché reste ainsi synchronisé avec le timer autoritaire du serveur.
 */
export function tempsRestantMs(
  debutLe: number,
  dureeS: number,
  offsetMs: number,
  maintenantClient: number
): number {
  const ecoule = maintenantClient + offsetMs - debutLe;
  return Math.max(0, dureeS * 1000 - ecoule);
}

/** Contexte d'entrée dans l'écran duel (navigation app/useNavigation.ts) : rejoint
 *  automatiquement la room à l'ouverture (défi entre amis accepté ou envoyé).
 *  Placé ici (lib/) car les features ne peuvent pas importer app/ (règle R4). */
export interface ContexteDuel {
  roomId: string;
  /** Défi à l'origine de la reunion : le salon d'attente surveille sa réponse. */
  defiId: string | null;
}

/** Messages du matchmaking (miroir de durable-objects/Matchmaking.ts, V2 phase 5).
 *  Le client envoie {type:'sync'} à l'ouverture (jamais d'envoi serveur pendant
 *  le handshake 101), puis {type:'annuler'} ou {type:'ping'}. */
export type MessageMatchmaking =
  | { type: 'inscrit'; position: number }
  | { type: 'apparie'; roomId: string; adversaire: { pseudoAffiche: string; elo: number } }
  | { type: 'annule' }
  | { type: 'pong'; maintenantServeur: number }
  | { type: 'erreur'; message: string };
