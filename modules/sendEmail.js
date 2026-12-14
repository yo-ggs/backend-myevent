// Envoie un e-mail avec l'API de Brevo (validation du compte, changement d'adresse…).
// Pas de SMTP : l'offre gratuite de Render bloque les ports SMTP (voir docs/decisions.md).
async function sendEmail(to, subject, html) {
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': process.env.BREVO_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: { name: 'MyEvent', email: process.env.GMAIL_USER }, // expéditeur vérifié sur Brevo
        to: [{ email: to }],
        subject,
        htmlContent: html,
      }),
    });
    const data = await response.json();

    if (!response.ok) {
      return { data: null, error: new Error(data.message ?? 'Envoi impossible.') };
    }
    return { data, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

module.exports = sendEmail;
