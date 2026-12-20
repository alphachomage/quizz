/* global Env */
// api/resend.ts — envoi transactionnel via l'API HTTPS de Resend, sans SDK ajouté.

export function emailConfigure(env: Env): boolean {
  return Boolean(env.RESEND_API_KEY?.trim() && env.RESEND_FROM_EMAIL?.trim());
}

// Le code est envoyé en texte brut : pas de HTML à échapper et aucune donnée de
// compte autre que le pseudo dans le message.
export async function envoyerCodeVerification(
  env: Env,
  destinataire: string,
  pseudo: string,
  code: string
): Promise<void> {
  if (!emailConfigure(env)) throw new Error('EMAIL_NOT_CONFIGURED');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL,
      to: [destinataire],
      subject: 'Ton code de vérification VQuizz',
      text: `Bonjour ${pseudo},\n\nTon code de vérification VQuizz est : ${code}\n\nIl expire dans 15 minutes. Si tu n'es pas à l'origine de cette demande, ignore ce message.`,
    }),
  });
  if (!response.ok) throw new Error('EMAIL_SEND_FAILED');
}
