// Tests du moteur de duel en ligne (durable-objects/duel-engine.ts), module pur :
// machine à états complète sans workerd — rejoint, tirage comparé, réponses scorées
// par le serveur, timeouts, reconnexion 25 s une fois, forfait, résultat.
import { describe, expect, it } from 'vitest';
import { DuelEngine } from '../../../durable-objects/duel-engine.js';
import {
  DUEL_QUESTIONS_EN_LIGNE,
  RECONNEXION_MS,
} from '../../../durable-objects/duel-types.js';
import type { ConfigDuel, QuestionDuel, TypeDuel } from '../../../durable-objects/duel-types.js';
import { pointsFor } from '../../../src/lib/scoring.js';

const CONFIG: ConfigDuel = {
  type: 'amical',
  format: 'simultane',
  themeId: null,
  niveau: null,
  modeQuestions: 'aleatoire',
};

function questionsFactices(n = DUEL_QUESTIONS_EN_LIGNE, niveau = 'facile'): QuestionDuel[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `q-${i}`,
    q: `Question ${i} ?`,
    reponses: ['a', 'b', 'c', 'd'],
    bonne: i % 4,
    niveau,
    themeId: 'test',
  }));
}

function moteurPret(type: TypeDuel = 'amical'): DuelEngine {
  const m = new DuelEngine({ ...CONFIG, type }, 'seed-test', '2026-01-01T00:00:00.000Z');
  expect(m.ajouterJoueur('alice', 'Alice').ok).toBe(true);
  expect(m.ajouterJoueur('bob', 'Bob').ok).toBe(true);
  return m;
}

function moteurEnCours(niveau = 'facile', type: TypeDuel = 'amical'): { m: DuelEngine; t0: number } {
  const m = moteurPret(type);
  const t0 = 1_000_000;
  expect(m.recevoirQuestions('alice', questionsFactices(DUEL_QUESTIONS_EN_LIGNE, niveau), 'v1', t0).ok).toBe(true);
  const r = m.recevoirQuestions('bob', questionsFactices(DUEL_QUESTIONS_EN_LIGNE, niveau), 'v1', t0);
  expect(r.debut).toBe(true);
  return { m, t0 };
}

describe('constantes (décisions client)', () => {
  it('10 questions par duel, reconnexion de 25 s', () => {
    expect(DUEL_QUESTIONS_EN_LIGNE).toBe(10);
    expect(RECONNEXION_MS).toBe(25_000);
  });
});

describe('ajout des joueurs', () => {
  it('passe en initialisation à 2 joueurs, refuse les doublons et les arrivées tardives', () => {
    const m = new DuelEngine(CONFIG, 'seed');
    expect(m.etat.statut).toBe('attente');
    expect(m.ajouterJoueur('alice', 'Alice').ok).toBe(true);
    expect(m.ajouterJoueur('alice', 'Alice').ok).toBe(false); // doublon
    expect(m.ajouterJoueur('bob', 'Bob').ok).toBe(true);
    expect(m.etat.statut).toBe('initialisation');
    expect(m.ajouterJoueur('carol', 'Carol').ok).toBe(false); // duel déjà lancé
  });
});

describe('tirage comparé des 2 clients (anti-triche)', () => {
  it('refuse un tirage hors phase initialisation', () => {
    const m = new DuelEngine(CONFIG, 'seed');
    m.ajouterJoueur('alice', 'Alice');
    const r = m.recevoirQuestions('alice', questionsFactices(), 'v1', 0);
    expect(r.ok).toBe(false);
  });

  it('démarre quand les 2 tirages sont identiques, même avec un ordre de clés différent', () => {
    const m = moteurPret();
    const t0 = 500;
    expect(m.recevoirQuestions('alice', questionsFactices(), 'v1', t0).debut).toBeUndefined();
    // Bob renvoie les MÊMES questions mais avec les clés dans un autre ordre :
    // la comparaison canonique ne doit pas dépendre de l'ordre des clés JSON.
    const desordonnees = questionsFactices().map((q) => ({
      niveau: q.niveau,
      themeId: q.themeId,
      bonne: q.bonne,
      reponses: q.reponses,
      q: q.q,
      id: q.id,
    }));
    const r = m.recevoirQuestions('bob', desordonnees, 'v1', t0);
    expect(r.debut).toBe(true);
    expect(m.etat.statut).toBe('en_cours');
    expect(m.etat.indexQuestion).toBe(0);
    expect(m.etat.debutQuestionLe).toBe(t0);
    expect(m.etat.questions).toHaveLength(DUEL_QUESTIONS_EN_LIGNE);
  });

  it('annule si les tirages diffèrent (un client triche sa proposition)', () => {
    const m = moteurPret();
    m.recevoirQuestions('alice', questionsFactices(), 'v1', 0);
    const trichees = questionsFactices();
    trichees[0] = { ...trichees[0], bonne: (trichees[0].bonne + 1) % 4 };
    const r = m.recevoirQuestions('bob', trichees, 'v1', 0);
    expect(r.annule).toBe('questions_differentes');
    expect(m.etat.statut).toBe('annule');
    expect(m.resultat()?.raisonFin).toBe('questions_differentes');
  });

  it('annule si les versions de corpus diffèrent', () => {
    const m = moteurPret();
    m.recevoirQuestions('alice', questionsFactices(), 'v1', 0);
    const r = m.recevoirQuestions('bob', questionsFactices(), 'v2', 0);
    expect(r.annule).toBe('corpus_different');
    expect(m.etat.statut).toBe('annule');
  });

  it('valide la forme des questions et refuse un double envoi', () => {
    const m = moteurPret();
    expect(m.recevoirQuestions('alice', questionsFactices(9), 'v1', 0).ok).toBe(false);
    const invalides = questionsFactices();
    invalides[0] = { ...invalides[0], bonne: 99 };
    expect(m.recevoirQuestions('alice', invalides, 'v1', 0).ok).toBe(false);
    expect(m.recevoirQuestions('alice', questionsFactices(), 'v1', 0).ok).toBe(true);
    expect(m.recevoirQuestions('alice', questionsFactices(), 'v1', 0).ok).toBe(false); // double envoi
  });
});

describe('réponses scorées par le serveur', () => {
  it('calcule pointsFor + bonus de série, avec le temps MESURÉ par le serveur', () => {
    const { m, t0 } = moteurEnCours();
    // Question 0 (bonne = 0) : Alice répond en 1 s, Bob en 2 s.
    const ra = m.repondre('alice', 0, 0, t0 + 1000);
    expect(ra.ok).toBe(true);
    expect(ra.mancheTerminee).toBe(false);
    const rb = m.repondre('bob', 0, 0, t0 + 2000);
    expect(rb.mancheTerminee).toBe(true);
    const alice = m.etat.joueurs[0];
    const bob = m.etat.joueurs[1];
    expect(alice.reponses[0].points).toBe(pointsFor(true, 1, false, 10)); // 19
    expect(bob.reponses[0].points).toBe(pointsFor(true, 2, false, 10)); // 18
    expect(alice.reponses[0].tempsMs).toBe(1000); // temps serveur, pas déclaré
    // Question suivante : Alice enchaîne -> streak 2 -> +1 de bonus.
    m.questionSuivante(t0 + 3000);
    m.repondre('alice', 1, 1, t0 + 4000); // bonne = 1
    expect(m.etat.joueurs[0].reponses[1].points).toBe(pointsFor(true, 1, false, 10) + 1);
    expect(m.etat.joueurs[0].streak).toBe(2);
  });

  it('plafonne les points à 10 minimum même très en retard, et reset la série sur erreur', () => {
    const { m, t0 } = moteurEnCours();
    m.repondre('alice', 0, 0, t0 + 60_000); // 60 s : pointsFor plancher à 10
    expect(m.etat.joueurs[0].reponses[0].points).toBe(10);
    m.repondre('bob', 0, 3, t0 + 1000); // mauvaise réponse (bonne = 0)
    expect(m.etat.joueurs[1].reponses[0].points).toBe(0);
    expect(m.etat.joueurs[1].streak).toBe(0);
    expect(m.etat.joueurs[1].bonnes).toBe(0);
  });

  it('applique la durée majorée des questions « dur » (13 s) dans le calcul', () => {
    const { m, t0 } = moteurEnCours('dur');
    m.repondre('alice', 0, 0, t0 + 6500); // 6,5 s sur 13 s -> échelle 10/13 : floor(5) = 5 -> 15 pts
    expect(m.etat.joueurs[0].reponses[0].points).toBe(pointsFor(true, 6.5, false, 13));
    expect(m.etat.joueurs[0].reponses[0].points).toBe(15);
  });

  it('refuse les réponses invalides : hors index, hors bornes, double réponse, hors duel', () => {
    const { m, t0 } = moteurEnCours();
    expect(m.repondre('alice', 3, 0, t0).ok).toBe(false); // mauvaise question
    expect(m.repondre('alice', 0, 99, t0).ok).toBe(false); // hors bornes
    expect(m.repondre('alice', 0, 1.5, t0).ok).toBe(false); // non entier
    expect(m.repondre('carol', 0, 0, t0).ok).toBe(false); // joueur inconnu
    expect(m.repondre('alice', 0, 0, t0).ok).toBe(true);
    expect(m.repondre('alice', 0, 1, t0 + 1).ok).toBe(false); // double réponse
    const m2 = new DuelEngine(CONFIG, 'seed');
    expect(m2.repondre('alice', 0, 0, 0).ok).toBe(false); // pas en cours
  });
});

describe('alignement du scoring amical sur le solo', () => {
  function jouerPartieParfaite(type: TypeDuel) {
    const { m, t0 } = moteurEnCours('facile', type);
    let maintenant = t0;
    for (let i = 0; i < DUEL_QUESTIONS_EN_LIGNE; i++) {
      const q = m.etat.questions[i];
      m.repondre('alice', i, q.bonne, maintenant);
      if (i < DUEL_QUESTIONS_EN_LIGNE - 1) {
        maintenant += 1000;
        m.questionSuivante(maintenant);
      }
    }
    return m.etat.joueurs[0];
  }

  it('applique les 2 dernières questions x2 puis la série : 285 points comme en solo', () => {
    const alice = jouerPartieParfaite('amical');
    expect(alice.reponses[7].points).toBe(27); // 20 + 7 de série, sans x2
    expect(alice.reponses[8].points).toBe(48); // 40 + 8 de série
    expect(alice.reponses[9].points).toBe(49); // 40 + 9 de série
    expect(alice.score).toBe(285);
  });

  it('conserve le scoring précédent du classé, sans x2 de manche', () => {
    const alice = jouerPartieParfaite('classe');
    expect(alice.reponses[8].points).toBe(28); // 20 + 8 de série
    expect(alice.reponses[9].points).toBe(29); // 20 + 9 de série
    expect(alice.score).toBe(245);
  });

  it('annonce les manches dans les questions publiques seulement en amical', () => {
    const { m, t0 } = moteurEnCours();
    const publiques = m.questionsPubliques();
    expect(publiques[7].manche).toEqual({ round: 2, bonus: false });
    expect(publiques[8].manche).toEqual({ round: 3, bonus: true });
    expect(publiques[9].manche).toEqual({ round: 3, bonus: true });

    for (let i = 0; i < 8; i++) m.questionSuivante(t0 + i);
    expect(m.questionCourante()?.question.manche).toEqual({ round: 3, bonus: true });

    const classe = moteurEnCours('facile', 'classe');
    expect(classe.m.questionsPubliques()[8].manche).toBeUndefined();
  });
  it('gère erreur et timeout sur une question x2 sans mélanger les séries', () => {
    const { m, t0 } = moteurEnCours();
    let maintenant = t0;
    for (let i = 0; i < 8; i++) {
      const q = m.etat.questions[i];
      m.repondre('alice', i, q.bonne, maintenant);
      m.repondre('bob', i, q.bonne, maintenant);
      maintenant += 1000;
      m.questionSuivante(maintenant);
    }

    const q8 = m.etat.questions[8];
    m.repondre('alice', 8, (q8.bonne + 1) % 4, maintenant);
    m.repondre('bob', 8, q8.bonne, maintenant);
    expect(m.etat.joueurs[0].reponses[8].points).toBe(0);
    expect(m.etat.joueurs[0].streak).toBe(0);
    expect(m.etat.joueurs[1].reponses[8].points).toBe(48);
    expect(m.etat.joueurs[1].streak).toBe(9);

    maintenant += 1000;
    m.questionSuivante(maintenant);
    m.expirerQuestion();
    expect(m.etat.joueurs[1].reponses[9].points).toBe(0);
    expect(m.etat.joueurs[1].streak).toBe(0);
  });

  it("fige le barème lors de la réhydratation d'une room persistée", () => {
    const { m, t0 } = moteurEnCours();
    let maintenant = t0;
    for (let i = 0; i < 8; i++) {
      m.repondre('alice', i, m.etat.questions[i].bonne, maintenant);
      maintenant += 1000;
      m.questionSuivante(maintenant);
    }

    const etatNouveau = JSON.parse(JSON.stringify(m.etat)) as typeof m.etat;
    const etatAncien = JSON.parse(JSON.stringify(m.etat)) as typeof m.etat;
    delete etatAncien.versionScoring;
    const nouveau = DuelEngine.depuisJSON(etatNouveau);
    const ancien = DuelEngine.depuisJSON(etatAncien);
    const bonne = m.etat.questions[8].bonne;

    expect(nouveau.questionCourante()?.question.manche?.bonus).toBe(true);
    expect(ancien.questionCourante()?.question.manche).toBeUndefined();
    nouveau.repondre('alice', 8, bonne, maintenant);
    ancien.repondre('alice', 8, bonne, maintenant);
    expect(nouveau.etat.joueurs[0].reponses[8].points).toBe(48);
    expect(ancien.etat.joueurs[0].reponses[8].points).toBe(28);
    expect(nouveau.etat.joueurs[0].score).toBe(236);
    expect(ancien.etat.joueurs[0].score).toBe(216);
  });
});

describe('timeout, manches et fin de duel', () => {
  it('expirerQuestion marque 0 pour les absents et resultatManche expose tout', () => {
    const { m, t0 } = moteurEnCours();
    m.repondre('alice', 0, 0, t0 + 1000);
    m.expirerQuestion();
    const bob = m.etat.joueurs[1];
    expect(bob.reponses[0]).toEqual({ choix: null, correct: false, points: 0, tempsMs: 10_000 });
    const manche = m.resultatManche();
    expect(manche.index).toBe(0);
    expect(manche.bonne).toBe(0);
    expect(manche.reponses.alice.correct).toBe(true);
    expect(manche.reponses.bob.choix).toBeNull();
    expect(manche.scores.alice).toBe(m.etat.joueurs[0].score);
  });

  it('termine après la dernière question : vainqueur au score, égalité gérée', () => {
    const { m, t0 } = moteurEnCours();
    // Alice gagne tout, Bob perd tout.
    for (let i = 0; i < DUEL_QUESTIONS_EN_LIGNE; i++) {
      const q = m.etat.questions[i];
      m.repondre('alice', i, q.bonne, t0 + i * 100);
      m.repondre('bob', i, (q.bonne + 1) % 4, t0 + i * 100);
      const suite = m.questionSuivante(t0 + i * 100 + 50);
      if (i < DUEL_QUESTIONS_EN_LIGNE - 1) expect(suite.fin).toBe(false);
      else expect(suite.fin).toBe(true);
    }
    expect(m.etat.statut).toBe('termine');
    expect(m.etat.vainqueur).toBe('alice');
    expect(m.etat.raisonFin).toBe('score');
    const resultat = m.resultat();
    expect(resultat?.scores[0].pseudo).toBe('alice');
    expect(resultat?.detail.questions).toHaveLength(DUEL_QUESTIONS_EN_LIGNE);
    expect(resultat?.detail.joueurs[0].reponses).toHaveLength(DUEL_QUESTIONS_EN_LIGNE);
  });

  it('déclare « egalite » quand les scores sont identiques', () => {
    const { m, t0 } = moteurEnCours();
    for (let i = 0; i < DUEL_QUESTIONS_EN_LIGNE; i++) {
      const q = m.etat.questions[i];
      m.repondre('alice', i, q.bonne, t0 + 1000);
      m.repondre('bob', i, q.bonne, t0 + 1000);
      m.questionSuivante(t0 + 2000);
    }
    expect(m.etat.vainqueur).toBe('egalite');
  });

  it('resultat() renvoie null tant que le duel n’est pas fini', () => {
    const { m } = moteurEnCours();
    expect(m.resultat()).toBeNull();
  });
});

describe('déconnexion, reconnexion 25 s une fois, forfait', () => {
  it('en attente, une déconnexion retire le joueur de la room', () => {
    const m = new DuelEngine(CONFIG, 'seed');
    m.ajouterJoueur('alice', 'Alice');
    const r = m.deconnecter('alice', 0);
    expect(r.effet).toBe('retire');
    expect(m.etat.joueurs).toHaveLength(0);
  });

  it('en jeu : 1re déconnexion = délai de 25 s, reconnexion possible, 2e = forfait', () => {
    const { m, t0 } = moteurEnCours();
    const d1 = m.deconnecter('alice', t0 + 100);
    expect(d1.effet).toBe('delai');
    expect(d1.jusquA).toBe(t0 + 100 + RECONNEXION_MS);
    expect(m.etat.joueurs[0].reconnexionsUtilisees).toBe(1);
    expect(m.etat.joueurs[0].connecte).toBe(false);
    // Un event en double (error + close) ne consomme pas la reconnexion.
    expect(m.deconnecter('alice', t0 + 200).effet).toBe('rien');
    expect(m.reconnecter('alice').ok).toBe(true);
    expect(m.etat.joueurs[0].connecte).toBe(true);
    expect(m.expirerReconnexion('alice', t0 + 300)).toBe(false); // reconnecté : pas de forfait
    // 2e déconnexion : forfait immédiat, Bob gagne.
    const d2 = m.deconnecter('alice', t0 + 400);
    expect(d2.effet).toBe('forfait');
    expect(m.etat.statut).toBe('termine');
    expect(m.etat.vainqueur).toBe('bob');
    expect(m.etat.raisonFin).toBe('forfait');
  });

  it('expiration du délai sans reconnexion = forfait par absence', () => {
    const { m, t0 } = moteurEnCours();
    m.deconnecter('bob', t0);
    expect(m.expirerReconnexion('bob', t0 + RECONNEXION_MS + 1)).toBe(true);
    expect(m.etat.vainqueur).toBe('alice');
    expect(m.etat.raisonFin).toBe('forfait');
  });

  it('abandon volontaire : forfait immédiat en jeu, simple départ en attente', () => {
    const { m, t0 } = moteurEnCours();
    expect(m.abandonner('alice', t0).forfait).toBe(true);
    expect(m.etat.vainqueur).toBe('bob');
    const m2 = new DuelEngine(CONFIG, 'seed');
    m2.ajouterJoueur('alice', 'Alice');
    expect(m2.abandonner('alice', 0).forfait).toBe(false);
    expect(m2.etat.joueurs).toHaveLength(0);
  });

  it('délai d’initialisation dépassé : le joueur prêt gagne par forfait, sinon duel nul', () => {
    // Personne n'a proposé de tirage : vainqueur null.
    const m = moteurPret();
    expect(m.forfaitInitialisation(1000)).toBe(true);
    expect(m.etat.statut).toBe('termine');
    expect(m.etat.vainqueur).toBeNull();
    expect(m.etat.raisonFin).toBe('forfait');
    // Un seul joueur prêt : il gagne par forfait.
    const m2 = moteurPret();
    m2.recevoirQuestions('alice', questionsFactices(), 'v1', 0);
    expect(m2.forfaitInitialisation(1000)).toBe(true);
    expect(m2.etat.vainqueur).toBe('alice');
    // Duel déjà en cours : no-op.
    const { m: m3 } = moteurEnCours();
    expect(m3.forfaitInitialisation(1000)).toBe(false);
  });
});

describe('persistance (sérialisation de l’état)', () => {
  it('un état JSON rehydraté conserve le comportement du moteur', () => {
    const { m, t0 } = moteurEnCours();
    m.repondre('alice', 0, 0, t0 + 1000);
    const clone = DuelEngine.depuisJSON(JSON.parse(JSON.stringify(m.etat)));
    expect(clone.etat.statut).toBe('en_cours');
    expect(clone.etat.joueurs[0].score).toBe(m.etat.joueurs[0].score);
    const r = clone.repondre('bob', 0, 0, t0 + 2000);
    expect(r.ok).toBe(true);
    expect(r.mancheTerminee).toBe(true);
  });
});
