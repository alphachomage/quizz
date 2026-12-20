import { useState } from 'react';
import Icon from '@shared/ui/Icon.jsx';
import { resendVerification, verifyAccount } from '@lib/accounts.js';

interface EmailVerificationProps {
  pseudo: string;
  email?: string;
  onConnexion: (pseudo: string) => void;
  onRetour: () => void;
}

// Saisie du code reçu par e-mail. Aucun état de session n'est modifié ici avant
// la réponse positive de verifyAccount.
export default function EmailVerification({
  pseudo,
  email,
  onConnexion,
  onRetour,
}: EmailVerificationProps) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [enCours, setEnCours] = useState(false);

  async function soumettre(): Promise<void> {
    setError('');
    setMessage('');
    setEnCours(true);
    const res = await verifyAccount(pseudo, code);
    setEnCours(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    onConnexion(res.pseudo);
  }

  async function renvoyer(): Promise<void> {
    setError('');
    setMessage('');
    setEnCours(true);
    const res = await resendVerification(pseudo);
    setEnCours(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setCode('');
    setMessage('Un nouveau code vient de t’être envoyé. Il remplace le précédent.');
  }

  return (
    <div className="ecran-centre">
      <div className="carte-compte">
        <div className="hero">
          <h2>Vérifie ton e-mail</h2>
          <p className="tagline">
            {email
              ? `Saisis le code envoyé à ${email}.`
              : 'Saisis le code envoyé à l’adresse e-mail de ce compte.'}
          </p>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void soumettre();
          }}
        >
          <div className="champ">
            <label htmlFor="code-verification">Code à 6 chiffres</label>
            <input
              id="code-verification"
              className="code-verification"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              autoComplete="one-time-code"
              autoFocus
              placeholder="000000"
              aria-describedby="code-verification-aide"
            />
          </div>
          <p id="code-verification-aide" className="note-local">
            Le code expire après 15 minutes. Tu as 5 tentatives avant de devoir en demander un
            nouveau.
          </p>

          {error && (
            <p className="erreur" role="alert">
              <Icon nom="alert" taille={15} /> {error}
            </p>
          )}
          {message && (
            <p className="note-local" role="status">
              {message}
            </p>
          )}

          <button className="btn-principal" type="submit" disabled={enCours || code.length !== 6}>
            {enCours ? 'Un instant…' : 'Valider mon e-mail'}
          </button>
        </form>

        <button className="btn-secondaire" type="button" disabled={enCours} onClick={renvoyer}>
          <Icon nom="refresh" taille={16} /> Renvoyer un code
        </button>
        <button className="btn-secondaire" type="button" disabled={enCours} onClick={onRetour}>
          Retour
        </button>
      </div>
    </div>
  );
}
