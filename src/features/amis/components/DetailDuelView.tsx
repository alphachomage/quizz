// DetailDuelView.tsx — détail persisté d'un duel (DetailDuel, table `duels`) :
// question par question, points et temps de chaque joueur. La bonne réponse
// n'est PAS stockée en texte dans le détail (seulement son index) : on affiche
// donc correct/incorrect + points + temps, pas le texte de la réponse.
// Render-only, partagé par SectionDuelsRecents et HistoriqueAmi.
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import type { DetailDuel } from '@lib/api.js';

function tempsAffiche(tempsMs: number): string {
  return `${(tempsMs / 1000).toFixed(1).replace('.', ',')} s`;
}

export default function DetailDuelView({ detail }: { detail: DetailDuel }): ReactElement {
  const [j1, j2] = detail.joueurs;
  return (
    <div className="duel-detail">
      {detail.questions.map((q, i) => {
        const r1 = j1?.reponses[i];
        const r2 = j2?.reponses[i];
        return (
          <div key={i} className="duel-detail-question">
            <p className="duel-detail-enonce">
              {i + 1}. {q.q}
            </p>
            <div className="duel-detail-joueurs">
              {[
                { j: j1, r: r1 },
                { j: j2, r: r2 },
              ].map(({ j, r }, k) => (
                <div key={k} className="duel-detail-joueur">
                  <span className="duel-detail-nom">{j?.pseudoAffiche || '?'}</span>
                  {r ? (
                    <span className={r.correct ? 'duel-detail-bonne' : 'duel-detail-mauvaise'}>
                      <Icon nom={r.correct ? 'check' : 'x'} taille={14} />
                      {r.correct ? `+${r.points}` : '0'} · {tempsAffiche(r.tempsMs)}
                    </span>
                  ) : (
                    <span className="duel-note">sans réponse</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <p className="duel-note">
        Score final : {j1?.pseudoAffiche} {j1?.score} — {j2?.score} {j2?.pseudoAffiche}
      </p>
    </div>
  );
}
