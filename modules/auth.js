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

  // match[1] contient uniquement le token, par exemple « abc123 ».
  const token = match[1];

  // Cherche l'utilisateur qui possède ce token.
  // select('-password') exclut le champ password du résultat.
  // exec() lance la requête.
  return User.findOne({ token }).select('-password').exec();
}

// Permet d'importer cette fonction dans tes futures routes.
module.exports = getUserFromHeaders;
