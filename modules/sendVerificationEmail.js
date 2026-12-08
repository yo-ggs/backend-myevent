const { Resend } = require("resend");

async function sendVerificationEmail(email, token) {
  // Client créé à l'envoi et non au chargement : new Resend() plante si RESEND_API_KEY est absente
  // (cas des tests), ce qui casserait tout app.js
  const resend = new Resend(process.env.RESEND_API_KEY);
  const link = `${process.env.BACKEND_URL}/users/verify/${token}`;
  return resend.emails.send({
    from: "MyEvent <onboarding@resend.dev>",
    to: email,
    subject: "Confirme ton adresse e-mail",
    html: `<p>Clique ici pour valider ton compte : <a href="${link}">${link}</a></p>`,
  });
}
module.exports = sendVerificationEmail;
