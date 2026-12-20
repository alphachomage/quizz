// ResultatDuel.tsx — fin du duel en ligne : vainqueur, scores des 2 joueurs,
// delta ELO (duels classés) et revanche (nouveau duel, nouveau code à partager).
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import type { DuelEnLigne } from '../useDuelEnLigne.js';

interface ResultatDuelProps {
  duel: DuelEnLigne;
  onHome: () => void;
}

export default function ResultatDuel({ duel, onHome }: ResultatDuelProps): ReactElement {
  const { etat } = duel;
  const resultat = etat.resultat;
  if (!resultat) {
    return (
      <div className="duel-ecran ecran-centre">
        <div className="duel-carte duel-panel">
          <p className="vide">Résultat indisponible.</p>
          <button className="btn-principal" onClick={onHome}>
            Retour à l'accueil
          </button>
        </div>
      </div>
    );
  }
  const egalite = resultat.vainqueur === 'egalite';
  const gagne = resultat.vainqueur !== null && resultat.vainqueur === etat.pseudoLocal;
  const forfait = resultat.raisonFin === 'forfait';
  const titre = egalite ? 'Égalité !' : gagne ? 'Victoire !' : 'Défaite';
  const icone = egalite ? 'scale' : gagne ? 'trophy' : 'skull';
  // Delta ELO du joueur local : A = 1er joueur arrivé, B = 2e (ordre de etat.joueurs).
  const indexLocal = etat.joueurs.findIndex((j) => j.normalise === etat.pseudoLocal);
  const deltaElo = etat.elo ? (indexLocal === 0 ? etat.elo.deltaA : etat.elo.deltaB) : null;

  return (
    <div className="duel-ecran ecran-centre">
      <div className="duel-carte duel-panel duel-resultat">
        <Icon nom={icone} taille={48} />
        <h1>{titre}</h1>
        {forfait && (
          <p className="duel-note">
            {gagne
              ? 'Ton adversaire a abandonné ou dépassé son délai de reconnexion.'
              : 'Abandon ou délai de reconnexion dépassé.'}
          </p>
        )}
        <ul className="duel-scores-final">
          {resultat.scores.map((s) => (
            <li key={s.pseudo} className={s.pseudo === resultat.vainqueur ? 'gagnant' : ''}>
              <Icon nom="user" taille={16} /> {s.pseudoAffiche} : <strong>{s.score}</strong> pts
              ({s.bonnes} bonnes réponses)
            </li>
          ))}
        </ul>
        {deltaElo !== null && deltaElo !== undefined && (
          <p className="duel-elo">
            ELO : {deltaElo >= 0 ? '+' : ''}
            {deltaElo}
          </p>
        )}
        <div className="duel-actions">
          <button className="btn-principal" onClick={duel.revanche}>
            <Icon nom="replay" taille={16} /> Revanche
          </button>
          <button className="btn-secondaire" onClick={onHome}>
            <Icon nom="home" taille={16} /> Accueil
          </button>
        </div>
        <p className="duel-note">
          La revanche crée un nouveau duel : partage le nouveau code à ton adversaire.
        </p>
      </div>
    </div>
  );
}
