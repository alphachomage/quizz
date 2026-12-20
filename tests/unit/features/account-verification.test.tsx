import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Account from '@/features/account/Account.js';

const mocks = vi.hoisted(() => ({
  createAccount: vi.fn(),
  connect: vi.fn(),
  verifyAccount: vi.fn(),
  resendVerification: vi.fn(),
  listPseudos: vi.fn(),
  startGuest: vi.fn(),
}));

vi.mock('@lib/accounts.js', () => ({
  createAccount: mocks.createAccount,
  connect: mocks.connect,
  verifyAccount: mocks.verifyAccount,
  resendVerification: mocks.resendVerification,
  listPseudos: mocks.listPseudos,
  startGuest: mocks.startGuest,
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listPseudos.mockReturnValue([]);
  mocks.startGuest.mockReturnValue('user-test');
});

describe('écran de vérification e-mail', () => {
  it("affiche le code sans connexion prématurée puis connecte après validation", async () => {
    mocks.createAccount.mockResolvedValue({
      ok: true,
      pseudo: 'Alice',
      email: 'alice@example.com',
      verificationRequired: true,
    });
    mocks.verifyAccount.mockResolvedValue({ ok: true, pseudo: 'Alice' });
    const onConnexion = vi.fn();
    render(<Account onConnexion={onConnexion} />);

    fireEvent.click(screen.getByRole('button', { name: 'Créer un compte' }));
    fireEvent.change(screen.getByPlaceholderText('Ex : Joris42'), { target: { value: 'Alice' } });
    fireEvent.change(screen.getByPlaceholderText('toi@exemple.fr'), {
      target: { value: 'alice@example.com' },
    });
    const passwords = screen.getAllByPlaceholderText('••••••••');
    fireEvent.change(passwords[0], { target: { value: 'secret123' } });
    fireEvent.change(passwords[1], { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Créer mon compte' }));

    expect(await screen.findByRole('heading', { name: 'Vérifie ton e-mail' })).toBeTruthy();
    expect(onConnexion).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Code à 6 chiffres'), {
      target: { value: '123456' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Valider mon e-mail' }));

    await waitFor(() => expect(onConnexion).toHaveBeenCalledWith('Alice'));
    expect(mocks.verifyAccount).toHaveBeenCalledWith('Alice', '123456');
  });
});
