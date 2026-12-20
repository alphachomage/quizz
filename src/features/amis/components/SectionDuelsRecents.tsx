// SectionDuelsRecents.tsx — « Mes duels récents » : mes 50 derniers duels en
// ligne (GET /api/duels, résumés orientés « vu par moi »), chacun dépliable
// vers le détail points par question (DuelResumeLigne). Chargement à la
// montée de la section ; render-only hors appels API.
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { apiDuels, type DuelResume } from '@lib/api.js';
import DuelResumeLigne from './DuelResumeLigne.jsx';

export default function SectionDuelsRecents(): ReactElement {
  const [duels, setDuels] = useState<DuelResume[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    let annule = false;
    apiDuels()
      .then((r) => {
        if (!annule) setDuels(r.duels);
      })
      .catch((e: unknown) => {
        if (!annule) setErreur(e instanceof Error ? e.message : 'Historique indisponible.');
      });
    return () => {
      annule = true;
    };
  }, []);

  return (
    <section className="duel-carte" aria-label="Mes duels récents">
      <h2>
        <Icon nom="scroll" taille={20} /> Mes duels récents
      </h2>
      {erreur && (
        <p className="duel-erreur" role="alert">
          {erreur}
        </p>
      )}
      {!erreur && duels === null && <p className="duel-note">Chargement…</p>}
      {duels !== null && duels.length === 0 && (
        <p className="duel-note">
          Aucun duel en ligne pour le moment : crée un duel ou défie un ami !
        </p>
      )}
      {duels !== null && duels.length > 0 && (
        <ul className="amis-liste">
          {duels.map((d) => (
            <DuelResumeLigne key={d.id} duel={d} />
          ))}
        </ul>
      )}
    </section>
  );
}
