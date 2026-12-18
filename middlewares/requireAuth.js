const getUserFromHeaders = require('../modules/auth');

// Réservé aux routes qui exigent un compte connecté, dont l'adresse e-mail est validée.
// L'inscription renvoie déjà un token : sans ce contrôle, un compte non validé pourrait utiliser l'API.
// options.allowUnverified : laisse passer un compte pas encore validé (routes de l'écran de validation).
function requireAuth(message = 'Non connecté.', options = {}) {
  return async (req, res, next) => {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: message });
    }
    if (!user.isVerified && !options.allowUnverified) {
      return res
        .status(403)
        .json({ result: false, error: 'Valide ton adresse e-mail pour continuer.' });
    }
    req.user = user;
    next();
  };
}

module.exports = requireAuth;
