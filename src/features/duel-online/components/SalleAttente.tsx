// SalleAttente.tsx — salon d'attente du duel : code à partager (copie ou lien
// d'invitation), joueurs présents, bouton quitter. La partie démarre toute seule
// quand le 2e joueur rejoint (messages 'initialisation' puis 'debut' du serveur).
import { useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { copyToClipboard, shareNative } from '@lib/share.js';
import { currentOrigin } from '@lib/nav.js';
import type { DuelEnLigne } from '../useDuelEnLigne.js';

export default function SalleAttente({ duel }: { duel: DuelEnLigne }): ReactElement {
  const { etat } = duel;
  const [copie, setCopie] = useState(false);
  const code = etat.roomId || '';

  async function copier(): Promise<void> {
    if (await copyToClipboard(code)) {
      setCopie(true);
      window.setTimeout(() => setCopie(false), 2000);
    }
  }

  async function partager(): Promise<void> {
    // Lien d'invitation one-click : ?duel=<code> ouvre l'appli sur la reunion.
    await shareNative({
      text: 'Rejoins mon duel VQuizz !',
      url: `${currentOrigin()}/?duel=${code}`,
    });
  }

  return (
    <div className="duel-ecran ecran-centre">
      <div className="duel-carte duel-panel">
        <h1>
          <Icon nom="swords" taille={28} /> Salon du duel
        </h1>
        <p>Partage ce code (ou le lien) à ton adversaire :</p>
        <p className="duel-code" aria-label="Code du duel">
          {code}
        </p>
        <div className="duel-actions">
          <button className="btn-secondaire" onClick={() => void copier()}>
            <Icon nom={copie ? 'check' : 'copy'} taille={16} /> {copie ? 'Copié !' : 'Copier le code'}
          </button>
          <button className="btn-secondaire" onClick={() => void partager()}>
            <Icon nom="share" taille={16} /> Partager le lien
          </button>
        </div>
        <p className="duel-note" role="status">
          En attente de l'adversaire… {etat.joueurs.length}/2 joueurs connectés
        </p>
        <ul className="duel-joueurs">
          {etat.joueurs.map((j) => (
            <li key={j.normalise}>
              <Icon nom="user" taille={16} /> {j.pseudo}
              {j.normalise === etat.pseudoLocal ? ' (toi)' : ''}
            </li>
          ))}
        </ul>
        <button className="btn-secondaire" onClick={duel.abandonner}>
          <Icon nom="x" taille={16} /> Quitter le salon
        </button>
      </div>
    </div>
  );
}
