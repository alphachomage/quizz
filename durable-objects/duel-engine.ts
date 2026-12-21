// duel-engine.ts — machine à états du duel en ligne, MODULE PUR (aucune API
// Cloudflare ni DOM) : testée unitairement sans workerd. Le Durable Object
// (DuelRoom.ts) se contente de persister l'état, transporter les messages
// WebSocket et poser les alarms (minuteurs).
//
// Règles (validées par le client, documentées dans docs/jeu.md) :
// - 10 questions identiques pour les 2 joueurs, jouées en SIMULTANÉ.
// - Le SERVEUR fait foi (anti-triche) : les 2 clients proposent leur tirage
//   (graine serveur commune), le serveur compare les 2 propositions, diffuse le
//   set retenu SANS la bonne réponse, vérifie chaque réponse et calcule les
//   scores. Le temps de réponse est mesuré par le serveur, jamais déclaré.
// - Score amical : mêmes manches que le solo (roundInfo, 2 dernières questions x2
//   sur 10) + bonus de série plafonné à +10 après le x2. Le classé reste sans x2.
// - Déconnexion : 1 reconnexion de 25 s par joueur et par duel, ensuite forfait.
// - Types : 'amical' (entre amis, hors ELO) et 'classe' (matchmaking, ELO).
// - Formats 'tour_par_tour' et 'asynchrone' prévus (colonne format en base)
//   mais non actifs : lireConfigDuel les refuse pour l'instant.

import { pointsFor, dureePourNiveau, roundInfo, type RoundInfo } from '../src/lib/scoring.js';
import {
  RECONNEXION_MS,
  STREAK_BONUS_MAX,
  VERSION_SCORING_DUEL,
  canoniqueQuestions,
  questionPublique,
  validerQuestionsDuel,
} from './duel-types.js';
import type {
  ConfigDuel,
  EtatDuel,
  JoueurDuel,
  MancheResultat,
  QuestionDuel,
  QuestionPublique,
  RaisonFin,
  ResultatDuel,
  ReponseJoueur,
} from './duel-types.js';

export interface ResultatAction {
  ok: boolean;
  erreur?: string;
}

export class DuelEngine {
  etat: EtatDuel;

  constructor(config: ConfigDuel, seed: string, creeLe = new Date().toISOString()) {
    this.etat = {
      config,
      versionScoring: VERSION_SCORING_DUEL,
      seed,
      statut: 'attente',
      joueurs: [],
      questions: [],
      propositions: {},
      corpusRecus: {},
      indexQuestion: -1,
      debutQuestionLe: null,
      vainqueur: null,
      raisonFin: null,
      creeLe,
      termineLe: null,
    };
  }

  /** Réhydratation depuis l'état persisté (storage du DO). */
  static depuisJSON(etat: EtatDuel): DuelEngine {
    const moteur = Object.create(DuelEngine.prototype) as DuelEngine;
    moteur.etat = etat;
    return moteur;
  }

  private joueur(pseudo: string): JoueurDuel | undefined {
    return this.etat.joueurs.find((j) => j.pseudo === pseudo);
  }
  private autre(pseudo: string): JoueurDuel | undefined {
    return this.etat.joueurs.find((j) => j.pseudo !== pseudo);
  }
  private enJeu(): boolean {
    return this.etat.statut === 'initialisation' || this.etat.statut === 'en_cours';
  }

  /** Rejoint la room. À 2 joueurs, passe en phase de tirage ('initialisation'). */
  ajouterJoueur(pseudo: string, pseudoAffiche: string): ResultatAction {
    if (this.etat.statut !== 'attente') return { ok: false, erreur: 'Ce duel a déjà commencé.' };
    if (this.joueur(pseudo)) return { ok: false, erreur: 'Ce pseudo est déjà dans la room.' };
    if (this.etat.joueurs.length >= 2) return { ok: false, erreur: 'Room pleine.' };
    this.etat.joueurs.push({
      pseudo,
      pseudoAffiche,
      connecte: true,
      score: 0,
      bonnes: 0,
      streak: 0,
      reconnexionsUtilisees: 0,
      reponses: [],
    });
    if (this.etat.joueurs.length === 2) this.etat.statut = 'initialisation';
    return { ok: true };
  }

  /**
   * Tirage proposé par un client (phase 'initialisation'). Quand les 2 propositions
   * sont reçues : versions de corpus identiques ET tirages identiques -> le duel
   * démarre sur ce set (vérité serveur) ; sinon le duel est annulé. Un client qui
   * triche sa proposition provoque une annulation, jamais un avantage.
   */
  recevoirQuestions(
    pseudo: string,
    questions: QuestionDuel[],
    corpusVersion: string,
    maintenant: number
  ): ResultatAction & { debut?: boolean; annule?: RaisonFin } {
    if (this.etat.statut !== 'initialisation') return { ok: false, erreur: 'Phase de tirage terminée.' };
    if (!this.joueur(pseudo)) return { ok: false, erreur: 'Joueur inconnu.' };
    if (this.etat.propositions[pseudo]) return { ok: false, erreur: 'Tirage déjà reçu.' };
    const invalide = validerQuestionsDuel(questions);
    if (invalide) return { ok: false, erreur: invalide };
    this.etat.propositions[pseudo] = questions;
    this.etat.corpusRecus[pseudo] = corpusVersion;
    const pseudos = this.etat.joueurs.map((j) => j.pseudo);
    if (!pseudos.every((p) => this.etat.propositions[p])) return { ok: true }; // attend l'autre
    const [a, b] = pseudos;
    if (this.etat.corpusRecus[a] !== this.etat.corpusRecus[b]) {
      this.terminer('corpus_different', maintenant);
      return { ok: true, annule: 'corpus_different' };
    }
    if (canoniqueQuestions(this.etat.propositions[a]) !== canoniqueQuestions(this.etat.propositions[b])) {
      this.terminer('questions_differentes', maintenant);
      return { ok: true, annule: 'questions_differentes' };
    }
    this.etat.questions = this.etat.propositions[a];
    this.etat.statut = 'en_cours';
    this.etat.indexQuestion = 0;
    this.etat.debutQuestionLe = maintenant;
    return { ok: true, debut: true };
  }

  private infoManche(index: number): RoundInfo | undefined {
    // Une room persistée sans version garde l'ancien barème : jamais de changement en cours de partie.
    if (
      this.etat.config.type !== 'amical' ||
      (this.etat.versionScoring ?? 0) < VERSION_SCORING_DUEL
    ) {
      return undefined;
    }
    return roundInfo(index, this.etat.questions.length);
  }

  /** Questions diffusables aux clients (sans la bonne réponse). */
  questionsPubliques(): QuestionPublique[] {
    return this.etat.questions.map((q, i) => questionPublique(q, i, this.infoManche(i)));
  }

  questionCourante(): { index: number; question: QuestionPublique; debutLe: number } | null {
    if (this.etat.statut !== 'en_cours' || this.etat.debutQuestionLe === null) return null;
    const q = this.etat.questions[this.etat.indexQuestion];
    if (!q) return null;
    return {
      index: this.etat.indexQuestion,
      question: questionPublique(q, this.etat.indexQuestion, this.infoManche(this.etat.indexQuestion)),
      debutLe: this.etat.debutQuestionLe,
    };
  }

  private tousOntRepondu(index: number): boolean {
    return this.etat.joueurs.every((j) => j.reponses[index] !== undefined);
  }

  /**
   * Enregistre une réponse. Le temps est mesuré par le SERVEUR (maintenant -
   * debutQuestionLe) : un client ne peut pas se déclarer une réponse instantanée.
   */
  repondre(
    pseudo: string,
    index: number,
    choix: unknown,
    maintenant: number
  ): ResultatAction & { mancheTerminee?: boolean } {
    if (this.etat.statut !== 'en_cours') return { ok: false, erreur: 'Le duel n’est pas en cours.' };
    const j = this.joueur(pseudo);
    if (!j) return { ok: false, erreur: 'Joueur inconnu.' };
    if (index !== this.etat.indexQuestion) return { ok: false, erreur: 'Question incorrecte.' };
    const q = this.etat.questions[index];
    if (
      typeof choix !== 'number' ||
      !Number.isInteger(choix) ||
      choix < 0 ||
      choix >= q.reponses.length
    ) {
      return { ok: false, erreur: 'Réponse invalide.' };
    }
    if (j.reponses[index]) return { ok: false, erreur: 'Déjà répondu.' };
    const duree = dureePourNiveau(q.niveau);
    const tempsMs = Math.max(0, maintenant - (this.etat.debutQuestionLe ?? maintenant));
    const correct = choix === q.bonne;
    let points = 0;
    if (correct) {
      j.streak += 1;
      j.bonnes += 1;
      const bonusManche = this.infoManche(index)?.bonus ?? false;
      // Comme en solo : le bonus de série est additif APRÈS le x2 de manche.
      points =
        pointsFor(true, tempsMs / 1000, bonusManche, duree) + Math.min(j.streak - 1, STREAK_BONUS_MAX);
    } else {
      j.streak = 0;
    }
    j.score += points;
    j.reponses[index] = { choix, correct, points, tempsMs };
    return { ok: true, mancheTerminee: this.tousOntRepondu(index) };
  }

  /** Fin du timer de la question (alarm du DO) : les absents marquent 0, série perdue. */
  expirerQuestion(): void {
    const index = this.etat.indexQuestion;
    if (this.etat.statut !== 'en_cours' || index < 0) return;
    const q = this.etat.questions[index];
    if (!q) return;
    const duree = dureePourNiveau(q.niveau);
    for (const j of this.etat.joueurs) {
      if (!j.reponses[index]) {
        j.streak = 0;
        j.reponses[index] = { choix: null, correct: false, points: 0, tempsMs: duree * 1000 };
      }
    }
  }

  /** Résultat de la manche courante, à diffuser aux 2 joueurs. */
  resultatManche(): MancheResultat {
    const index = this.etat.indexQuestion;
    const q = this.etat.questions[index];
    const reponses: Record<string, ReponseJoueur> = {};
    const scores: Record<string, number> = {};
    for (const j of this.etat.joueurs) {
      const r = j.reponses[index];
      if (r) reponses[j.pseudo] = r;
      scores[j.pseudo] = j.score;
    }
    return { index, bonne: q ? q.bonne : -1, reponses, scores };
  }

  /** Passe à la question suivante ; termine le duel après la dernière. */
  questionSuivante(maintenant: number): { fin: boolean } {
    this.etat.indexQuestion += 1;
    if (this.etat.indexQuestion >= this.etat.questions.length) {
      this.terminer('score', maintenant);
      return { fin: true };
    }
    this.etat.debutQuestionLe = maintenant;
    return { fin: false };
  }

  /**
   * Déconnexion d'un joueur. En 'attente' : il est retiré de la room. En jeu :
   * 1re déconnexion -> délai de reconnexion de 25 s ; 2e -> forfait immédiat.
   */
  deconnecter(
    pseudo: string,
    maintenant: number
  ): { effet: 'retire' | 'delai' | 'forfait' | 'rien'; jusquA?: number } {
    const j = this.joueur(pseudo);
    if (!j) return { effet: 'rien' };
    if (this.etat.statut === 'attente') {
      this.etat.joueurs = this.etat.joueurs.filter((x) => x.pseudo !== pseudo);
      return { effet: 'retire' };
    }
    if (!this.enJeu()) return { effet: 'rien' };
    if (!j.connecte) return { effet: 'rien' }; // event en double (error + close) : ne compte pas 2 fois
    j.connecte = false;
    if (j.reconnexionsUtilisees === 0) {
      j.reconnexionsUtilisees = 1;
      return { effet: 'delai', jusquA: maintenant + RECONNEXION_MS };
    }
    this.terminer('forfait', maintenant, this.autre(pseudo)?.pseudo ?? null);
    return { effet: 'forfait' };
  }

  /** Reconnexion dans le délai : le joueur retrouve sa place et son score. */
  reconnecter(pseudo: string): ResultatAction {
    const j = this.joueur(pseudo);
    if (!j) return { ok: false, erreur: 'Joueur inconnu de ce duel.' };
    j.connecte = true;
    return { ok: true };
  }

  /** Expiration du délai de reconnexion (alarm du DO) : forfait par absence. */
  expirerReconnexion(pseudo: string, maintenant: number): boolean {
    const j = this.joueur(pseudo);
    if (!j || j.connecte || !this.enJeu()) return false;
    this.terminer('forfait', maintenant, this.autre(pseudo)?.pseudo ?? null);
    return true;
  }

  /**
   * Délai d'initialisation dépassé (alarm du DO) : un joueur connecté qui n'envoie
   * jamais son tirage ne doit pas bloquer la room indéfiniment. Le joueur prêt
   * gagne par forfait ; si personne n'a proposé (ou les deux), duel nul.
   */
  forfaitInitialisation(maintenant: number): boolean {
    if (this.etat.statut !== 'initialisation') return false;
    const prets = this.etat.joueurs.filter((j) => this.etat.propositions[j.pseudo]);
    this.terminer('forfait', maintenant, prets.length === 1 ? prets[0].pseudo : null);
    return true;
  }

  /** Abandon volontaire (bouton « Quitter ») : forfait immédiat en jeu. */
  abandonner(pseudo: string, maintenant: number): { forfait: boolean } {
    if (this.etat.statut === 'attente') {
      this.etat.joueurs = this.etat.joueurs.filter((x) => x.pseudo !== pseudo);
      return { forfait: false };
    }
    if (!this.enJeu()) return { forfait: false };
    const j = this.joueur(pseudo);
    if (j) j.connecte = false;
    this.terminer('forfait', maintenant, this.autre(pseudo)?.pseudo ?? null);
    return { forfait: true };
  }

  private terminer(raisonFin: RaisonFin, maintenant: number, vainqueur?: string | null): void {
    if (this.etat.statut === 'termine' || this.etat.statut === 'annule') return;
    this.etat.statut = raisonFin === 'score' || raisonFin === 'forfait' ? 'termine' : 'annule';
    this.etat.raisonFin = raisonFin;
    this.etat.termineLe = new Date(maintenant).toISOString();
    if (raisonFin === 'score') {
      const [a, b] = this.etat.joueurs;
      this.etat.vainqueur =
        !a || !b ? null : a.score === b.score ? 'egalite' : a.score > b.score ? a.pseudo : b.pseudo;
    } else if (raisonFin === 'forfait') {
      this.etat.vainqueur = vainqueur ?? null;
    }
  }

  /** Résultat final (scores + détail pour la table duels.detail), si le duel est fini. */
  resultat(): ResultatDuel | null {
    if ((this.etat.statut !== 'termine' && this.etat.statut !== 'annule') || !this.etat.raisonFin) {
      return null;
    }
    return {
      vainqueur: this.etat.vainqueur,
      raisonFin: this.etat.raisonFin,
      scores: this.etat.joueurs.map((j) => ({
        pseudo: j.pseudo,
        pseudoAffiche: j.pseudoAffiche,
        score: j.score,
        bonnes: j.bonnes,
      })),
      detail: {
        questions: this.etat.questions.map((q) => ({
          id: q.id,
          q: q.q,
          themeId: q.themeId,
          niveau: q.niveau,
          bonne: q.bonne,
        })),
        joueurs: this.etat.joueurs.map((j) => ({
          pseudo: j.pseudo,
          pseudoAffiche: j.pseudoAffiche,
          score: j.score,
          bonnes: j.bonnes,
          reponses: j.reponses,
        })),
      },
    };
  }
}
