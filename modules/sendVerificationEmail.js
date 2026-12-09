const nodemailer = require('nodemailer');

async function sendVerificationEmail(email, token) {
  // « transporteur » : la connexion au serveur SMTP de Gmail
  const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
      user: process.env.GMAIL_USER,
      pass: process.env.GMAIL_APP_PASSWORD,
    },
  });

  const link = `${process.env.BACKEND_URL}/users/verify/${token}`;
  try {
    const info = await transporter.sendMail({
      from: `MyEvent <${process.env.GMAIL_USER}>`,
      to: email,
      subject: 'Confirme ton adresse e-mail',
      html: `<p>Clique ici pour valider ton compte : <a href="${link}">${link}</a></p>`,
    });
    return { data: info, error: null };
  } catch (error) {
    return { data: null, error };
  }
}
module.exports = sendVerificationEmail;
