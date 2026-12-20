// useAmis.ts — hook de données de l'écran Amis (V2 phase 3) : liste des amis,
// demandes reçues/envoyées, défis reçus/envoyés. Recharge toutes les 30 s
// (notifications dans l'app) et après chaque action. Toute la logique d'appel
// API vit ici ; les composants de ./components/ sont render-only.
import { useCallback, useEffect, useState } from 'react';
import {
  apiAmis,
  apiDefis,
  type Ami,
  type Defi,
  type DemandeAmi,
  type MoiAmis,
} from '@lib/api.js';

const POLL_AMIS_MS = 30_000; // notifications amis/défis : recharge périodique

export interface DonneesAmis {
  moi: MoiAmis | null;
  amis: Ami[];
  demandesRecues: DemandeAmi[];
  demandesEnvoyes: DemandeAmi[];
  defisRecus: Defi[];
  defisEnvoyes: Defi[];
}

const DONNEES_VIDES: DonneesAmis = {
  moi: null,
  amis: [],
  demandesRecues: [],
  demandesEnvoyes: [],
  defisRecus: [],
  defisEnvoyes: [],
};

/** Exécute une action API : succès -> message + recharge ; erreur -> message
 *  d'erreur affichée. Renvoie le résultat (ou null si échec) pour enchaîner
 *  côté composant (ex. rejoindre la room d'un défi accepté). */
export type ExecuterAmis = <T>(
  action: () => Promise<T>,
  succes?: string
) => Promise<T | null>;

export interface AmisApi {
  donnees: DonneesAmis;
  chargement: boolean;
  erreur: string | null;
  message: string | null;
  executer: ExecuterAmis;
  refresh: () => Promise<void>;
}

export function useAmis(actif = true): AmisApi {
  const [donnees, setDonnees] = useState<DonneesAmis>(DONNEES_VIDES);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [a, d] = await Promise.all([apiAmis(), apiDefis()]);
      setDonnees({
        moi: a.moi,
        amis: a.amis,
        demandesRecues: a.demandesRecues,
        demandesEnvoyes: a.demandesEnvoyes,
        defisRecus: d.recus,
        defisEnvoyes: d.envoyes,
      });
      setErreur(null);
    } catch (e) {
      setErreur(e instanceof Error ? e.message : 'Chargement impossible.');
    } finally {
      setChargement(false);
    }
  }, []);

  // Chargement initial + recharge périodique (notifications dans l'app).
  // Inactif (invité, hors-ligne) : aucun appel API.
  useEffect(() => {
    if (!actif) {
      setChargement(false);
      return;
    }
    void refresh();
    const id = window.setInterval(() => void refresh(), POLL_AMIS_MS);
    return () => window.clearInterval(id);
  }, [actif, refresh]);

  const executer = useCallback<ExecuterAmis>(
    async <T,>(action: () => Promise<T>, succes?: string): Promise<T | null> => {
      try {
        const resultat = await action();
        setErreur(null);
        setMessage(succes ?? null);
        await refresh();
        return resultat;
      } catch (e) {
        setMessage(null);
        setErreur(e instanceof Error ? e.message : 'Action impossible.');
        return null;
      }
    },
    [refresh]
  );

  return { donnees, chargement, erreur, message, executer, refresh };
}
