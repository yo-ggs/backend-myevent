// jsonwebtoken vérifie les tokens de connexion (JWT) créés par modules/token.js.
const jwt = require('jsonwebtoken');
// Importe le modèle Mongoose qui permet de chercher les utilisateurs en base.
const User = require('../models/users');

async function getUserFromHeaders(headers) {
  // Lit le header Authorization. Le ?. renvoie undefined si headers est absent.
  const authorization = headers?.authorization;

  // Sans header sous forme de texte, on arrête la recherche.
  if (typeof authorization !== 'string') {
    return null;
  }

  // Vérifie le format « Bearer <token> » et capture le token.
  // trim() enlève les espaces au début et à la fin.
  const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());

  if (!match) {
    return null;
  }

  // match[1] contient uniquement le token, par exemple « eyJhbGci… ».
  const token = match[1];

  // Vérifie la signature et la date d'expiration du token.
  // jwt.verify lance une erreur si le token est faux, modifié ou expiré : on renvoie alors null.
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return null;
  }

  // Cherche l'utilisateur du token : il a pu supprimer son compte depuis.
  // select('-password') exclut le champ password du résultat.
  // exec() lance la requête.
  const user = await User.findById(payload.userId).select('-password').exec();

  // Version différente : l'utilisateur s'est déconnecté depuis, ce token ne marche plus.
  if (!user || user.tokenVersion !== payload.tokenVersion) {
    return null;
  }

  return user;
}

// Permet d'importer cette fonction dans tes futures routes.
module.exports = getUserFromHeaders;
