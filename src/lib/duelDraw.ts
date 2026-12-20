// duelDraw.ts — tirage DÉTERMINISTE des questions d'un duel en ligne (module pur).
// Même graine + même config + même corpus de base = mêmes questions sur les 2
// clients, condition de la comparaison côté serveur (duel-engine.ts) : si les 2
// propositions diffèrent, le duel est annulé.
//
// IMPORTANT : ne JAMAIS utiliser useThemes() ici. Il fusionne des questions
// personnelles/communautaires LOCALES qui diffèrent d'un client à l'autre et
// feraient diverger les tirages. On utilise le corpus de base VERSIONNÉ
// (loadThemes() de @data/questions.js + CORPUS_VERSION), identique sur les 2
// clients tant que la version du corpus est la même (vérifiée par le serveur).
import { drawSeries, hashText, seededRandom, shuffleSeeded } from './draw.js';
import { DUEL_QUESTIONS_EN_LIGNE } from './duelProtocol.js';
import type { ConfigDuelClient, QuestionDuelClient } from './duelProtocol.js';
import type { Question, Theme } from './types.js';

interface QuestionTagguee extends Question {
  themeId: string;
}

/**
 * Filtre de FORME identique à la validation serveur (validerQuestionsDuel dans
 * durable-objects/duel-types.ts) : une question qui ne passerait pas côté serveur
 * est retirée du pool AVANT le tirage, de façon déterministe sur les 2 clients.
 */
function formeValide(q: Question): boolean {
  return (
    typeof q.q === 'string' &&
    q.q.length > 0 &&
    q.q.length <= 500 &&
    Array.isArray(q.reponses) &&
    q.reponses.length >= 2 &&
    q.reponses.length <= 6 &&
    q.reponses.every((r) => typeof r === 'string' && r.length > 0 && r.length <= 200) &&
    Number.isInteger(q.bonne) &&
    q.bonne >= 0 &&
    q.bonne < q.reponses.length &&
    ['facile', 'moyen', 'dur'].includes(q.niveau)
  );
}

/**
 * Tire les questions du duel depuis la graine serveur. Fonction pure : le résultat
 * ne dépend QUE de (seed, config, themes) — pas de Math.random, pas d'état local
 * (ni anti-répétition ni filtre qualité, qui divergents entre clients).
 * Renvoie moins de DUEL_QUESTIONS_EN_LIGNE questions si le pool est trop petit :
 * l'appelant DOIT vérifier la longueur avant d'envoyer le 'pret'.
 */
export function tirageDuel(
  seed: string,
  config: ConfigDuelClient,
  themes: Theme[]
): QuestionDuelClient[] {
  const rand = seededRandom(hashText(`voltquiz-duel-${seed}`));
  let pool: QuestionTagguee[];
  if (config.modeQuestions === 'theme') {
    const theme = themes.find((t) => t.id === config.themeId);
    pool = theme ? theme.questions.map((q) => ({ ...q, themeId: theme.id })) : [];
  } else {
    pool = themes.flatMap((t) => t.questions.map((q) => ({ ...q, themeId: t.id })));
  }
  if (config.niveau) pool = pool.filter((q) => q.niveau === config.niveau);
  pool = pool.filter(formeValide);
  // Diversité : max 2 questions du même sujet, et max 2 par thème en aléatoire
  // (mêmes bornes que le quizz du jour).
  const maxParTheme = config.modeQuestions === 'aleatoire' ? 2 : 0;
  const tirage = drawSeries(pool, DUEL_QUESTIONS_EN_LIGNE, 2, maxParTheme, rand);
  // Mélange des réponses SEEDÉ, consommé dans le même ordre que le tirage
  // (même pattern que dailyQuestions dans lib/draw.ts) : les 2 clients obtiennent
  // le même ordre de réponses et le même index de bonne réponse.
  return tirage.map((q) => {
    const ordre = shuffleSeeded(
      q.reponses.map((_, i) => i),
      rand
    );
    return {
      id: q.id,
      q: q.q,
      reponses: ordre.map((i) => q.reponses[i]),
      bonne: ordre.indexOf(q.bonne),
      niveau: q.niveau,
      themeId: q.themeId,
    };
  });
}
