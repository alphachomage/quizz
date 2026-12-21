// PartieDuel.tsx — écran de jeu du duel en ligne : question, réponses, minuteur
// synchronisé sur l'horloge serveur, progression de l'adversaire en direct et
// feedback de manche (bonne réponse + points) pendant la pause entre questions.
// Le serveur reste l'arbitre : scores, timeout et bonne réponse viennent de lui.
import type { CSSProperties, ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import type { Theme } from '@lib/types.js';
import type { DuelEnLigne } from '../useDuelEnLigne.js';
import { adversaireDe, tempsRestantCourant } from '../duelReducer.js';

interface PartieDuelProps {
  duel: DuelEnLigne;
  pseudo: string;
  themes: Theme[] | null;
}

const LETTRES = ['A', 'B', 'C', 'D', 'E', 'F'];

export default function PartieDuel({ duel, pseudo, themes }: PartieDuelProps): ReactElement {
  const { etat } = duel;
  const question = etat.questions[etat.indexQuestion];
  const adversaire = adversaireDe(etat);
  const restant = tempsRestantCourant(etat);
  const ratio = etat.dureeQuestion > 0 ? restant / (etat.dureeQuestion * 1000) : 0;
  const danger = restant <= 3000 && restant > 0;
  const choixLocal = etat.mesReponses[etat.indexQuestion];
  const dejaRepondu = choixLocal !== undefined;
  const manche = etat.manche && etat.manche.index === etat.indexQuestion ? etat.manche : null;
  const theme = question?.themeId ? themes?.find((t) => t.id === question.themeId) : undefined;
  const scoreLocal = etat.pseudoLocal ? etat.scores[etat.pseudoLocal] || 0 : 0;
  const scoreAdversaire = adversaire ? etat.scores[adversaire.normalise] || 0 : 0;
  const maReponseManche = manche && etat.pseudoLocal ? manche.reponses[etat.pseudoLocal] : undefined;
  const infoManche = question?.manche ?? null;

  if (!question) {
    return (
      <div className="duel-ecran ecran-centre">
        <p className="vide">Chargement de la question…</p>
      </div>
    );
  }

  return (
    <div className="duel-ecran">
      <header className="duel-entete">
        <span className="duel-compte">
          Question {etat.indexQuestion + 1}/{etat.questions.length}
        </span>
        {infoManche && (
          <span className={infoManche.bonus ? 'chip manche bonus' : 'chip manche'}>
            Manche {infoManche.round}/3{infoManche.bonus ? ' · BONUS ×2' : ''}
          </span>
        )}
        <div className="duel-scores">
          <span className="duel-score">
            <Icon nom="user" taille={14} /> {pseudo} : <strong>{scoreLocal}</strong>
          </span>
          <span className="duel-score">
            <Icon nom="swords" taille={14} /> {adversaire?.pseudo || '…'} :{' '}
            <strong>{scoreAdversaire}</strong>
          </span>
        </div>
      </header>

      {etat.reconnexionEnCours && (
        <p className="duel-banniere" role="alert">
          <Icon nom="alert" taille={16} /> Connexion perdue, reconnexion…
        </p>
      )}
      {etat.adversaireDeconnecte && !etat.reconnexionEnCours && (
        <p className="duel-banniere" role="status">
          <Icon nom="alert" taille={16} /> {adversaire?.pseudo || 'Ton adversaire'} est déconnecté —
          en attente de sa reconnexion (25 s)…
        </p>
      )}

      <div className="duel-minuteur-fond" aria-hidden="true">
        <div
          className={danger ? 'duel-minuteur danger' : 'duel-minuteur'}
          style={{ width: `${Math.round(ratio * 100)}%` }}
        />
      </div>

      {theme && (
        <p className="duel-theme" style={{ '--couleur': theme.couleur } as CSSProperties}>
          <Icon nom={theme.icone || 'question'} taille={14} /> {theme.nom}
        </p>
      )}
      <h2 className="duel-question" key={`q-${etat.indexQuestion}`}>
        {question.q}
      </h2>

      <div className="duel-reponses">
        {question.reponses.map((r, i) => {
          let classe = 'duel-reponse';
          if (manche) {
            if (i === manche.bonne) classe += ' correcte';
            else if (i === choixLocal) classe += ' fausse';
          } else if (i === choixLocal) {
            classe += ' selected';
          }
          return (
            <button
              key={`r-${etat.indexQuestion}-${i}`}
              className={classe}
              disabled={dejaRepondu || manche !== null}
              onClick={() => duel.repondre(i)}
            >
              <span className="duel-lettre">{LETTRES[i]}</span> {r}
            </button>
          );
        })}
      </div>

      <p className="duel-statut" role="status">
        {manche
          ? maReponseManche?.correct
            ? `Bonne réponse ! +${maReponseManche.points} points`
            : maReponseManche && maReponseManche.choix !== null
              ? 'Mauvaise réponse.'
              : 'Temps écoulé !'
          : dejaRepondu
            ? etat.adversaireAPrepondu
              ? `${adversaire?.pseudo || 'Adversaire'} a répondu…`
              : 'Réponse envoyée, en attente de l’adversaire…'
            : 'À toi de jouer !'}
      </p>
      {manche && (
        <p className="duel-bonne">
          Bonne réponse : <strong>{question.reponses[manche.bonne]}</strong>
        </p>
      )}
      {etat.messageInfo && (
        <p className="duel-note" role="status">
          {etat.messageInfo}
        </p>
      )}
      <button className="btn-secondaire duel-quitter" onClick={duel.abandonner}>
        <Icon nom="x" taille={14} /> Abandonner le duel
      </button>
    </div>
  );
}
