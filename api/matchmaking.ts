/* global Env */
// api/matchmaking.ts — route WebSocket du matchmaking (V2 phase 5).
// Le token ?token= est vérifié AVANT l'upgrade 101 (comme routeDuel) ; le pseudo
// vient du token et l'ELO est LU EN BASE D1 (jamais déclaré par le client — un
// client ne peut pas tricher son ELO pour tomber sur des adversaires faibles).
// Les deux sont posés en headers sur la requête forwardée au Durable Object
// singleton MATCHMAKING (idFromName('global') : UNE file pour tout le monde).
import { jsonError } from './http.js';
import { sessionValideParToken } from './session.js';
import { normalizePseudo } from './pseudo.js';

export async function routeMatchmaking(request: Request, env: Env, url: URL): Promise<Response> {
  const pseudo = await sessionValideParToken(url.searchParams.get('token'), env);
  if (!pseudo) return jsonError('Session requise pour le matchmaking.', 401);
  if (!env.MATCHMAKING) return jsonError('Durable Object MATCHMAKING non configuré.', 503);
  const compte = await env.DB.prepare('SELECT elo FROM comptes WHERE pseudo_normalise = ?')
    .bind(normalizePseudo(pseudo))
    .first<{ elo: number }>();
  if (!compte) return jsonError('Compte introuvable.', 403);
  const id = env.MATCHMAKING.idFromName('global'); // singleton : une seule file
  const headers = new Headers(request.headers);
  headers.set('x-voltquiz-pseudo', pseudo);
  headers.set('x-voltquiz-elo', String(compte.elo));
  const reqDo = new Request(request, { headers });
  return env.MATCHMAKING.get(id).fetch(reqDo);
}
