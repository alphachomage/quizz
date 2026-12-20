// FileAttenteMatchmaking.tsx — écran « recherche d'adversaire » du matchmaking
// classé (V2 phase 5) : temps d'attente écoulé, rappel de la règle (ELO proche,
// tolérance qui s'élargit, FIFO après 60 s), bouton Annuler. Le tick du hook
// (200 ms) alimente le temps affiché via etat.maintenant.
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import type { DuelEnLigne } from '../useDuelEnLigne.js';

// Miroir des constantes serveur (durable-objects/matchmaking-engine.ts).
const ELO_RANGE_INITIAL = 100;
const ELO_RANGE_PAR_SECONDE = 10;
const FIFO_APRES_S = 60;

export default function FileAttenteMatchmaking({ duel }: { duel: DuelEnLigne }): ReactElement {
  const { etat } = duel;
  const ecouleS = etat.matchmakingDepuis
    ? Math.max(0, Math.floor((etat.maintenant - etat.matchmakingDepuis) / 1000))
    : 0;
  const range = ELO_RANGE_INITIAL + ELO_RANGE_PAR_SECONDE * ecouleS;
  const fifo = ecouleS >= FIFO_APRES_S;
  return (
    <div className="duel-ecran ecran-centre">
      <div className="duel-carte duel-panel">
        <h1>
          <Icon nom="refresh" taille={28} /> Recherche d'un adversaire…
        </h1>
        <p className="duel-code" aria-label="Temps d'attente">
          {ecouleS} s
        </p>
        <p className="duel-note" role="status">
          {fifo
            ? "Plus de 60 s d'attente : le premier arrivé est servi."
            : `Adversaire à ELO proche (±${range}) — la tolérance s'élargit avec le temps.`}
        </p>
        <p className="duel-note">
          Duel classé : 10 questions aléatoires en simultané, ton ELO bouge à la fin.
        </p>
        <button className="btn-secondaire" onClick={duel.annulerMatchmaking}>
          <Icon nom="x" taille={16} /> Annuler la recherche
        </button>
      </div>
    </div>
  );
}
