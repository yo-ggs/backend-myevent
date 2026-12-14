var express = require('express');
var router = express.Router();

/* GET home page. */
router.get('/', function (req, res, next) {
  res.render('index', { title: 'Express' });
});

const htmlPage = require('../modules/htmlPage');

/* Lien d'invitation partagé depuis l'app : GET /join/:token?app=<lien vers l'app>
   Les messageries (WhatsApp, SMS…) ne rendent cliquables que les liens https : le lien arrive ici,
   et le bouton de la page ouvre l'app (exp://… dans Expo Go, myevent://… dans une app installée). */
router.get('/join/:token', (req, res) => {
  const { token } = req.params;
  // Le token est écrit dans la page : seulement des lettres, des chiffres, - et _
  if (!/^[\w-]+$/.test(token)) {
    return res.status(400).send(htmlPage('Lien invalide', "Ce lien d'invitation est invalide."));
  }

  // Seulement un lien vers l'app (pas vers un autre site), sans guillemet ni espace
  const appLink = /^(exp|myevent):\/\/[^"<>\s]+$/.test(req.query.app)
    ? req.query.app
    : `myevent://event/${token}`;

  res.send(
    htmlPage(
      'Invitation',
      `Tu es invité·e à un événement sur myEvent.<br /><br />
      <a href="${appLink}" style="display: inline-block; padding: 14px 24px; border-radius: 999px; background: #ff3d8b; color: #fff; font-weight: 600; text-decoration: none;">Ouvrir dans myEvent</a>`,
    ),
  );
});

module.exports = router;
