// DuelOnline.tsx — écran « Duel en ligne » : coquille qui aiguille selon la phase
// (lobby, attente, partie, résultat) et applique les gates (compte requis, mode
// stockage serveur). Toute la logique vit dans useDuelEnLigne.ts + duelReducer.ts.
// L'entrée par défi entre amis (prop contexteDuel) rejoint automatiquement la
// room et transmet defiId au salon d'attente (surveillance de la réponse).
import { useEffect, useRef } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { STORAGE_MODE } from '@lib/storage.js';
import type { Theme } from '@lib/types.js';
import type { ContexteDuel } from '@lib/duelProtocol.js';
import { useDuelEnLigne } from './useDuelEnLigne.js';
import LobbyDuel from './components/LobbyDuel.jsx';
import SalleAttente from './components/SalleAttente.jsx';
import PartieDuel from './components/PartieDuel.jsx';
import ResultatDuel from './components/ResultatDuel.jsx';
import FileAttenteMatchmaking from './components/FileAttenteMatchmaking.jsx';

export interface DuelOnlineProps {
  pseudo: string;
  isGuest: boolean;
  themes: Theme[] | null;
  /** Entrée par défi : rejoint la room automatiquement au montage. */
  contexteDuel?: ContexteDuel | null;
  onHome: () => void;
}

interface PanelCentreProps {
  icone: string;
  titre: string;
  texte: string;
  labelBouton: string;
  onBouton: () => void;
}

function PanelCentre({ icone, titre, texte, labelBouton, onBouton }: PanelCentreProps): ReactElement {
  return (
    <div className="duel-ecran ecran-centre">
      <div className="duel-carte duel-panel">
        <Icon nom={icone} taille={40} />
        <h2>{titre}</h2>
        <p>{texte}</p>
        <button className="btn-principal" onClick={onBouton}>
          {labelBouton}
        </button>
      </div>
    </div>
  );
}

export default function DuelOnline({
  pseudo,
  isGuest,
  themes,
  contexteDuel,
  onHome,
}: DuelOnlineProps): ReactElement {
  const duel = useDuelEnLigne();
  // Entrée par défi (écran Amis) : rejoint la room une seule fois au montage.
  // Derrière les gates (invité / hors-ligne) : pas de tentative de reunion.
  const reunionFaiteRef = useRef(false);
  useEffect(() => {
    if (isGuest || STORAGE_MODE !== 'd1') return;
    if (contexteDuel?.roomId && !reunionFaiteRef.current) {
      reunionFaiteRef.current = true;
      duel.rejoindreDuel(contexteDuel.roomId);
    }
  }, [contexteDuel, duel, isGuest]);
  // Gate 1 : les invités n'ont ni compte serveur ni persistance -> pas de duel en ligne.
  if (isGuest) {
    return (
      <PanelCentre
        icone="lock"
        titre="Compte requis"
        texte="Le duel en ligne nécessite un compte (gratuit) : sans compte, pas de classement ni d'historique. Déconnecte-toi pour créer un compte, puis reviens ici."
        labelBouton="Retour à l'accueil"
        onBouton={onHome}
      />
    );
  }
  // Gate 2 : le mode ?stockage=local n'a pas de serveur -> pas de duel en ligne.
  if (STORAGE_MODE !== 'd1') {
    return (
      <PanelCentre
        icone="alert"
        titre="Duel indisponible hors-ligne"
        texte="Le duel en ligne nécessite la connexion au serveur. Ouvre l'appli sans le paramètre ?stockage=local pour jouer en duel."
        labelBouton="Retour à l'accueil"
        onBouton={onHome}
      />
    );
  }
  const { etat } = duel;
  switch (etat.phase) {
    case 'connexion':
      return (
        <PanelCentre
          icone="refresh"
          titre="Connexion…"
          texte="Connexion au serveur de duel en cours."
          labelBouton="Annuler"
          onBouton={duel.retourLobby}
        />
      );
    case 'attente':
      return <SalleAttente duel={duel} defiId={contexteDuel?.defiId ?? null} />;
    case 'matchmaking':
      return <FileAttenteMatchmaking duel={duel} />;
    case 'initialisation':
      return (
        <PanelCentre
          icone="refresh"
          titre="Préparation…"
          texte="Les questions du duel sont en cours de préparation."
          labelBouton="Quitter"
          onBouton={duel.abandonner}
        />
      );
    case 'partie':
      return <PartieDuel duel={duel} pseudo={pseudo} themes={themes} />;
    case 'resultat':
      return <ResultatDuel duel={duel} onHome={onHome} />;
    case 'erreur':
      return (
        <PanelCentre
          icone="alert"
          titre="Duel interrompu"
          texte={etat.messageErreur || 'Une erreur est survenue.'}
          labelBouton="Réessayer"
          onBouton={duel.retourLobby}
        />
      );
    default:
      return <LobbyDuel duel={duel} themes={themes} onHome={onHome} />;
  }
}
