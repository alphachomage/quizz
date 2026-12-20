// Tests du tirage déterministe du duel en ligne (src/lib/duelDraw.ts) :
// même graine + config + corpus = mêmes questions sur les 2 clients (condition de
// la comparaison serveur), filtres thème/niveau, mélange des réponses, filtre de
// forme miroir de la validation serveur.
import { describe, expect, it } from 'vitest';
import { tirageDuel } from '@lib/duelDraw.js';
import { DUEL_QUESTIONS_EN_LIGNE } from '@lib/duelProtocol.js';
import type { ConfigDuelClient } from '@lib/duelProtocol.js';
import type { Theme } from '@lib/types.js';
import { makeQuestion, makeTheme, makeThemes } from '../../fixtures/questions.fixture.js';

const CONFIG_ALEATOIRE: ConfigDuelClient = {
  type: 'amical',
  themeId: null,
  niveau: null,
  modeQuestions: 'aleatoire',
};

describe('tirageDuel — déterminisme', () => {
  it('même graine + config + corpus = mêmes questions (deep equal)', () => {
    const themes = makeThemes(3, 10);
    const a = tirageDuel('seed-1', CONFIG_ALEATOIRE, themes);
    const b = tirageDuel('seed-1', CONFIG_ALEATOIRE, themes);
    expect(a).toEqual(b);
    expect(a).toHaveLength(DUEL_QUESTIONS_EN_LIGNE);
  });

  it('graine différente = tirage différent', () => {
    const themes = makeThemes(3, 10);
    const a = tirageDuel('seed-1', CONFIG_ALEATOIRE, themes);
    const b = tirageDuel('seed-2', CONFIG_ALEATOIRE, themes);
    expect(a.map((q) => q.q)).not.toEqual(b.map((q) => q.q));
  });

  it('le mélange seedé des réponses conserve la bonne réponse', () => {
    const themes = makeThemes(3, 10);
    const tirage = tirageDuel('seed-1', CONFIG_ALEATOIRE, themes);
    for (const q of tirage) {
      expect(q.reponses).toHaveLength(4);
      expect(new Set(q.reponses).size).toBe(4); // pas de doublon créé
      // makeTheme met la bonne réponse en index 0 (texte finissant par « -0 ») :
      // après mélange, reponses[bonne] doit retrouver CE texte.
      expect(q.reponses[q.bonne]).toMatch(/-0$/);
    }
  });
});

describe('tirageDuel — config thème / niveau', () => {
  it('mode theme : uniquement le thème demandé', () => {
    const themes = makeThemes(3, 10);
    const config: ConfigDuelClient = {
      type: 'amical',
      themeId: 'theme-1',
      niveau: null,
      modeQuestions: 'theme',
    };
    const tirage = tirageDuel('seed-1', config, themes);
    expect(tirage).toHaveLength(DUEL_QUESTIONS_EN_LIGNE);
    expect(tirage.every((q) => q.themeId === 'theme-1')).toBe(true);
  });

  it('filtre par niveau de difficulté', () => {
    const themes = makeThemes(3, 10);
    const config: ConfigDuelClient = {
      type: 'amical',
      themeId: 'theme-0',
      niveau: 'dur',
      modeQuestions: 'theme',
    };
    const tirage = tirageDuel('seed-1', config, themes);
    expect(tirage.length).toBeGreaterThan(0);
    expect(tirage.every((q) => q.niveau === 'dur')).toBe(true);
  });

  it('thème inconnu = pool vide', () => {
    const config: ConfigDuelClient = {
      type: 'amical',
      themeId: 'inconnu',
      niveau: null,
      modeQuestions: 'theme',
    };
    expect(tirageDuel('seed-1', config, makeThemes(2, 10))).toHaveLength(0);
  });

  it('aléatoire : max 2 questions par thème quand le pool est assez grand', () => {
    // 6 thèmes : la 1re passe de drawSeries suffit à remplir les 10 questions
    // sans « compléter » au-delà du plafond (comportement documenté de drawSeries).
    const themes = makeThemes(6, 10);
    const tirage = tirageDuel('seed-1', CONFIG_ALEATOIRE, themes);
    expect(tirage).toHaveLength(DUEL_QUESTIONS_EN_LIGNE);
    const compte = new Map<string, number>();
    for (const q of tirage) {
      const th = q.themeId || '';
      compte.set(th, (compte.get(th) || 0) + 1);
    }
    for (const n of compte.values()) expect(n).toBeLessThanOrEqual(2);
  });
});

describe('tirageDuel — filtre de forme (miroir de la validation serveur)', () => {
  it('exclut les questions mal formées du pool avant le tirage', () => {
    const theme: Theme = makeTheme({ id: 't', perLevel: 10 });
    theme.questions.push(makeQuestion({ q: 'X'.repeat(501), niveau: 'facile' })); // trop long
    theme.questions.push(makeQuestion({ q: 'Une seule ?', reponses: ['a'], bonne: 0, niveau: 'facile' }));
    theme.questions.push(
      makeQuestion({ q: 'Hors bornes ?', reponses: ['a', 'b'], bonne: 5, niveau: 'facile' })
    );
    const config: ConfigDuelClient = {
      type: 'amical',
      themeId: 't',
      niveau: null,
      modeQuestions: 'theme',
    };
    const tirage = tirageDuel('seed-1', config, [theme]);
    expect(tirage.some((q) => q.q.length > 500)).toBe(false);
    expect(tirage.every((q) => q.reponses.length >= 2 && q.bonne < q.reponses.length)).toBe(true);
  });

  it('pool trop petit : renvoie moins de 10 questions (l appelant doit vérifier)', () => {
    const petit: Theme = {
      id: 'p',
      nom: 'Petit',
      icone: 'question',
      couleur: '#ffffff',
      questions: [makeQuestion(), makeQuestion({ q: 'Q2 ?' })],
    };
    const config: ConfigDuelClient = {
      type: 'amical',
      themeId: 'p',
      niveau: null,
      modeQuestions: 'theme',
    };
    expect(tirageDuel('seed-1', config, [petit]).length).toBeLessThan(DUEL_QUESTIONS_EN_LIGNE);
  });
});
