const getUserFromHeaders = require('../modules/auth');
const requireAuth = require('../middlewares/requireAuth');

jest.mock('../modules/auth');

test('un token invalide arrête la requête avec le message de la route', async () => {
  getUserFromHeaders.mockResolvedValueOnce(null);
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await requireAuth('Connexion requise.')({ headers: {} }, res, next);
  expect(res.status).toHaveBeenCalledWith(401);
  expect(res.json).toHaveBeenCalledWith({ result: false, error: 'Connexion requise.' });
  expect(next).not.toHaveBeenCalled();
});

test('un compte reconnu est transmis à la route une seule fois', async () => {
  const user = { _id: 'utilisateur', isVerified: true };
  const req = { headers: { authorization: 'Bearer token-test' } };
  const next = jest.fn();
  getUserFromHeaders.mockResolvedValueOnce(user);
  await requireAuth()(req, {}, next);
  expect(getUserFromHeaders).toHaveBeenCalledWith(req.headers);
  expect(req.user).toBe(user);
  expect(next).toHaveBeenCalledTimes(1);
});

test('un compte dont l’e-mail n’est pas validé est arrêté (403)', async () => {
  getUserFromHeaders.mockResolvedValueOnce({ _id: 'utilisateur', isVerified: false });
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  await requireAuth()({ headers: {} }, res, next);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(res.json).toHaveBeenCalledWith({
    result: false,
    error: 'Valide ton adresse e-mail pour continuer.',
  });
  expect(next).not.toHaveBeenCalled();
});

test('allowUnverified laisse passer un compte pas encore validé', async () => {
  const user = { _id: 'utilisateur', isVerified: false };
  const req = { headers: {} };
  const next = jest.fn();
  getUserFromHeaders.mockResolvedValueOnce(user);
  await requireAuth('Non connecté.', { allowUnverified: true })(req, {}, next);
  expect(req.user).toBe(user);
  expect(next).toHaveBeenCalledTimes(1);
});
