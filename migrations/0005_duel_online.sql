-- migrations/0005_duel_online.sql — duel en ligne (V2) : historique des duels,
-- ELO des duels classés, système d'amis et défis entre amis.
-- Appliquée en local ET en remote :
--   npx wrangler d1 migrations apply voltquiz --local puis --remote
-- Décisions client : duels entre amis HORS ELO (victoires/défaites + historique),
-- ELO réservé aux duels classés contre des inconnus (matchmaking).

-- ELO du compte (duels classés uniquement ; 1000 au départ, K = 32 — voir api/elo.ts).
ALTER TABLE comptes ADD COLUMN elo INTEGER NOT NULL DEFAULT 1000;

-- Code ami unique (ex. VQ-9F3A2C) : ajout d'un ami par code EN PLUS de la recherche
-- par pseudo. Backfill aléatoire pour les comptes existants ; les nouvelles
-- inscriptions reçoivent leur code dans api/auth.ts.
ALTER TABLE comptes ADD COLUMN code_ami TEXT;
UPDATE comptes SET code_ami = 'VQ-' || upper(substr(hex(randomblob(4)), 1, 6)) WHERE code_ami IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_comptes_code_ami ON comptes(code_ami);

-- Historique des duels en ligne (une ligne par duel commencé, détail JSON question
-- par question pour l'historique entre amis et les stats). La ligne est insérée par
-- le Durable Object au démarrage du duel puis mise à jour à la fin.
CREATE TABLE IF NOT EXISTS duels (
  id TEXT PRIMARY KEY,               -- id de room (code 8 caractères)
  type TEXT NOT NULL,                -- 'amical' (hors ELO) | 'classe' (ELO)
  format TEXT NOT NULL DEFAULT 'simultane', -- 'simultane' | 'tour_par_tour' | 'asynchrone' (futurs)
  theme_id TEXT,                     -- NULL = tirage aléatoire tous thèmes
  niveau TEXT,                       -- NULL = tous niveaux
  seed TEXT,                         -- graine serveur du tirage des questions
  statut TEXT NOT NULL,              -- 'en_cours' | 'termine' | 'abandonne'
  joueur_a TEXT NOT NULL,            -- pseudos NORMALISÉS (filtres indexés)
  joueur_b TEXT NOT NULL,
  score_a INTEGER NOT NULL DEFAULT 0,
  score_b INTEGER NOT NULL DEFAULT 0,
  vainqueur TEXT,                    -- pseudo normalisé, 'egalite' ou NULL (double abandon)
  detail TEXT,                       -- JSON : questions + réponses des 2 joueurs (points par question)
  elo_delta_a INTEGER,               -- variation ELO (duels 'classe' uniquement)
  elo_delta_b INTEGER,
  cree_le TEXT NOT NULL,
  termine_le TEXT
);
CREATE INDEX IF NOT EXISTS idx_duels_joueur_a ON duels(joueur_a);
CREATE INDEX IF NOT EXISTS idx_duels_joueur_b ON duels(joueur_b);
CREATE INDEX IF NOT EXISTS idx_duels_statut ON duels(statut);

-- Système d'amis : une ligne par demande (A -> B). L'amitié acceptée se lit dans
-- les DEUX sens (A->B ou B->A avec statut 'accepte'). Routes : api/amis.ts (phase 3).
CREATE TABLE IF NOT EXISTS amis (
  id TEXT PRIMARY KEY,
  demandeur TEXT NOT NULL,           -- pseudo normalisé
  destinataire TEXT NOT NULL,        -- pseudo normalisé
  statut TEXT NOT NULL DEFAULT 'attente', -- 'attente' | 'accepte' | 'refuse'
  cree_le TEXT NOT NULL,
  repondu_le TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_amis_paire ON amis(demandeur, destinataire);
CREATE INDEX IF NOT EXISTS idx_amis_destinataire ON amis(destinataire, statut);

-- Défis entre amis (invitation à un duel avec notification dans l'app).
-- La room est créée à l'envoi du défi ; l'ami accepte puis la rejoint par son id.
-- Routes : api/defis.ts (phase 3).
CREATE TABLE IF NOT EXISTS defis (
  id TEXT PRIMARY KEY,
  de TEXT NOT NULL,                  -- pseudo normalisé du créateur
  vers TEXT NOT NULL,                -- pseudo normalisé du destinataire
  room_id TEXT,                      -- room KV/DO associée
  theme_id TEXT,                     -- NULL = aléatoire tous thèmes
  niveau TEXT,
  mode_questions TEXT NOT NULL DEFAULT 'theme', -- 'theme' | 'aleatoire'
  statut TEXT NOT NULL DEFAULT 'en_attente',    -- 'en_attente' | 'accepte' | 'refuse' | 'expire' | 'annule'
  cree_le TEXT NOT NULL,
  expire_le TEXT
);
CREATE INDEX IF NOT EXISTS idx_defis_vers ON defis(vers, statut);
