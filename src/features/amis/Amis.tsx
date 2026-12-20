// Amis.tsx — écran « Amis » (V2 phase 3) : coquille render-only qui assemble les
// sections (défis, demandes, liste d'amis, ajout) et applique les gates (compte
// requis, mode stockage serveur). Toute la logique vit dans useAmis.ts.
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { STORAGE_MODE } from '@lib/storage.js';
import type { Theme } from '@lib/types.js';
import type { ContexteDuel } from '@lib/duelProtocol.js';
import { useAmis } from './useAmis.js';
import SectionDefis from './components/SectionDefis.jsx';
import SectionDemandes from './components/SectionDemandes.jsx';
import SectionAmis from './components/SectionAmis.jsx';
import SectionAjout from './components/SectionAjout.jsx';
import SectionDuelsRecents from './components/SectionDuelsRecents.jsx';
import SectionClassementElo from './components/SectionClassementElo.jsx';

export interface AmisProps {
  isGuest: boolean;
  themes: Theme[] | null;
  onHome: () => void;
  /** Ouvre l'écran duel en rejoignant une room (défi accepté ou envoyé). */
  onDuel: (contexte: ContexteDuel) => void;
}

function PanelCentre({
  icone,
  titre,
  texte,
  onBouton,
}: {
  icone: string;
  titre: string;
  texte: string;
  onBouton: () => void;
}): ReactElement {
  return (
    <div className="duel-ecran ecran-centre">
      <div className="duel-carte duel-panel">
        <Icon nom={icone} taille={40} />
        <h2>{titre}</h2>
        <p>{texte}</p>
        <button className="btn-principal" onClick={onBouton}>
          Retour à l'accueil
        </button>
      </div>
    </div>
  );
}

export default function Amis({ isGuest, themes, onHome, onDuel }: AmisProps): ReactElement {
  // Gates : pas de compte serveur (invité) ni de serveur du tout (?stockage=local).
  const actif = !isGuest && STORAGE_MODE === 'd1';
  const amis = useAmis(actif);
  if (isGuest) {
    return (
      <PanelCentre
        icone="lock"
        titre="Compte requis"
        texte="Les amis et les défis nécessitent un compte (gratuit). Déconnecte-toi pour créer un compte, puis reviens ici."
        onBouton={onHome}
      />
    );
  }
  if (STORAGE_MODE !== 'd1') {
    return (
      <PanelCentre
        icone="alert"
        titre="Amis indisponibles hors-ligne"
        texte="Les amis et les défis nécessitent la connexion au serveur. Ouvre l'appli sans le paramètre ?stockage=local."
        onBouton={onHome}
      />
    );
  }
  const { donnees } = amis;
  return (
    <div className="duel-ecran">
      <header className="duel-entete">
        <h1>
          <Icon nom="user" taille={28} /> Amis
        </h1>
        <button className="btn-secondaire" onClick={onHome}>
          <Icon nom="home" taille={16} /> Accueil
        </button>
      </header>
      {amis.message && (
        <p className="amis-succes" role="status">
          {amis.message}
        </p>
      )}
      {amis.erreur && (
        <p className="duel-erreur" role="alert">
          {amis.erreur}
        </p>
      )}
      {amis.chargement ? (
        <p className="duel-note">Chargement…</p>
      ) : (
        <>
          <SectionDefis
            recus={donnees.defisRecus}
            envoyes={donnees.defisEnvoyes}
            themes={themes}
            executer={amis.executer}
            onDuel={onDuel}
          />
          <SectionDemandes
            recus={donnees.demandesRecues}
            envoyes={donnees.demandesEnvoyes}
            executer={amis.executer}
          />
          <SectionAmis
            amis={donnees.amis}
            themes={themes}
            executer={amis.executer}
            onDuel={onDuel}
          />
          <SectionDuelsRecents />
          <SectionClassementElo />
          <SectionAjout moi={donnees.moi} executer={amis.executer} />
        </>
      )}
    </div>
  );
}
