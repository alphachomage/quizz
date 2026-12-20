-- migrations/0006_email_verification.sql — vérification obligatoire de l'e-mail et
-- marqueur de remise à zéro globale. Le marqueur est volontairement absent au départ :
-- le script de reset l'écrit seulement après la sauvegarde et la suppression des données.

ALTER TABLE comptes ADD COLUMN email_verifie INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS verifications_email (
  pseudo_normalise TEXT PRIMARY KEY,
  pseudo TEXT NOT NULL,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  sel TEXT NOT NULL,
  tentatives INTEGER NOT NULL DEFAULT 0,
  cree_le TEXT NOT NULL,
  expire_le TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_verifications_email_expiration
  ON verifications_email(expire_le);

-- État global de l'application. La clé reset_generation est lue par /api/health ;
-- les clients purgent leurs caches locaux lorsqu'elle change.
CREATE TABLE IF NOT EXISTS app_state (
  cle TEXT PRIMARY KEY,
  valeur TEXT NOT NULL
);
