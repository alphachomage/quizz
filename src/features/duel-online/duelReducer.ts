// duelReducer.ts — machine à états CLIENT du duel en ligne, MODULE PUR (aucune API
// DOM/React) : transitions testables unitairement. Le hook useDuelEnLigne.ts se
// contente de câbler le WebSocket et le timer sur ce reducer.
// Protocole : src/lib/duelProtocol.ts (miroir du serveur durable-objects/).

import { offsetHorloge, tempsRestantMs } from '@lib/duelProtocol.js';
import type {
  ConfigDuelClient,
  EloDuelClient,
  JoueurPresence,
  MancheClient,
  MessageServeur,
  QuestionPubliqueClient,
  ResultatDuelClient,
} from '@lib/duelProtocol.js';

export type PhaseDuel =
  | 'lobby'
  | 'connexion'
  | 'attente'
  | 'initialisation'
  | 'partie'
  | 'resultat'
  | 'matchmaking'
  | 'erreur';

export interface EtatDuelClient {
  phase: PhaseDuel;
  roomId: string | null;
  config: ConfigDuelClient | null;
  seed: string | null;
  messageErreur: string | null;
  messageInfo: string | null;
  pseudoLocal: string | null; // pseudo NORMALISÉ (clé des scores côté serveur)
  joueurs: JoueurPresence[];
  questions: QuestionPubliqueClient[];
  indexQuestion: number;
  debutLe: number | null;
  offsetMs: number;
  dureeQuestion: number; // secondes
  maintenant: number; // horloge client, mise à jour par le tick
  scores: Record<string, number>;
  adversaireAPrepondu: boolean;
  manche: MancheClient | null; // feedback de la manche qui vient de se terminer
  mesReponses: Record<number, number>; // index de question -> choix cliqué
  pretEnvoye: boolean;
  adversaireDeconnecte: boolean;
  reconnexionEnCours: boolean;
  resultat: ResultatDuelClient | null;
  elo: EloDuelClient | null;
  /** Début de la recherche d'adversaire classée (null hors matchmaking) : le
   *  temps d'attente affiché = maintenant - matchmakingDepuis. */
  matchmakingDepuis: number | null;
}

export const etatInitialDuel: EtatDuelClient = {
  phase: 'lobby',
  roomId: null,
  config: null,
  seed: null,
  messageErreur: null,
  messageInfo: null,
  pseudoLocal: null,
  joueurs: [],
  questions: [],
  indexQuestion: -1,
  debutLe: null,
  offsetMs: 0,
  dureeQuestion: 10,
  maintenant: 0,
  scores: {},
  adversaireAPrepondu: false,
  manche: null,
  mesReponses: {},
  pretEnvoye: false,
  adversaireDeconnecte: false,
  reconnexionEnCours: false,
  resultat: null,
  elo: null,
  matchmakingDepuis: null,
};

export type ActionDuel =
  | { type: 'connexion'; roomId: string | null; config: ConfigDuelClient | null; maintenant: number }
  | { type: 'matchmaking_debut'; maintenant: number }
  | { type: 'message'; msg: MessageServeur }
  | { type: 'pret_envoye' }
  | { type: 'repondu_local'; index: number; choix: number }
  | { type: 'tick'; maintenant: number }
  | { type: 'socket_ferme' }
  | { type: 'socket_reconnecte' }
  | { type: 'erreur_locale'; message: string }
  | { type: 'erreur_lobby'; message: string }
  | { type: 'retour_lobby'; maintenant: number };

function phaseDepuisStatut(statut: string): PhaseDuel {
  if (statut === 'en_cours') return 'partie';
  if (statut === 'initialisation') return 'initialisation';
  if (statut === 'termine') return 'resultat';
  if (statut === 'annule') return 'erreur';
  return 'attente';
}

/** Applique un message serveur à l'état. Pure : aucun effet de bord. */
function appliquerMessage(etat: EtatDuelClient, msg: MessageServeur): EtatDuelClient {
  switch (msg.type) {
    case 'bienvenue': {
      const mesReponses: Record<number, number> = {};
      (msg.mesReponses || []).forEach((r, i) => {
        if (r && r.choix !== null) mesReponses[i] = r.choix;
      });
      return {
        ...etat,
        phase: phaseDepuisStatut(msg.statut),
        roomId: msg.roomId,
        config: msg.config,
        seed: msg.seed,
        pseudoLocal: msg.pseudo,
        joueurs: msg.joueurs,
        questions: msg.questions || [],
        indexQuestion: msg.indexQuestion,
        debutLe: msg.debutQuestionLe,
        offsetMs: offsetHorloge(msg.maintenantServeur, etat.maintenant),
        scores: msg.scores || {},
        mesReponses,
        resultat: msg.resultat || null,
        reconnexionEnCours: false,
        messageErreur: msg.statut === 'annule' ? 'Duel annulé.' : etat.messageErreur,
      };
    }
    case 'presence':
      return {
        ...etat,
        joueurs: msg.joueurs,
        // L'adversaire est revenu : on lève la bannière de déconnexion.
        adversaireDeconnecte: msg.joueurs.some((j) => !j.connecte),
      };
    case 'initialisation':
      return {
        ...etat,
        phase: 'initialisation',
        seed: msg.seed,
        config: msg.config,
        offsetMs: offsetHorloge(msg.maintenantServeur, etat.maintenant),
        pretEnvoye: false,
      };
    case 'debut':
      return {
        ...etat,
        phase: 'partie',
        questions: msg.questions,
        offsetMs: offsetHorloge(msg.maintenantServeur, etat.maintenant),
        messageInfo: null,
      };
    case 'question': {
      const maintenant = etat.maintenant;
      const offsetMs = offsetHorloge(msg.maintenantServeur, maintenant);
      return {
        ...etat,
        phase: 'partie',
        indexQuestion: msg.index,
        debutLe: msg.debutLe,
        offsetMs,
        dureeQuestion: msg.question.duree,
        maintenant,
        manche: null,
        adversaireAPrepondu: false,
        // La question courante est aussi dans la liste reçue au 'debut' : on la
        // remplace par la version datée du serveur (même contenu).
        questions: etat.questions.map((q, i) => (i === msg.index ? msg.question : q)),
      };
    }
    case 'progression': {
      const scores = { ...etat.scores };
      let adversaireAPrepondu = etat.adversaireAPrepondu;
      for (const j of msg.joueurs) {
        scores[j.pseudo] = j.score;
        if (j.pseudo !== etat.pseudoLocal) adversaireAPrepondu = j.aRepondu;
      }
      return { ...etat, scores, adversaireAPrepondu };
    }
    case 'manche':
      return {
        ...etat,
        manche: {
          index: msg.index,
          bonne: msg.bonne,
          reponses: msg.reponses,
          scores: msg.scores,
        },
        scores: msg.scores,
      };
    case 'reconnexion':
      return { ...etat, adversaireDeconnecte: true, joueurs: msg.joueurs };
    case 'fin':
      return {
        ...etat,
        phase: 'resultat',
        resultat: msg.resultat,
        elo: msg.elo,
        offsetMs: offsetHorloge(msg.maintenantServeur, etat.maintenant),
        reconnexionEnCours: false,
        adversaireDeconnecte: false,
      };
    case 'annule':
      return { ...etat, phase: 'erreur', messageErreur: msg.message };
    case 'erreur':
      return { ...etat, messageInfo: msg.message };
    case 'pong':
      return { ...etat, offsetMs: offsetHorloge(msg.maintenantServeur, etat.maintenant || Date.now()) };
    default:
      return etat;
  }
}

export function duelReducer(etat: EtatDuelClient, action: ActionDuel): EtatDuelClient {
  switch (action.type) {
    case 'connexion':
      return {
        ...etatInitialDuel,
        phase: 'connexion',
        roomId: action.roomId,
        config: action.config,
        maintenant: action.maintenant,
      };
    case 'matchmaking_debut':
      // Entrée dans la file de matchmaking classé (phase dedicated + horodatage
      // pour l'affichage du temps d'attente ; le tick met à jour `maintenant`).
      return {
        ...etatInitialDuel,
        phase: 'matchmaking',
        matchmakingDepuis: action.maintenant,
        maintenant: action.maintenant,
      };
    case 'message':
      return appliquerMessage(etat, action.msg);
    case 'pret_envoye':
      return { ...etat, pretEnvoye: true };
    case 'repondu_local':
      return {
        ...etat,
        mesReponses: { ...etat.mesReponses, [action.index]: action.choix },
        messageInfo: null,
      };
    case 'tick':
      return { ...etat, maintenant: action.maintenant };
    case 'socket_ferme':
      // Fermeture inattendue pendant un duel actif : le hook tente UNE reconnexion.
      if (etat.phase === 'partie' || etat.phase === 'initialisation' || etat.phase === 'attente') {
        return { ...etat, reconnexionEnCours: true };
      }
      return etat;
    case 'socket_reconnecte':
      return { ...etat, reconnexionEnCours: false };
    case 'erreur_locale':
      return { ...etat, phase: 'erreur', messageErreur: action.message, reconnexionEnCours: false };
    case 'erreur_lobby':
      // Erreur AVANT le duel (saisie invalide, room inconnue, création impossible) :
      // message inline au lobby ; si on était en 'connexion', on y retourne.
      return {
        ...etat,
        phase: etat.phase === 'connexion' ? 'lobby' : etat.phase,
        messageErreur: action.message,
        reconnexionEnCours: false,
      };
    case 'retour_lobby':
      return { ...etatInitialDuel, maintenant: action.maintenant };
    default:
      return etat;
  }
}

/** L'adversaire du joueur local (presence), ou null s'il n'est pas encore là. */
export function adversaireDe(etat: EtatDuelClient): JoueurPresence | null {
  return etat.joueurs.find((j) => j.normalise !== etat.pseudoLocal) || null;
}

/** Temps restant de la question courante en ms (selector pur, borné à 0). */
export function tempsRestantCourant(etat: EtatDuelClient): number {
  if (etat.debutLe === null || etat.phase !== 'partie') return 0;
  return tempsRestantMs(etat.debutLe, etat.dureeQuestion, etat.offsetMs, etat.maintenant);
}
