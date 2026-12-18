// Crée le token de connexion (JWT) d'un utilisateur, renvoyé au front par signup et signin.
const jwt = require('jsonwebtoken');

// Après 30 jours, le token ne marche plus : il faut se reconnecter.
const TOKEN_DURATION = '30d';

function createToken(user) {
  // Le token contient l'id de l'utilisateur et sa version de token.
  // La version augmente à chaque déconnexion : modules/auth.js refuse alors les anciens tokens.
  // jwt.sign signe le tout avec la clé secrète du serveur : impossible de le modifier sans elle.
  return jwt.sign({ userId: user.id, tokenVersion: user.tokenVersion }, process.env.JWT_SECRET, {
    expiresIn: TOKEN_DURATION,
  });
}

module.exports = createToken;
