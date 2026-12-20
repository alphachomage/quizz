// HistoriqueAmi.tsx — historique contre UN ami (GET /api/duels/amis/<pseudo>,
// amitié acceptée requise côté serveur) : statistiques V/D/égalités + liste des
// duels contre lui, chacun dépliable vers le détail (DuelResumeLigne). Affiché
// déplié sous une ligne d'ami dans SectionAmis (bouton « Historique »).
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { apiDuelsAmis, type DuelsAmisResponse } from '@lib/api.js';
import DuelResumeLigne from './DuelResumeLigne.jsx';

export default function HistoriqueAmi({
  pseudo,
}: {
  pseudo: string;
}): ReactElement {
  const [data, setData] = useState<DuelsAmisResponse | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    let annule = false;
    apiDuelsAmis(pseudo)
      .then((r) => {
        if (!annule) setData(r);
      })
      .catch((e: unknown) => {
        if (!annule) setErreur(e instanceof Error ? e.message : 'Historique indisponible.');
      });
    return () => {
      annule = true;
    };
  }, [pseudo]);

  if (erreur) {
    return (
      <p className="duel-erreur" role="alert">
        {erreur}
      </p>
    );
  }
  if (!data) return <p className="duel-note">Chargement de l'historique…</p>;
  const { stats } = data;
  return (
    <div className="amis-defi-form">
      <p className="duel-note">
        Face à face : <strong>{stats.victoires}</strong> victoire(s) —{' '}
        <strong>{stats.defaites}</strong> défaite(s) — <strong>{stats.egalites}</strong>{' '}
        égalité(s) ({stats.total} duel(s) terminé(s))
      </p>
      {data.duels.length === 0 ? (
        <p className="duel-note">Aucun duel contre {data.ami.pseudoAffiche} pour le moment.</p>
      ) : (
        <ul className="amis-liste">
          {data.duels.map((d) => (
            <DuelResumeLigne key={d.id} duel={d} />
          ))}
        </ul>
      )}
    </div>
  );
}
