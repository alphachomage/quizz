// useDuelEnLigne.ts — hook du duel en ligne : câblage WebSocket + timer sur le
// reducer PUR (duelReducer.ts). Toute la logique d'état vit dans le reducer ;
// ce hook ne gère que les effets de bord : réseau (api.ts), tirage asynchrone
// depuis le corpus de base versionné, horloge (ticks) et reconnexion auto.
//
// Protocole (miroir dans src/lib/duelProtocol.ts, source de vérité serveur) :
// à l'ouverture du socket le client envoie 'sync' (aucun message serveur n'est
// envoyé pendant le handshake, il pourrait être perdu), puis 'pret' avec son
// tirage, 'reponse' à chaque question, 'abandon' pour quitter.
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { apiCreateRoom, apiDuelSocket, apiJoinRoom, apiMatchmakingSocket } from '@lib/api.js';
import { tirageDuel } from '@lib/duelDraw.js';
import { DUEL_QUESTIONS_EN_LIGNE } from '@lib/duelProtocol.js';
import type { ConfigDuelClient, MessageMatchmaking, MessageServeur } from '@lib/duelProtocol.js';
import { loadThemes } from '@data/questions.js';
import { CORPUS_VERSION } from '@data/theme-manifest.js';
import { duelReducer, etatInitialDuel } from './duelReducer.js';
import type { EtatDuelClient } from './duelReducer.js';

const DELAI_RECONNEXION_MS = 1500; // 1re tentative auto après coupure (le serveur accorde 25 s)
const FORMAT_CODE = /^[0-9a-f]{8}$/; // id de room = 8 caractères hex (crypto.randomUUID slice)

export interface DuelEnLigne {
  etat: EtatDuelClient;
  creerDuel: (config: ConfigDuelClient) => void;
  rejoindreDuel: (code: string) => void;
  /** File de matchmaking classé (V2 phase 5) : cherche un inconnu de ELO proche. */
  rejoindreMatchmaking: () => void;
  annulerMatchmaking: () => void;
  repondre: (choix: number) => void;
  abandonner: () => void;
  revanche: () => void;
  retourLobby: () => void;
  fermer: () => void;
}

export function useDuelEnLigne(): DuelEnLigne {
  const [etat, dispatch] = useReducer(duelReducer, etatInitialDuel);
  const wsRef = useRef<WebSocket | null>(null);
  const mmRef = useRef<WebSocket | null>(null); // socket de matchmaking (file classée)
  const roomIdRef = useRef<string | null>(null);
  const configRef = useRef<ConfigDuelClient | null>(null);
  const fermetureVolontaireRef = useRef(false);
  const reconnexionTenteeRef = useRef(false);
  const timerReconnexionRef = useRef<number | null>(null);
  const etatRef = useRef(etat);
  etatRef.current = etat;

  const envoyer = useCallback((msg: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const fermerSocket = useCallback(() => {
    fermetureVolontaireRef.current = true;
    if (timerReconnexionRef.current !== null) {
      window.clearTimeout(timerReconnexionRef.current);
      timerReconnexionRef.current = null;
    }
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* déjà fermé */
      }
    }
  }, []);

  // Tirage déterministe depuis le corpus de base VERSIONNÉ (pas useThemes() :
  // il fusionne des questions locales qui divergeraient entre les 2 clients).
  const preparerTirage = useCallback(
    async (seed: string, config: ConfigDuelClient) => {
      try {
        const themes = await loadThemes();
        const questions = tirageDuel(seed, config, themes);
        if (questions.length !== DUEL_QUESTIONS_EN_LIGNE) {
          dispatch({
            type: 'erreur_locale',
            message: `Pas assez de questions pour ce duel (${questions.length}/${DUEL_QUESTIONS_EN_LIGNE}). Choisis un autre thème ou le tirage aléatoire.`,
          });
          return;
        }
        envoyer({ type: 'pret', questions, corpusVersion: CORPUS_VERSION });
        dispatch({ type: 'pret_envoye' });
      } catch {
        dispatch({
          type: 'erreur_locale',
          message: 'Impossible de charger les questions. Réessaie.',
        });
      }
    },
    [envoyer]
  );

  const surMessage = useCallback(
    (brut: string) => {
      let msg: MessageServeur;
      try {
        msg = JSON.parse(brut) as MessageServeur;
      } catch {
        return; // message illisible : ignoré
      }
      if (msg.type === 'initialisation') void preparerTirage(msg.seed, msg.config);
      dispatch({ type: 'message', msg });
    },
    [preparerTirage]
  );

  const connecter = useCallback(
    (roomId: string) => {
      roomIdRef.current = roomId;
      fermetureVolontaireRef.current = false;
      let ws: WebSocket;
      try {
        ws = apiDuelSocket(roomId);
      } catch {
        dispatch({ type: 'erreur_locale', message: 'Connexion impossible.' });
        return;
      }
      wsRef.current = ws;
      ws.onopen = () => {
        dispatch({ type: 'socket_reconnecte' });
        envoyer({ type: 'sync' }); // le serveur répond par l'état complet
      };
      ws.onmessage = (ev) => surMessage(String(ev.data));
      ws.onclose = () => {
        if (fermetureVolontaireRef.current) return;
        dispatch({ type: 'socket_ferme' });
        const phase = etatRef.current.phase;
        const actif = phase === 'partie' || phase === 'initialisation' || phase === 'attente';
        // UNE tentative auto de reconnexion par duel (le serveur n'en accorde qu'une).
        if (actif && !reconnexionTenteeRef.current && roomIdRef.current) {
          reconnexionTenteeRef.current = true;
          timerReconnexionRef.current = window.setTimeout(() => {
            if (roomIdRef.current) connecter(roomIdRef.current);
          }, DELAI_RECONNEXION_MS);
        } else if (phase === 'partie' || phase === 'initialisation') {
          dispatch({
            type: 'erreur_locale',
            message: 'Connexion perdue. Réessaie en recréant un duel.',
          });
        }
      };
    },
    [envoyer, surMessage]
  );

  const creerDuel = useCallback(
    (config: ConfigDuelClient) => {
      reconnexionTenteeRef.current = false;
      configRef.current = config;
      dispatch({ type: 'connexion', roomId: null, config, maintenant: Date.now() });
      apiCreateRoom({
        type: config.type,
        themeId: config.themeId,
        niveau: config.niveau,
        modeQuestions: config.modeQuestions,
      })
        .then((r) => {
          dispatch({ type: 'connexion', roomId: r.id, config, maintenant: Date.now() });
          connecter(r.id);
        })
        .catch((e: unknown) =>
          dispatch({
            type: 'erreur_lobby',
            message: e instanceof Error ? e.message : 'Création du duel impossible.',
          })
        );
    },
    [connecter]
  );

  const rejoindreDuel = useCallback(
    (code: string) => {
      const id = code.trim().toLowerCase();
      if (!FORMAT_CODE.test(id)) {
        dispatch({
          type: 'erreur_lobby',
          message: 'Code invalide : 8 caractères (chiffres et lettres a-f).',
        });
        return;
      }
      reconnexionTenteeRef.current = false;
      dispatch({ type: 'connexion', roomId: id, config: null, maintenant: Date.now() });
      apiJoinRoom(id)
        .then((r) => {
          if (r.room.config) configRef.current = r.room.config;
          connecter(id);
        })
        .catch((e: unknown) =>
          dispatch({
            type: 'erreur_lobby',
            message: e instanceof Error ? e.message : 'Room inconnue ou expirée.',
          })
        );
    },
    [connecter]
  );

  const repondre = useCallback(
    (choix: number) => {
      const e = etatRef.current;
      if (e.phase !== 'partie' || e.indexQuestion < 0) return;
      if (e.mesReponses[e.indexQuestion] !== undefined) return; // déjà répondu
      envoyer({ type: 'reponse', index: e.indexQuestion, choix });
      dispatch({ type: 'repondu_local', index: e.indexQuestion, choix });
    },
    [envoyer]
  );

  // --- Matchmaking classé (V2 phase 5) -------------------------------------------

  const fermerMatchmaking = useCallback(() => {
    const ws = mmRef.current;
    mmRef.current = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        /* déjà fermé */
      }
    }
  }, []);

  const rejoindreMatchmaking = useCallback(() => {
    fermerSocket();
    fermerMatchmaking();
    reconnexionTenteeRef.current = false;
    dispatch({ type: 'matchmaking_debut', maintenant: Date.now() });
    let ws: WebSocket;
    try {
      ws = apiMatchmakingSocket();
    } catch {
      dispatch({ type: 'erreur_locale', message: 'Connexion impossible.' });
      return;
    }
    mmRef.current = ws;
    // Comme pour le socket de duel : on envoie 'sync' à l'ouverture — le serveur
    // ne renvoie RIEN pendant le handshake 101 (un message parti trop tôt peut
    // être perdu) ; 'sync' déclenche l'inscription « prête » et la recherche.
    ws.onopen = () => {
      try {
        ws.send(JSON.stringify({ type: 'sync' }));
      } catch {
        /* socket déjà fermé */
      }
    };
    ws.onmessage = (ev) => {
      let msg: MessageMatchmaking;
      try {
        msg = JSON.parse(String(ev.data)) as MessageMatchmaking;
      } catch {
        return; // message illisible : ignoré
      }
      if (msg.type === 'apparie') {
        // Apparié : on quitte la file et on rejoint la room de duel CLASSÉ créée
        // par le serveur (l'ELO sera appliqué en fin de duel par DuelRoom).
        fermerMatchmaking();
        const config: ConfigDuelClient = {
          type: 'classe',
          themeId: null,
          niveau: null,
          modeQuestions: 'aleatoire',
        };
        configRef.current = config;
        dispatch({ type: 'connexion', roomId: msg.roomId, config, maintenant: Date.now() });
        connecter(msg.roomId);
      } else if (msg.type === 'erreur') {
        dispatch({ type: 'erreur_locale', message: msg.message });
      }
      // 'inscrit' / 'annule' / 'pong' : rien à faire côté reducer (le temps
      // d'attente affiché est calculé localement depuis matchmakingDepuis).
    };
    ws.onclose = () => {
      if (mmRef.current !== ws) return; // fermeture volontaire (apparié ou annulé)
      mmRef.current = null;
      if (etatRef.current.phase === 'matchmaking') {
        dispatch({
          type: 'erreur_locale',
          message: 'Connexion perdue pendant la recherche. Réessaie.',
        });
      }
    };
  }, [connecter, fermerMatchmaking, fermerSocket]);

  const annulerMatchmaking = useCallback(() => {
    const ws = mmRef.current;
    mmRef.current = null; // fermeture volontaire : onclose n'affichera pas d'erreur
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: 'annuler' }));
      } catch {
        /* socket déjà fermé */
      }
    }
    if (ws) {
      try {
        ws.close();
      } catch {
        /* déjà fermé */
      }
    }
    dispatch({ type: 'retour_lobby', maintenant: Date.now() });
  }, []);

  const abandonner = useCallback(() => {
    envoyer({ type: 'abandon' });
    fermerSocket();
    dispatch({ type: 'retour_lobby', maintenant: Date.now() });
  }, [envoyer, fermerSocket]);

  const revanche = useCallback(() => {
    const config = configRef.current ?? etatRef.current.config;
    fermerSocket();
    if (config) creerDuel(config);
    else dispatch({ type: 'retour_lobby', maintenant: Date.now() });
  }, [creerDuel, fermerSocket]);

  const retourLobby = useCallback(() => {
    fermerSocket();
    dispatch({ type: 'retour_lobby', maintenant: Date.now() });
  }, [fermerSocket]);

  const fermer = useCallback(() => fermerSocket(), [fermerSocket]);

  // Timer d'affichage : un tick 5 fois/seconde recalcule le temps restant (le
  // serveur reste l'arbitre du timeout ; ceci ne fait qu'afficher la barre).
  // Pendant le matchmaking, le tick alimente le temps d'attente affiché.
  useEffect(() => {
    if (etat.phase !== 'partie' && etat.phase !== 'matchmaking') return;
    const id = window.setInterval(() => {
      dispatch({ type: 'tick', maintenant: Date.now() });
    }, 200);
    return () => window.clearInterval(id);
  }, [etat.phase]);

  // Fermeture propre des sockets au démontage de l'écran.
  useEffect(
    () => () => {
      fermerSocket();
      fermerMatchmaking();
    },
    [fermerSocket, fermerMatchmaking]
  );

  return {
    etat,
    creerDuel,
    rejoindreDuel,
    rejoindreMatchmaking,
    annulerMatchmaking,
    repondre,
    abandonner,
    revanche,
    retourLobby,
    fermer,
  };
}
