// LobbyDuel.tsx — création d'un duel (thème+niveau ou aléatoire) et reunion par
// code. Le lien d'invitation ?duel=<code> pré-remplit le code et lance la reunion
// automatiquement (one-click pour l'invité). Affiche aussi les DÉFIS REÇUS des
// amis (notification dans l'app) : accepter rejoint la room du défi directement.
import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { readUrlParam } from '@lib/nav.js';
import { clearUrlFlags } from '@app/urlFlags.js';
import { apiAccepterDefi, apiDefis, apiRefuserDefi, type Defi } from '@lib/api.js';
import type { LevelId, Theme } from '@lib/types.js';
import type { DuelEnLigne } from '../useDuelEnLigne.js';

const POLL_DEFIS_LOBBY_MS = 15_000; // rafraîchissement des défis reçus au lobby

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
  const [defisRecus, setDefisRecus] = useState<Defi[]>([]);
  const [erreurDefi, setErreurDefi] = useState<string | null>(null);
  const listeThemes = (themes || []).filter((t) => t.questions.length > 0);

  // Défis reçus : chargement + rafraîchissement périodique tant que le lobby est affiché.
  const chargerDefis = useCallback(async () => {
    try {
      const r = await apiDefis();
      setDefisRecus(r.recus);
    } catch {
      /* silencieux : la section défis n'est pas critique au lobby */
    }
  }, []);
  useEffect(() => {
    void chargerDefis();
    const id = window.setInterval(() => void chargerDefis(), POLL_DEFIS_LOBBY_MS);
    return () => window.clearInterval(id);
  }, [chargerDefis]);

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

  async function accepterDefi(defi: Defi): Promise<void> {
    try {
      const r = await apiAccepterDefi(defi.id);
      if (r.roomId) duel.rejoindreDuel(r.roomId);
    } catch (e) {
      setErreurDefi(e instanceof Error ? e.message : 'Défi impossible à accepter.');
    }
  }

  async function refuserDefi(defi: Defi): Promise<void> {
    try {
      await apiRefuserDefi(defi.id);
      setDefisRecus((precedents) => precedents.filter((d) => d.id !== defi.id));
    } catch (e) {
      setErreurDefi(e instanceof Error ? e.message : 'Défi impossible à refuser.');
    }
  }

  function descriptionDefi(defi: Defi): string {
    if (defi.modeQuestions === 'aleatoire' || !defi.themeId) {
      return 'Questions aléatoires (tous thèmes)';
    }
    const theme = (themes || []).find((t) => t.id === defi.themeId);
    return `Thème ${theme ? theme.nom : defi.themeId}${defi.niveau ? ` — niveau ${defi.niveau}` : ''}`;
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

      <section className="duel-carte" aria-label="Duel classé">
        <h2>
          <Icon nom="trophy" taille={20} /> Duel classé
        </h2>
        <p className="duel-note">
          Affronte un inconnu de ELO proche (matchmaking) : 10 questions aléatoires en
          simultané. Ton ELO bouge à la fin du duel.
        </p>
        <button className="btn-principal" onClick={duel.rejoindreMatchmaking}>
          <Icon nom="swords" taille={16} /> Jouer contre un inconnu (classé)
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

      {defisRecus.length > 0 && (
        <section className="duel-carte" aria-label="Défis reçus">
          <h2>
            <Icon nom="swords" taille={20} /> Défis reçus
          </h2>
          <ul className="amis-liste">
            {defisRecus.map((d) => (
              <li key={d.id} className="amis-ligne">
                <div className="amis-ligne-textes">
                  <strong>{d.autreAffiche}</strong> te défie
                  <span className="duel-note">{descriptionDefi(d)}</span>
                </div>
                <div className="amis-ligne-actions">
                  <button className="btn-principal" onClick={() => void accepterDefi(d)}>
                    <Icon nom="check" taille={16} /> Accepter
                  </button>
                  <button className="btn-secondaire" onClick={() => void refuserDefi(d)}>
                    <Icon nom="x" taille={16} /> Refuser
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {duel.etat.messageErreur && (
        <p className="duel-erreur" role="alert">
          {duel.etat.messageErreur}
        </p>
      )}
      {erreurDefi && (
        <p className="duel-erreur" role="alert">
          {erreurDefi}
        </p>
      )}
    </div>
  );
}
