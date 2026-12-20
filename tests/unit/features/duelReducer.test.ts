// Tests du reducer pur du duel en ligne (features/duel-online/duelReducer.ts) :
// cycle de vie complet (connexion → attente → initialisation → partie → résultat),
// timer synchronisé, progression adverse, feedback de manche, reconnexion,
// resynchronisation sur 'bienvenue', erreurs lobby vs duel.
import { describe, expect, it } from 'vitest';
import {
  adversaireDe,
  duelReducer,
  etatInitialDuel,
  tempsRestantCourant,
} from '@/features/duel-online/duelReducer.js';
import type { EtatDuelClient } from '@/features/duel-online/duelReducer.js';
import type { JoueurPresence, MessageServeur } from '@lib/duelProtocol.js';

const T0 = 1_000_000;
const CONFIG = { type: 'amical', themeId: null, niveau: null, modeQuestions: 'aleatoire' } as const;

const jAlice: JoueurPresence = { pseudo: 'Alice', normalise: 'alice', connecte: true, score: 0 };
const jBob: JoueurPresence = { pseudo: 'Bob', normalise: 'bob', connecte: true, score: 0 };

function msg(type: string, over: Record<string, unknown> = {}): MessageServeur {
  return { type, maintenantServeur: T0 + 100, ...over } as MessageServeur;
}

function bienvenue(over: Record<string, unknown> = {}): MessageServeur {
  return msg('bienvenue', {
    pseudo: 'alice',
    roomId: 'abc12345',
    statut: 'attente',
    config: CONFIG,
    seed: 'seed-1',
    joueurs: [jAlice],
    indexQuestion: -1,
    debutQuestionLe: null,
    scores: { alice: 0 },
    mesReponses: [],
    ...over,
  });
}

function etatConnecte(): EtatDuelClient {
  return duelReducer(etatInitialDuel, {
    type: 'connexion',
    roomId: 'abc12345',
    config: CONFIG,
    maintenant: T0,
  });
}

const QUESTIONS = [
  { index: 0, q: 'Question 0 ?', reponses: ['a', 'b', 'c', 'd'], niveau: 'facile', duree: 10 },
  { index: 1, q: 'Question 1 ?', reponses: ['a', 'b', 'c', 'd'], niveau: 'facile', duree: 10 },
];

describe('duelReducer — cycle de vie', () => {
  it('connexion → bienvenue : phase attente, pseudo local et room enregistrés', () => {
    let e = etatConnecte();
    expect(e.phase).toBe('connexion');
    e = duelReducer(e, { type: 'message', msg: bienvenue() });
    expect(e.phase).toBe('attente');
    expect(e.pseudoLocal).toBe('alice');
    expect(e.roomId).toBe('abc12345');
    expect(e.joueurs).toHaveLength(1);
  });

  it('initialisation → pret → debut → question : partie avec timer synchronisé', () => {
    let e = duelReducer(etatConnecte(), {
      type: 'message',
      msg: bienvenue({ statut: 'initialisation', joueurs: [jAlice, jBob] }),
    });
    expect(e.phase).toBe('initialisation');
    e = duelReducer(e, {
      type: 'message',
      msg: msg('initialisation', { seed: 'seed-2', config: CONFIG }),
    });
    expect(e.seed).toBe('seed-2');
    e = duelReducer(e, { type: 'pret_envoye' });
    expect(e.pretEnvoye).toBe(true);
    e = duelReducer(e, { type: 'message', msg: msg('debut', { questions: QUESTIONS }) });
    expect(e.phase).toBe('partie');
    expect(e.questions).toHaveLength(2);
    // Question 0 démarrée à T0+200 ; offset = (T0+100) - T0 = 100 ms.
    e = duelReducer(e, {
      type: 'message',
      msg: msg('question', { index: 0, question: QUESTIONS[0], debutLe: T0 + 200 }),
    });
    expect(e.indexQuestion).toBe(0);
    expect(e.debutLe).toBe(T0 + 200);
    // Tick à T0+3200 : écoulé = 3200 + 100 (offset) - 200 (début) = 3100 -> restant 6900.
    e = duelReducer(e, { type: 'tick', maintenant: T0 + 3200 });
    expect(tempsRestantCourant(e)).toBe(6900);
    // Après la fin du timer : borné à 0.
    e = duelReducer(e, { type: 'tick', maintenant: T0 + 99_000 });
    expect(tempsRestantCourant(e)).toBe(0);
  });

  it('reponse locale + progression adverse + feedback de manche', () => {
    let e = duelReducer(etatConnecte(), {
      type: 'message',
      msg: bienvenue({ statut: 'en_cours', joueurs: [jAlice, jBob], questions: QUESTIONS, indexQuestion: 0, debutQuestionLe: T0 }),
    });
    expect(e.phase).toBe('partie');
    e = duelReducer(e, { type: 'repondu_local', index: 0, choix: 2 });
    expect(e.mesReponses[0]).toBe(2);
    // L'adversaire répond : progression + score.
    e = duelReducer(e, {
      type: 'message',
      msg: msg('progression', {
        joueurs: [
          { pseudo: 'alice', aRepondu: true, score: 19 },
          { pseudo: 'bob', aRepondu: true, score: 18 },
        ],
      }),
    });
    expect(e.scores.alice).toBe(19);
    expect(e.scores.bob).toBe(18);
    expect(e.adversaireAPrepondu).toBe(true);
    // Feedback de manche : bonne réponse + points de chacun.
    e = duelReducer(e, {
      type: 'message',
      msg: msg('manche', {
        index: 0,
        bonne: 2,
        reponses: {
          alice: { choix: 2, correct: true, points: 19, tempsMs: 1000 },
          bob: { choix: 0, correct: false, points: 0, tempsMs: 2000 },
        },
        scores: { alice: 19, bob: 18 },
      }),
    });
    expect(e.manche?.bonne).toBe(2);
    expect(e.manche?.reponses.alice.correct).toBe(true);
  });

  it('fin → resultat avec ELO ; annule → erreur', () => {
    let e = duelReducer(etatConnecte(), {
      type: 'message',
      msg: bienvenue({ statut: 'en_cours', joueurs: [jAlice, jBob] }),
    });
    const resultat = {
      vainqueur: 'alice',
      raisonFin: 'score',
      scores: [
        { pseudo: 'alice', pseudoAffiche: 'Alice', score: 100, bonnes: 8 },
        { pseudo: 'bob', pseudoAffiche: 'Bob', score: 80, bonnes: 6 },
      ],
    };
    e = duelReducer(e, {
      type: 'message',
      msg: msg('fin', { resultat, elo: { deltaA: 16, deltaB: -16 } }),
    });
    expect(e.phase).toBe('resultat');
    expect(e.resultat?.vainqueur).toBe('alice');
    expect(e.elo?.deltaA).toBe(16);
    // Annulation (tirages différents) : phase erreur + message serveur.
    const e2 = duelReducer(etatConnecte(), {
      type: 'message',
      msg: msg('annule', { raison: 'questions_differentes', message: 'Les tirages ne correspondent pas.' }),
    });
    expect(e2.phase).toBe('erreur');
    expect(e2.messageErreur).toContain('tirages');
  });

  it('erreur lobby : message inline et retour au lobby depuis connexion', () => {
    let e = etatConnecte();
    e = duelReducer(e, { type: 'erreur_lobby', message: 'Room inconnue ou expirée.' });
    expect(e.phase).toBe('lobby');
    expect(e.messageErreur).toBe('Room inconnue ou expirée.');
    // Une erreur pendant le duel (erreur_locale) bascule bien en phase erreur.
    const e2 = duelReducer(e, { type: 'erreur_locale', message: 'Connexion perdue.' });
    expect(e2.phase).toBe('erreur');
  });

  it('coupure socket en partie : reconnexion signalée puis annulée au retour', () => {
    let e = duelReducer(etatConnecte(), {
      type: 'message',
      msg: bienvenue({ statut: 'en_cours', joueurs: [jAlice, jBob] }),
    });
    e = duelReducer(e, { type: 'socket_ferme' });
    expect(e.reconnexionEnCours).toBe(true);
    e = duelReducer(e, { type: 'socket_reconnecte' });
    expect(e.reconnexionEnCours).toBe(false);
    // Coupure au lobby : pas de reconnexion signalée.
    const e2 = duelReducer(etatInitialDuel, { type: 'socket_ferme' });
    expect(e2.reconnexionEnCours).toBe(false);
  });

  it('adversaire déconnecté : bannière via presence/reconnexion', () => {
    let e = duelReducer(etatConnecte(), {
      type: 'message',
      msg: bienvenue({ statut: 'en_cours', joueurs: [jAlice, jBob] }),
    });
    e = duelReducer(e, {
      type: 'message',
      msg: msg('reconnexion', { pseudo: 'Bob', jusquA: T0 + 25_000, joueurs: [jAlice, { ...jBob, connecte: false }] }),
    });
    expect(e.adversaireDeconnecte).toBe(true);
    // Retour de l'adversaire : presence avec tout le monde connecté.
    e = duelReducer(e, { type: 'message', msg: msg('presence', { joueurs: [jAlice, jBob] }) });
    expect(e.adversaireDeconnecte).toBe(false);
  });

  it('resynchronisation : bienvenue en_cours restaure questions, index et réponses', () => {
    let e = duelReducer(etatConnecte(), {
      type: 'message',
      msg: bienvenue({
        statut: 'en_cours',
        joueurs: [jAlice, jBob],
        questions: QUESTIONS,
        indexQuestion: 1,
        debutQuestionLe: T0 + 500,
        scores: { alice: 19, bob: 18 },
        mesReponses: [{ choix: 2, correct: true, points: 19, tempsMs: 1000 }, null],
      }),
    });
    expect(e.phase).toBe('partie');
    expect(e.indexQuestion).toBe(1);
    expect(e.questions).toHaveLength(2);
    expect(e.mesReponses[0]).toBe(2);
    expect(e.mesReponses[1]).toBeUndefined();
    expect(e.scores.alice).toBe(19);
  });

  it('selectors : adversaireDe et retour_lobby', () => {
    let e = duelReducer(etatConnecte(), {
      type: 'message',
      msg: bienvenue({ joueurs: [jAlice, jBob] }),
    });
    expect(adversaireDe(e)?.normalise).toBe('bob');
    e = duelReducer(e, { type: 'retour_lobby', maintenant: T0 + 1 });
    expect(e.phase).toBe('lobby');
    expect(e.roomId).toBeNull();
    expect(e.joueurs).toHaveLength(0);
  });
});
