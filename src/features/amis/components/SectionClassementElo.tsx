// SectionClassementElo.tsx — classement ELO des duels classés (GET
// /api/classement-elo) avec bascule « Global » / « Mes amis » (?amis=1 : moi +
// amis acceptés). L'ELO ne bouge que sur les duels de type 'classe'
// (matchmaking, phase 5) ; en attendant, tout le monde est à 1000.
// Render-only hors appels API.
import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { apiClassementElo, type ClassementEloRow } from '@lib/api.js';

export default function SectionClassementElo(): ReactElement {
  const [entreAmis, setEntreAmis] = useState(false);
  const [rows, setRows] = useState<ClassementEloRow[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async (amis: boolean) => {
    setRows(null);
    setErreur(null);
    try {
      const r = await apiClassementElo(amis);
      setRows(r.rows);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Classement indisponible.');
    }
  }, []);

  useEffect(() => {
    void charger(entreAmis);
  }, [entreAmis, charger]);

  return (
    <section className="duel-carte" aria-label="Classement ELO">
      <h2>
        <Icon nom="podium" taille={20} /> Classement ELO
      </h2>
      <div className="duel-choix-mode" role="group" aria-label="Portée du classement">
        <button
          className={!entreAmis ? 'duel-choix actif' : 'duel-choix'}
          onClick={() => setEntreAmis(false)}
        >
          Global
        </button>
        <button
          className={entreAmis ? 'duel-choix actif' : 'duel-choix'}
          onClick={() => setEntreAmis(true)}
        >
          Mes amis
        </button>
      </div>
      <p className="duel-note">
        L'ELO évolue uniquement dans les duels classés contre un inconnu (matchmaking).
      </p>
      {erreur && (
        <p className="duel-erreur" role="alert">
          {erreur}
        </p>
      )}
      {!erreur && rows === null && <p className="duel-note">Chargement…</p>}
      {rows !== null && rows.length === 0 && (
        <p className="duel-note">Personne dans ce classement pour le moment.</p>
      )}
      {rows !== null && rows.length > 0 && (
        <ul className="amis-liste">
          {rows.map((r) => (
            <li key={r.pseudo} className={r.moi ? 'amis-ligne elo-moi' : 'amis-ligne'}>
              <div className="amis-ligne-textes">
                <span>
                  <strong>
                    {r.rang}. {r.pseudoAffiche}
                  </strong>
                  {r.moi ? ' (toi)' : ''}
                </span>
              </div>
              <span className="elo-valeur">{r.elo}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
