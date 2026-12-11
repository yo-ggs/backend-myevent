const nodemailer = require('nodemailer');

// Envoie un e-mail depuis l'adresse Gmail de MyEvent (validation du compte, changement d'adresse…)
async function sendEmail(to, subject, html) {
  // « transporteur » : la connexion au serveur SMTP de Gmail
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
  });

  try {
    const info = await transporter.sendMail({
      from: `MyEvent <${process.env.GMAIL_USER}>`,
      to,
      subject,
      html,
    });
    return { data: info, error: null };
  } catch (error) {
    return { data: null, error };
  }
}

module.exports = sendEmail;
