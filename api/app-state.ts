/* global Env */
// api/app-state.ts — lecture du marqueur global de remise à zéro.

export async function lireGenerationReset(env: Env): Promise<string> {
  if (!env.DB) return '';
  try {
    const row = await env.DB.prepare("SELECT valeur FROM app_state WHERE cle = 'reset_generation'")
      .first<{ valeur: string }>();
    return row?.valeur || '';
  } catch {
    // Avant la migration 0006, ou si la base est indisponible : ne pas purger le cache.
    return '';
  }
}
