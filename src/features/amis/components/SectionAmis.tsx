// SectionAmis.tsx — liste des amis acceptés : ELO, bouton « Défier » (formulaire
// inline thème+niveau ou aléatoire, envoie le défi puis rejoint le salon d'attente
// du duel) et « Retirer ». Render-only : appels API via la prop executer.
import { useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { apiCreerDefi, apiRetirerAmi, type Ami } from '@lib/api.js';
import type { ContexteDuel } from '@lib/duelProtocol.js';
import type { LevelId, Theme } from '@lib/types.js';
import type { ExecuterAmis } from '../useAmis.js';
import HistoriqueAmi from './HistoriqueAmi.jsx';

interface SectionAmisProps {
  amis: Ami[];
  themes: Theme[] | null;
  executer: ExecuterAmis;
  onDuel: (contexte: ContexteDuel) => void;
}

export default function SectionAmis({
  amis,
  themes,
  executer,
  onDuel,
}: SectionAmisProps): ReactElement {
  // Ami dont le formulaire de défi est ouvert (un seul à la fois).
  const [defiOuvert, setDefiOuvert] = useState<string | null>(null);
  // Ami dont l'historique face à face est déplié (un seul à la fois).
  const [historiqueOuvert, setHistoriqueOuvert] = useState<string | null>(null);
  const [modeQuestions, setModeQuestions] = useState<'theme' | 'aleatoire'>('aleatoire');
  const [themeId, setThemeId] = useState('');
  const [niveau, setNiveau] = useState<LevelId | ''>('');
  const listeThemes = (themes || []).filter((t) => t.questions.length > 0);

  function ouvrirDefi(pseudo: string): void {
    setDefiOuvert(defiOuvert === pseudo ? null : pseudo);
    setModeQuestions('aleatoire');
    setThemeId('');
    setNiveau('');
  }

  async function envoyerDefi(ami: Ami): Promise<void> {
    if (modeQuestions === 'theme' && !themeId) return;
    const r = await executer(
      () =>
        apiCreerDefi({
          ami: ami.pseudo,
          modeQuestions,
          themeId: modeQuestions === 'theme' ? themeId : null,
          niveau: niveau === '' ? null : niveau,
        }),
      `Défi envoyé à ${ami.pseudoAffiche} !`
    );
    // Le créateur rejoint la room dès l'envoi : le salon d'attente surveille
    // la réponse de l'ami (defiId) pendant que la notification lui arrive.
    if (r) onDuel({ roomId: r.roomId, defiId: r.id });
  }

  async function retirer(ami: Ami): Promise<void> {
    if (!window.confirm(`Retirer ${ami.pseudoAffiche} de tes amis ?`)) return;
    await executer(() => apiRetirerAmi(ami.pseudo), `${ami.pseudoAffiche} retiré de tes amis.`);
  }

  return (
    <section className="duel-carte" aria-label="Mes amis">
      <h2>
        <Icon nom="user" taille={20} /> Mes amis ({amis.length})
      </h2>
      {amis.length === 0 && (
        <p className="duel-note">
          Aucun ami pour le moment : ajoute un joueur par pseudo ou par code ami ci-dessous.
        </p>
      )}
      <ul className="amis-liste">
        {amis.map((ami) => (
          <li key={ami.pseudo} className="amis-ligne amis-ligne-colonne">
            <div className="amis-ligne">
              <div className="amis-ligne-textes">
                <strong>{ami.pseudoAffiche}</strong>
                <span className="duel-note">ELO {ami.elo}</span>
              </div>
              <div className="amis-ligne-actions">
                <button className="btn-principal" onClick={() => ouvrirDefi(ami.pseudo)}>
                  <Icon nom="swords" taille={16} /> Défier
                </button>
                <button
                  className="btn-secondaire"
                  onClick={() =>
                    setHistoriqueOuvert(historiqueOuvert === ami.pseudo ? null : ami.pseudo)
                  }
                >
                  <Icon nom="scroll" taille={16} /> Historique
                </button>
                <button className="btn-secondaire" onClick={() => void retirer(ami)}>
                  <Icon nom="trash" taille={16} /> Retirer
                </button>
              </div>
            </div>
            {historiqueOuvert === ami.pseudo && <HistoriqueAmi pseudo={ami.pseudo} />}
            {defiOuvert === ami.pseudo && (
              <div className="amis-defi-form">
                <div className="duel-choix-mode" role="group" aria-label="Questions du défi">
                  <button
                    className={modeQuestions === 'aleatoire' ? 'duel-choix actif' : 'duel-choix'}
                    onClick={() => setModeQuestions('aleatoire')}
                  >
                    Aléatoire
                  </button>
                  <button
                    className={modeQuestions === 'theme' ? 'duel-choix actif' : 'duel-choix'}
                    onClick={() => setModeQuestions('theme')}
                  >
                    Thème au choix
                  </button>
                </div>
                {modeQuestions === 'theme' && (
                  <>
                    <label className="duel-champ">
                      <span>Thème</span>
                      <select value={themeId} onChange={(e) => setThemeId(e.target.value)}>
                        <option value="">Choisir un thème…</option>
                        {listeThemes.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.nom}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="duel-champ">
                      <span>Niveau</span>
                      <select
                        value={niveau}
                        onChange={(e) => setNiveau(e.target.value as LevelId | '')}
                      >
                        <option value="">Tous niveaux</option>
                        <option value="facile">Facile</option>
                        <option value="moyen">Moyen</option>
                        <option value="dur">Difficile</option>
                      </select>
                    </label>
                  </>
                )}
                <button
                  className="btn-principal"
                  onClick={() => void envoyerDefi(ami)}
                  disabled={modeQuestions === 'theme' && !themeId}
                >
                  <Icon nom="swords" taille={16} /> Envoyer le défi
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
