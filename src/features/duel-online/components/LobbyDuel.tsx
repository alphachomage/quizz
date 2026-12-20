// LobbyDuel.tsx — création d'un duel (thème+niveau ou aléatoire) et reunion par
// code. Le lien d'invitation ?duel=<code> pré-remplit le code et lance la reunion
// automatiquement (one-click pour l'invité).
import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { readUrlParam } from '@lib/nav.js';
import { clearUrlFlags } from '@app/urlFlags.js';
import type { LevelId, Theme } from '@lib/types.js';
import type { DuelEnLigne } from '../useDuelEnLigne.js';

interface LobbyDuelProps {
  duel: DuelEnLigne;
  themes: Theme[] | null;
  onHome: () => void;
}

export default function LobbyDuel({ duel, themes, onHome }: LobbyDuelProps): ReactElement {
  const [modeQuestions, setModeQuestions] = useState<'theme' | 'aleatoire'>('theme');
  const [themeId, setThemeId] = useState('');
  const [niveau, setNiveau] = useState<LevelId | ''>('');
  // Lien d'invitation : ?duel=<code> pré-remplit le champ.
  const [code, setCode] = useState(() => readUrlParam('duel') || '');
  const listeThemes = (themes || []).filter((t) => t.questions.length > 0);

  // Arrivée via un lien d'invitation : on rejoint directement, puis on nettoie l'URL.
  useEffect(() => {
    const codeLien = readUrlParam('duel');
    if (codeLien && /^[0-9a-f]{8}$/i.test(codeLien.trim())) {
      duel.rejoindreDuel(codeLien);
      clearUrlFlags(['duel']);
    }
    // Une seule fois au montage : l'action de reunion est stable (useCallback).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function creer(): void {
    if (modeQuestions === 'theme' && !themeId) return;
    duel.creerDuel({
      type: 'amical',
      themeId: modeQuestions === 'theme' ? themeId : null,
      niveau: niveau === '' ? null : niveau,
      modeQuestions,
    });
  }

  return (
    <div className="duel-ecran">
      <header className="duel-entete">
        <h1>
          <Icon nom="swords" taille={28} /> Duel en ligne
        </h1>
        <button className="btn-secondaire" onClick={onHome}>
          <Icon nom="home" taille={16} /> Accueil
        </button>
      </header>

      <section className="duel-carte" aria-label="Créer un duel">
        <h2>Créer un duel</h2>
        <div className="duel-choix-mode" role="group" aria-label="Questions du duel">
          <button
            className={modeQuestions === 'theme' ? 'duel-choix actif' : 'duel-choix'}
            onClick={() => setModeQuestions('theme')}
          >
            Thème au choix
          </button>
          <button
            className={modeQuestions === 'aleatoire' ? 'duel-choix actif' : 'duel-choix'}
            onClick={() => setModeQuestions('aleatoire')}
          >
            Aléatoire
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
        <p className="duel-note">10 questions, jouées en simultané par les 2 joueurs.</p>
        <button
          className="btn-principal"
          onClick={creer}
          disabled={modeQuestions === 'theme' && !themeId}
        >
          <Icon nom="swords" taille={16} /> Créer le duel
        </button>
      </section>

      <section className="duel-carte" aria-label="Rejoindre un duel">
        <h2>Rejoindre avec un code</h2>
        <label className="duel-champ">
          <span>Code du duel</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="ex. 1a2b3c4d"
            maxLength={8}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </label>
        <button
          className="btn-principal"
          onClick={() => duel.rejoindreDuel(code)}
          disabled={code.trim().length === 0}
        >
          <Icon nom="forward" taille={16} /> Rejoindre
        </button>
      </section>

      {duel.etat.messageErreur && (
        <p className="duel-erreur" role="alert">
          {duel.etat.messageErreur}
        </p>
      )}
    </div>
  );
}
