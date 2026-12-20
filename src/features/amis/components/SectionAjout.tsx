// SectionAjout.tsx — ajouter un ami : recherche par pseudo (avec relation
// actuelle) ou par code ami VQ-XXXXXX, et affichage de SON propre code ami à
// partager. Render-only : appels API via la prop executer du hook useAmis.
import { useState } from 'react';
import type { ReactElement } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import {
  apiDemandeAmi,
  apiRechercheAmi,
  type MoiAmis,
  type RechercheAmiResponse,
} from '@lib/api.js';
import { copyToClipboard } from '@lib/share.js';
import type { ExecuterAmis } from '../useAmis.js';

interface SectionAjoutProps {
  moi: MoiAmis | null;
  executer: ExecuterAmis;
}

const RELATIONS: Record<string, string> = {
  aucune: '',
  amis: 'Vous êtes déjà amis.',
  demande_envoyee: 'Demande déjà envoyée.',
  demande_recue: 'Ce joueur t’a déjà envoyé une demande (voir ci-dessus).',
};

export default function SectionAjout({ moi, executer }: SectionAjoutProps): ReactElement {
  const [pseudo, setPseudo] = useState('');
  const [resultat, setResultat] = useState<RechercheAmiResponse | null>(null);
  const [rechercheFaite, setRechercheFaite] = useState(false);
  const [codeAmi, setCodeAmi] = useState('');
  const [copie, setCopie] = useState(false);

  async function rechercher(): Promise<void> {
    if (!pseudo.trim()) return;
    try {
      const r = await apiRechercheAmi(pseudo.trim());
      setResultat(r);
    } catch {
      setResultat({ ok: true, trouve: false });
    }
    setRechercheFaite(true);
  }

  async function ajouterParPseudo(): Promise<void> {
    if (!resultat?.pseudoNormalise) return;
    const r = await executer(
      () => apiDemandeAmi({ pseudo: resultat.pseudoNormalise }),
      'Demande envoyée !'
    );
    if (r?.accepte) setResultat({ ...resultat, relation: 'amis' });
  }

  async function ajouterParCode(): Promise<void> {
    if (!codeAmi.trim()) return;
    await executer(() => apiDemandeAmi({ codeAmi: codeAmi.trim() }), 'Demande envoyée !');
    setCodeAmi('');
  }

  async function copierCode(): Promise<void> {
    if (moi && (await copyToClipboard(moi.codeAmi))) {
      setCopie(true);
      window.setTimeout(() => setCopie(false), 2000);
    }
  }

  return (
    <section className="duel-carte" aria-label="Ajouter un ami">
      <h2>
        <Icon nom="plus" taille={20} /> Ajouter un ami
      </h2>
      <label className="duel-champ">
        <span>Pseudo du joueur</span>
        <input
          value={pseudo}
          onChange={(e) => {
            setPseudo(e.target.value);
            setRechercheFaite(false);
          }}
          placeholder="ex. Camille"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      <button className="btn-secondaire" onClick={() => void rechercher()} disabled={!pseudo.trim()}>
        <Icon nom="eye" taille={16} /> Rechercher
      </button>
      {rechercheFaite && resultat && (
        <div className="amis-recherche-resultat" role="status">
          {!resultat.trouve && <p className="duel-note">Aucun compte avec ce pseudo.</p>}
          {resultat.trouve && (
            <>
              <p>
                <strong>{resultat.pseudo}</strong> (ELO {resultat.elo})
              </p>
              {resultat.relation === 'aucune' && (
                <button className="btn-principal" onClick={() => void ajouterParPseudo()}>
                  <Icon nom="plus" taille={16} /> Envoyer une demande
                </button>
              )}
              {resultat.relation && resultat.relation !== 'aucune' && (
                <p className="duel-note">{RELATIONS[resultat.relation]}</p>
              )}
            </>
          )}
        </div>
      )}
      <label className="duel-champ">
        <span>Ou par code ami (VQ-XXXXXX)</span>
        <input
          value={codeAmi}
          onChange={(e) => setCodeAmi(e.target.value.toUpperCase())}
          placeholder="ex. VQ-9F3A2C"
          maxLength={9}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
      </label>
      <button
        className="btn-secondaire"
        onClick={() => void ajouterParCode()}
        disabled={codeAmi.trim().length === 0}
      >
        <Icon nom="plus" taille={16} /> Ajouter par code
      </button>
      {moi && (
        <div className="amis-mon-code">
          <p className="duel-note">Ton code ami à partager :</p>
          <p className="duel-code" aria-label="Ton code ami">
            {moi.codeAmi}
          </p>
          <button className="btn-secondaire" onClick={() => void copierCode()}>
            <Icon nom={copie ? 'check' : 'copy'} taille={16} /> {copie ? 'Copié !' : 'Copier'}
          </button>
        </div>
      )}
    </section>
  );
}
