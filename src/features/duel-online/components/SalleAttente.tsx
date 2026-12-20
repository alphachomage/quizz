// SalleAttente.tsx — salon d'attente du duel : code à partager (copie ou lien
// d'invitation), joueurs présents, bouton quitter. La partie démarre toute seule
// quand le 2e joueur rejoint (messages 'initialisation' puis 'debut' du serveur).
//
// Variante « défi entre amis » (prop defiId) : le code n'a plus à être partagé
// (l'ami est notifié dans l'app) ; le salon SURVEILLE la réponse du défi en
// interrogeant GET /api/defis/<id> toutes les 4 s : refus/expiration/annulation
// -> message + retour au lobby ; acceptation -> le WebSocket fait le reste.
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { copyToClipboard, shareNative } from '@lib/share.js';
import { currentOrigin } from '@lib/nav.js';
import { apiAnnulerDefi, apiDefi } from '@lib/api.js';
import type { DuelEnLigne } from '../useDuelEnLigne.js';

const POLL_DEFI_MS = 4_000; // surveillance de la réponse au défi

interface SalleAttenteProps {
  duel: DuelEnLigne;
  /** Défi en cours d'envoi (créateur) : surveille la réponse de l'ami. */
  defiId?: string | null;
}

export default function SalleAttente({ duel, defiId = null }: SalleAttenteProps): ReactElement {
  const { etat } = duel;
  const [copie, setCopie] = useState(false);
  const [messageDefi, setMessageDefi] = useState<string | null>(null);
  const [defiAccepte, setDefiAccepte] = useState(false);
  const code = etat.roomId || '';

  // Surveillance de la réponse au défi (créateur uniquement, defiId présent).
  useEffect(() => {
    if (!defiId) return;
    let annule = false;
    const interroger = async (): Promise<void> => {
      try {
        const r = await apiDefi(defiId);
        if (annule) return;
        const statut = r.defi.statut;
        if (statut === 'accepte') {
          setDefiAccepte(true); // le WS enchaîne : initialisation puis debut
        } else if (statut === 'refuse') {
          setMessageDefi(`${r.defi.autreAffiche} a refusé le défi.`);
        } else if (statut === 'expire') {
          setMessageDefi('Le défi a expiré (24 h sans réponse).');
        } else if (statut === 'annule') {
          setMessageDefi('Le défi a été annulé.');
        }
      } catch {
        /* erreur réseau transitoire : on réessaiera au prochain tick */
      }
    };
    void interroger();
    const id = window.setInterval(() => void interroger(), POLL_DEFI_MS);
    return () => {
      annule = true;
      window.clearInterval(id);
    };
  }, [defiId]);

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

  function quitter(): void {
    // Créateur d'un défi encore en attente : on annule le défi côté serveur
    // (sinon l'ami recevrait une notification pour un duel abandonné).
    if (defiId && !defiAccepte && !messageDefi) {
      void apiAnnulerDefi(defiId).catch(() => undefined);
    }
    duel.abandonner();
  }

  return (
    <div className="duel-ecran ecran-centre">
      <div className="duel-carte duel-panel">
        <h1>
          <Icon nom="swords" taille={28} /> Salon du duel
        </h1>
        {messageDefi ? (
          <>
            <p role="alert">{messageDefi}</p>
            <button className="btn-principal" onClick={duel.retourLobby}>
              Retour au lobby
            </button>
          </>
        ) : defiId ? (
          <>
            <p role="status">
              {defiAccepte
                ? 'Défi accepté ! Préparation du duel…'
                : 'Défi envoyé ! En attente de la réponse de ton ami…'}
            </p>
            <ul className="duel-joueurs">
              {etat.joueurs.map((j) => (
                <li key={j.normalise}>
                  <Icon nom="user" taille={16} /> {j.pseudo}
                  {j.normalise === etat.pseudoLocal ? ' (toi)' : ''}
                </li>
              ))}
            </ul>
            <button className="btn-secondaire" onClick={quitter}>
              <Icon nom="x" taille={16} /> Annuler le défi
            </button>
          </>
        ) : (
          <>
            <p>Partage ce code (ou le lien) à ton adversaire :</p>
            <p className="duel-code" aria-label="Code du duel">
              {code}
            </p>
            <div className="duel-actions">
              <button className="btn-secondaire" onClick={() => void copier()}>
                <Icon nom={copie ? 'check' : 'copy'} taille={16} />{' '}
                {copie ? 'Copié !' : 'Copier le code'}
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
          </>
        )}
      </div>
    </div>
  );
}
