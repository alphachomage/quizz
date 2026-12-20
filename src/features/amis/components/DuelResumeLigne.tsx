// DuelResumeLigne.tsx — une ligne de résumé de duel (DuelResume, orientée « vu
// par moi ») avec bouton « Détail » qui charge le détail persisté à la demande
// (GET /api/duels/<id>, participants seuls) et l'affiche (DetailDuelView).
// Render-only partagé par SectionDuelsRecents et HistoriqueAmi.
import { useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { apiDuelDetail, type DuelResume, type DetailDuel } from '@lib/api.js';
import DetailDuelView from './DetailDuelView.jsx';

const RESULTATS: Record<string, { label: string; icone: string; classe: string }> = {
  victoire: { label: 'Victoire', icone: 'trophy', classe: 'resume-victoire' },
  defaite: { label: 'Défaite', icone: 'x', classe: 'resume-defaite' },
  egalite: { label: 'Égalité', icone: 'scale', classe: 'resume-egalite' },
  en_cours: { label: 'En cours', icone: 'refresh', classe: 'resume-encours' },
  annule: { label: 'Annulé', icone: 'alert', classe: 'resume-annule' },
};

function dateAffichee(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR');
}

export default function DuelResumeLigne({ duel }: { duel: DuelResume }): ReactElement {
  const [ouvert, setOuvert] = useState(false);
  const [detail, setDetail] = useState<DetailDuel | null>(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const res = RESULTATS[duel.resultat] || RESULTATS.annule;

  async function basculer(): Promise<void> {
    if (ouvert) {
      setOuvert(false);
      return;
    }
    setOuvert(true);
    if (detail || chargement) return;
    setChargement(true);
    setErreur(null);
    try {
      const r = await apiDuelDetail(duel.id);
      setDetail(r.detail);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Détail indisponible.');
    } finally {
      setChargement(false);
    }
  }

  return (
    <li className="resume-duel">
      <div className="amis-ligne">
        <div className="amis-ligne-textes">
          <span className={`resume-badge ${res.classe}`}>
            <Icon nom={res.icone} taille={14} /> {res.label}
          </span>
          <span>
            contre <strong>{duel.adversaireAffiche}</strong> — {duel.scoreMoi} à{' '}
            {duel.scoreAdversaire}
            {duel.eloDelta !== null && (
              <span className="duel-note">
                {' '}
                (ELO {duel.eloDelta > 0 ? '+' : ''}
                {duel.eloDelta})
              </span>
            )}
          </span>
          <span className="duel-note">{dateAffichee(duel.creeLe)}</span>
        </div>
        <div className="amis-ligne-actions">
          <button className="btn-secondaire" onClick={() => void basculer()}>
            <Icon nom="eye" taille={16} /> {ouvert ? 'Masquer' : 'Détail'}
          </button>
        </div>
      </div>
      {ouvert && (
        <div className="resume-detail">
          {chargement && <p className="duel-note">Chargement du détail…</p>}
          {erreur && (
            <p className="duel-erreur" role="alert">
              {erreur}
            </p>
          )}
          {detail && <DetailDuelView detail={detail} />}
          {!chargement && !erreur && !detail && (
            <p className="duel-note">Pas de détail enregistré pour ce duel.</p>
          )}
        </div>
      )}
    </li>
  );
}
