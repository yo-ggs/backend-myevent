const getUserFromHeaders = require('../modules/auth');

// Réservé aux routes qui exigent un compte connecté.
function requireAuth(message = 'Non connecté.') {
  return async (req, res, next) => {
    const user = await getUserFromHeaders(req.headers);
    if (!user) {
      return res.status(401).json({ result: false, error: message });
    }
    req.user = user;
    next();
  };
}

module.exports = requireAuth;
