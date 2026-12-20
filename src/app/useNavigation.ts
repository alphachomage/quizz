// useNavigation.ts — routing interne par état encapsulé (PAS de react-router d'URL :
// 100 % compatible WPA + Capacitor). Remplace le `useState('ecran')` du god App.
// Les changements d'écran passent dans startTransition : avec les écrans en
// React.lazy (routes.ts), l'écran PRÉCÉDENT reste visible pendant le chargement
// du chunk suivant, puis le nouvel écran remplace d'un coup (pas de flash).
import { useCallback, useState, startTransition } from 'react';
import type { GameMode, GameResult, LevelId, Theme } from '@lib/types.js';
import type { ContexteDuel } from '@lib/duelProtocol.js';
import type { persistResult } from '@features/results/persist.js';

/** Écrans gérés par le routing interne. */
export type ScreenId =
  | 'accueil'
  | 'partie'
  | 'resultat'
  | 'formulaire'
  | 'classement'
  | 'stats'
  | 'badges'
  | 'amis'
  | 'duel-en-ligne';

/** Config de lancement d'une partie envoyée par l'accueil (useHome) : proche de
    GameConfig (lib/types.ts), mais `niveau` vaut aussi 'mix' ou une date pour la
    rogue / le quizz du jour, et l'accueil ajoute la liste des `players`. */
export interface NavConfig {
  mode: GameMode;
  niveau: LevelId | string | null;
  theme: Theme;
  players?: string[];
  /** Rogue / quizz du jour : tous les thèmes mélangés. */
  allThemes?: Theme[];
}

/** Valeurs persistées par persistResult (features/results) à la fin d'une partie. */
export type NavPersistance = ReturnType<typeof persistResult>;

/** Résultat de partie stocké par le routing : GameResult + sa persistance. */
export type NavResult = GameResult & { persistance: NavPersistance };

/** Contrat du hook de routing consommé par App et Screens. */
export interface Navigation {
  screen: ScreenId;
  config: NavConfig | null;
  result: NavResult | null;
  /** Contexte de duel à rejoindre automatiquement (null = lobby classique). */
  duelContexte: ContexteDuel | null;
  navigateTo: (ecran: ScreenId) => void;
  /** Ouvre l'écran duel en rejoignant directement une room (défi entre amis). */
  navigateToDuel: (contexte: ContexteDuel) => void;
  start: (cfg: NavConfig) => void;
  finish: (res: NavResult) => void;
}

export function useNavigation(): Navigation {
  const [screen, setView] = useState<ScreenId>('accueil');
  const [config, setConfig] = useState<NavConfig | null>(null); // config de la partie en cours
  const [result, setResult] = useState<NavResult | null>(null); // récapitulatif de la dernière partie
  const [duelContexte, setDuelContexte] = useState<ContexteDuel | null>(null);

  const navigateTo = useCallback(
    (e: ScreenId) =>
      startTransition(() => {
        setDuelContexte(null); // navigation classique : pas de reunion automatique
        setView(e);
      }),
    []
  );
  const navigateToDuel = useCallback(
    (contexte: ContexteDuel) =>
      startTransition(() => {
        setDuelContexte(contexte);
        setView('duel-en-ligne');
      }),
    []
  );
  const start = useCallback((cfg: NavConfig) => {
    startTransition(() => {
      setConfig(cfg);
      setView('partie');
    });
  }, []);
  const finish = useCallback((res: NavResult) => {
    startTransition(() => {
      setResult(res);
      setView('resultat');
    });
  }, []);
  return {
    screen,
    config,
    result,
    duelContexte,
    navigateTo,
    navigateToDuel,
    start,
    finish,
  };
}
