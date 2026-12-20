// SectionDemandes.tsx — demandes d'ami reçues (accepter/refuser) et envoyées
// (en attente). Render-only : appels API via la prop executer du hook useAmis.
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { apiReponseAmi, type DemandeAmi } from '@lib/api.js';
import type { ExecuterAmis } from '../useAmis.js';

interface SectionDemandesProps {
  recus: DemandeAmi[];
  envoyes: DemandeAmi[];
  executer: ExecuterAmis;
}

export default function SectionDemandes({
  recus,
  envoyes,
  executer,
}: SectionDemandesProps): ReactElement | null {
  if (recus.length === 0 && envoyes.length === 0) return null;
  return (
    <section className="duel-carte" aria-label="Demandes d'ami">
      <h2>
        <Icon nom="user" taille={20} /> Demandes d'ami
      </h2>
      {recus.length > 0 && (
        <ul className="amis-liste">
          {recus.map((d) => (
            <li key={d.id} className="amis-ligne">
              <div className="amis-ligne-textes">
                <strong>{d.pseudoAffiche}</strong> veut être ton ami
                <span className="duel-note">ELO {d.elo}</span>
              </div>
              <div className="amis-ligne-actions">
                <button
                  className="btn-principal"
                  onClick={() =>
                    void executer(() => apiReponseAmi(d.id, 'accepte'), 'Ami ajouté !')
                  }
                >
                  <Icon nom="check" taille={16} /> Accepter
                </button>
                <button
                  className="btn-secondaire"
                  onClick={() =>
                    void executer(() => apiReponseAmi(d.id, 'refuse'), 'Demande refusée.')
                  }
                >
                  <Icon nom="x" taille={16} /> Refuser
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {envoyes.length > 0 && (
        <ul className="amis-liste">
          {envoyes.map((d) => (
            <li key={d.id} className="amis-ligne">
              <div className="amis-ligne-textes">
                Demande envoyée à <strong>{d.pseudoAffiche}</strong>
                <span className="duel-note">En attente de réponse…</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
