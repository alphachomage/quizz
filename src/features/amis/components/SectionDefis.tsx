// SectionDefis.tsx — défis entre amis : reçus (accepter -> rejoint la room du
// duel, refuser) et envoyés (statut, annulation tant qu'en attente). Render-only :
// les appels API passent par le hook useAmis (prop executer).
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { apiAccepterDefi, apiAnnulerDefi, apiRefuserDefi, type Defi } from '@lib/api.js';
import type { ContexteDuel } from '@lib/duelProtocol.js';
import type { ExecuterAmis } from '../useAmis.js';
import type { Theme } from '@lib/types.js';

interface SectionDefisProps {
  recus: Defi[];
  envoyes: Defi[];
  themes: Theme[] | null;
  executer: ExecuterAmis;
  onDuel: (contexte: ContexteDuel) => void;
}

/** Description lisible de la config du défi (thème+niveau ou aléatoire). */
function descriptionDefi(defi: Defi, themes: Theme[] | null): string {
  if (defi.modeQuestions === 'aleatoire' || !defi.themeId) return 'Questions aléatoires (tous thèmes)';
  const theme = (themes || []).find((t) => t.id === defi.themeId);
  const nomTheme = theme ? theme.nom : defi.themeId;
  return `Thème ${nomTheme}${defi.niveau ? ` — niveau ${defi.niveau}` : ' — tous niveaux'}`;
}

const STATUTS_ENVOYES: Record<string, string> = {
  en_attente: 'En attente de réponse…',
  accepte: 'Accepté',
  refuse: 'Refusé',
  annule: 'Annulé',
  expire: 'Expiré',
};

export default function SectionDefis({
  recus,
  envoyes,
  themes,
  executer,
  onDuel,
}: SectionDefisProps): ReactElement | null {
  if (recus.length === 0 && envoyes.length === 0) return null;

  async function accepter(defi: Defi): Promise<void> {
    const r = await executer(() => apiAccepterDefi(defi.id), 'Défi accepté !');
    // Rejoint la room créée par l'ami (le créateur y attend déjà) : le duel
    // démarre dès que les 2 joueurs sont connectés.
    if (r?.roomId) onDuel({ roomId: r.roomId, defiId: null });
  }

  return (
    <section className="duel-carte" aria-label="Défis entre amis">
      <h2>
        <Icon nom="swords" taille={20} /> Défis
      </h2>
      {recus.length > 0 && (
        <ul className="amis-liste">
          {recus.map((d) => (
            <li key={d.id} className="amis-ligne">
              <div className="amis-ligne-textes">
                <strong>{d.autreAffiche}</strong> te défie
                <span className="duel-note">{descriptionDefi(d, themes)}</span>
              </div>
              <div className="amis-ligne-actions">
                <button className="btn-principal" onClick={() => void accepter(d)}>
                  <Icon nom="check" taille={16} /> Accepter
                </button>
                <button
                  className="btn-secondaire"
                  onClick={() => void executer(() => apiRefuserDefi(d.id), 'Défi refusé.')}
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
                Défi à <strong>{d.autreAffiche}</strong>
                <span className="duel-note">
                  {descriptionDefi(d, themes)} — {STATUTS_ENVOYES[d.statut] || d.statut}
                </span>
              </div>
              {d.statut === 'en_attente' && (
                <div className="amis-ligne-actions">
                  <button
                    className="btn-secondaire"
                    onClick={() => void executer(() => apiAnnulerDefi(d.id), 'Défi annulé.')}
                  >
                    <Icon nom="x" taille={16} /> Annuler
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
