// useBadgeAmis.ts — badge de notification de l'écran d'accueil : nombre de
// demandes d'ami et de défis reçus en attente. Recharge toutes les 30 s ;
// silencieux en cas d'erreur (le badge n'est pas critique). Inactif pour les
// invités et en mode ?stockage=local (pas de serveur).
import { useEffect, useState } from 'react';
import { apiAmis, apiDefis } from '@lib/api.js';
import { STORAGE_MODE } from '@lib/storage.js';

const POLL_BADGE_MS = 30_000;

export function useBadgeAmis(actif: boolean): number {
  const [nb, setNb] = useState(0);
  useEffect(() => {
    if (!actif || STORAGE_MODE !== 'd1') return;
    let annule = false;
    const charger = async (): Promise<void> => {
      try {
        const [a, d] = await Promise.all([apiAmis(), apiDefis()]);
        if (!annule) setNb(a.demandesRecues.length + d.recus.length);
      } catch {
        /* badge non critique : on garde la dernière valeur */
      }
    };
    void charger();
    const id = window.setInterval(() => void charger(), POLL_BADGE_MS);
    return () => {
      annule = true;
      window.clearInterval(id);
    };
  }, [actif]);
  return nb;
}
