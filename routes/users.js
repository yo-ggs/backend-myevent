const express = require('express');
const bcrypt = require('bcrypt');
const uid2 = require('uid2');
const uniqid = require('uniqid');
const fs = require('fs');
const Participant = require('../models/participants');
const Event = require('../models/events');
const Publication = require('../models/publications');
const Message = require('../models/messages');
const Notification = require('../models/notifications');
const htmlPage = require('../modules/htmlPage');
const User = require('../models/users');
const cloudinary = require('../config/cloudinary');
const deleteCloudinaryMedia = require('../modules/deleteCloudinaryMedia');
const sendEmail = require('../modules/sendEmail');
const emailLayout = require('../modules/emailLayout');
const requireAuth = require('../middlewares/requireAuth');
const createToken = require('../modules/token');

const router = express.Router();

// Un compte non validé est supprimé au bout de 24 h (champ expiresAt du modèle)
const UNVERIFIED_LIFETIME = 24 * 60 * 60 * 1000;
const unverifiedExpiry = () => new Date(Date.now() + UNVERIFIED_LIFETIME);

// requireAuth exclut le hash du compte transmis à la route.
async function verifyPassword(userId, password) {
  const account = await User.findById(userId).select('password');
  if (!account?.password) return false;
  return bcrypt.compare(password, account.password);
}

/* Créer son compte */
router.post('/signup', async (req, res) => {
  //recup et verif des champsenvoyés
  const { firstname, lastname, email, password } = req.body ?? {};
  const photo = req.files?.photo;
  if (!firstname || !lastname || !email || !password) {
    return res.status(400).json({
      result: false,
      error: 'Tous les champs sont obligatoires.',
    });
  }
  //verif si email deja utilisé
  const existingEmail = await User.findOne({ email });
  if (existingEmail?.isVerified) {
    //409 permet d'informer que le compte entre en conflit car email existe déjà
    return res.status(409).json({
      result: false,
      error: 'Cet email est déjà utilisé.',
    });
  }
  // Adresse prise par un compte jamais validé (ex. quelqu'un s'est trompé d'adresse) :
  // personne ne peut s'y connecter, on le supprime pour laisser l'adresse à ce nouveau compte
  if (existingEmail) {
    await User.deleteOne({ _id: existingEmail._id });
    await deleteCloudinaryMedia(existingEmail.avatar?.publicId ? [existingEmail.avatar] : []);
  }
  //hasher le mdp + token de validation de l'e-mail
  const hash = bcrypt.hashSync(password, 10);
  const verificationToken = uid2(32);

  //si une photo est envoyée : l'enregistrer en temporaire, l'envoyer puis suppr la copie locale
  let avatar;
  if (photo) {
    const photoPath = `./tmp/${uniqid()}.jpg`;
    await photo.mv(photoPath);

    const image = await cloudinary.uploader.upload(photoPath);
    //supprime la copie locale
    fs.unlinkSync(photoPath);
    avatar = {
      url: image.secure_url,
      publicId: image.public_id,
    };
  }
  //enr compte dans mongodb
  const newUser = new User({
    firstname,
    lastname,
    email,
    password: hash,
    verificationToken,
    avatar,
    expiresAt: unverifiedExpiry(), // supprimé dans 24 h s'il n'est pas validé
  });
  await newUser.save();
  //envoie l'e-mail avec le lien de validation
  const link = `${process.env.BACKEND_URL}/users/verify/${verificationToken}`;
  const { error: emailError } = await sendEmail(
    email,
    'Confirme ton adresse e-mail',
    emailLayout(
      'Confirme ton adresse e-mail',
      'Bienvenue sur MyEvent ! Valide ton adresse dans les 24 h pour activer ton compte.',
      'Valider mon adresse e-mail',
      link,
    ),
  );
  if (emailError) {
    console.error('Erreur envoi e-mail de vérification :', emailError);
  }
  //retourne champs utiles au frontet au token
  return res.status(201).json({
    result: true,
    user: {
      id: newUser.id,
      firstname: newUser.firstname,
      lastname: newUser.lastname,
      email: newUser.email,
      avatar: newUser.avatar,
    },
    token: createToken(newUser), // token de connexion (JWT)
  });
});

/* Valider son adresse e-mail (lien reçu par e-mail) */
router.get('/verify/:token', async (req, res) => {
  //cherche le user qui possède ce token de vérification
  const user = await User.findOne({ verificationToken: req.params.token });
  if (!user) {
    //token inconnu, ou déjà utilisé
    return res
      .status(400)
      .send(htmlPage('Lien invalide', 'Ce lien de validation est invalide ou a déjà été utilisé.'));
  }
  //valide le compte et supprime le token pour qu'il ne serve qu'une fois
  user.isVerified = true;
  user.verificationToken = undefined;
  user.expiresAt = undefined; // compte validé : il n'est plus supprimé automatiquement
  await user.save();

  return res.send(
    htmlPage(
      'Adresse validée ✅',
      'Ton compte est activé. Tu peux retourner dans l’application MyEvent.',
    ),
  );
});

/* Renvoyer l'e-mail de validation (nouveau token).
   Body facultatif { email } : l'adresse corrigée sur l'écran « Vérifiez vos e-mails ».
   Le compte n'est pas encore validé : on peut remplacer l'adresse directement. */
router.post('/resend-email', requireAuth(), async (req, res) => {
  const user = req.user;
  if (user.isVerified) {
    return res.status(400).json({ result: false, error: 'Adresse e-mail déjà validée.' });
  }

  // même format que le champ email du modèle : minuscules, sans espaces
  const newEmail = req.body?.email?.trim().toLowerCase();
  if (newEmail && newEmail !== user.email) {
    if (!/^\S+@\S+\.\S+$/.test(newEmail)) {
      return res.status(400).json({ result: false, error: 'Adresse e-mail invalide.' });
    }
    if (await User.findOne({ email: newEmail })) {
      return res.status(409).json({ result: false, error: 'Cet email est déjà utilisé.' });
    }
    user.email = newEmail;
  }

  //nouveau token : l'ancien lien ne fonctionne plus, et encore 24 h pour valider
  user.verificationToken = uid2(32);
  user.expiresAt = unverifiedExpiry();
  await user.save();
  const link = `${process.env.BACKEND_URL}/users/verify/${user.verificationToken}`;
  const { error: emailError } = await sendEmail(
    user.email,
    'Confirme ton adresse e-mail',
    emailLayout(
      'Confirme ton adresse e-mail',
      'Bienvenue sur MyEvent ! Valide ton adresse dans les 24 h pour activer ton compte.',
      'Valider mon adresse e-mail',
      link,
    ),
  );
  if (emailError) {
    console.error('Erreur renvoi e-mail de vérification :', emailError);
    return res.status(500).json({ result: false, error: "L'e-mail n'a pas pu être envoyé." });
  }
  return res.json({ result: true, email: user.email });
});

/* Se connecter */
router.post('/signin', async (req, res) => {
  // 1. Champs obligatoires (req.body peut être undefined avec Express 5 si aucun corps n'est envoyé)
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    return res.status(400).json({
      result: false,
      error: 'Email et mot de passe requis.',
    });
  }

  try {
    // 2. Chercher l'utilisateur par son email
    const user = await User.findOne({ email: email.trim().toLowerCase() });

    // 3. Email inconnu OU mauvais mot de passe : même réponse,
    //    pour ne pas révéler si un email est inscrit
    if (!user || !user.password || !bcrypt.compareSync(password, user.password)) {
      return res.status(401).json({
        result: false,
        error: 'Email ou mot de passe incorrect',
      });
    }

    // 4. Email non validé : bloqué (vérifié seulement après le mot de passe)
    if (!user.isVerified) {
      return res.status(403).json({
        result: false,
        error: 'Veuillez valider votre adresse e-mail avant de vous connecter.',
      });
    }

    // 5. Succès : même format que signup, sans le mot de passe
    return res.json({
      result: true,
      user: {
        id: user.id,
        firstname: user.firstname,
        lastname: user.lastname,
        email: user.email,
        avatar: user.avatar,
        onboardingDone: user.onboardingDone, // le front décide : onboarding ou accueil
      },
      token: createToken(user), // nouveau token de connexion (JWT)
    });
  } catch (error) {
    return res.status(500).json({ result: false, error: 'Erreur serveur.' });
  }
});

/* Se déconnecter : les tokens déjà donnés à ce compte ne marchent plus */
router.post('/signout', requireAuth(), async (req, res) => {
  const user = req.user;
  // $inc ajoute 1 à la version : modules/auth.js refuse les tokens qui ont l'ancienne
  await User.updateOne({ _id: user._id }, { $inc: { tokenVersion: 1 } });
  return res.json({ result: true });
});

/* Infos du user connecté (utilisée par l'écran de validation pour savoir si isVerified est passé à true) */
router.get('/me', requireAuth(), async (req, res) => {
  const user = req.user;
  // Compteurs de l'écran Profil
  const created = await Participant.countDocuments({ user: user._id, role: 'organiser' });
  // Events acceptés, sans ceux qu'on a créés (sinon ils seraient comptés deux fois)
  const participations = await Participant.countDocuments({
    user: user._id,
    status: 'accepted',
    role: { $ne: 'organiser' },
  });
  return res.json({
    result: true,
    user: {
      id: user.id,
      firstname: user.firstname,
      lastname: user.lastname,
      email: user.email,
      avatar: user.avatar,
      isVerified: user.isVerified,
      onboardingDone: user.onboardingDone,
      isVerified: user.isVerified,
      onboardingDone: user.onboardingDone,
      // seulement si la demande n'a pas expiré
      pendingEmail: user.emailChangeExpires > new Date() ? user.pendingEmail : undefined,
    },
    stats: {
      created,
      participations,
    },
  });
});

/* Modifier son prénom et son nom (modale « Modifier » du Profil) */
router.put('/me', requireAuth(), async (req, res) => {
  const user = req.user;

  // ?. : si le champ est absent, on obtient undefined au lieu d'une erreur
  const firstname = req.body?.firstname?.trim();
  const lastname = req.body?.lastname?.trim();
  if (!firstname || !lastname) {
    return res.status(400).json({ result: false, error: 'Prénom et nom obligatoires.' });
  }

  // on ne met à jour QUE ces deux champs (email, token… sont ignorés)
  await User.updateOne({ _id: user._id }, { firstname, lastname });

  return res.json({
    result: true,
    user: {
      id: user.id,
      firstname,
      lastname,
      email: user.email,
      avatar: user.avatar,
    },
  });
});

/* Changer sa photo de profil (modale « Modifier » du Profil) */
router.put('/me/avatar', requireAuth(), async (req, res) => {
  const user = req.user;

  // même nom de champ qu'à l'inscription : « photo »
  const photo = req.files?.photo;
  if (!photo || !photo.mimetype.startsWith('image/')) {
    return res.status(400).json({ result: false, error: 'Une image est obligatoire.' });
  }

  // envoie la nouvelle photo (même principe qu'à l'inscription)
  const photoPath = `./tmp/${uniqid()}.jpg`;
  await photo.mv(photoPath);
  const image = await cloudinary.uploader.upload(photoPath);
  fs.unlinkSync(photoPath);

  const avatar = { url: image.secure_url, publicId: image.public_id };
  await User.updateOne({ _id: user._id }, { avatar });

  // l'ancienne photo n'est supprimée qu'une fois la nouvelle enregistrée
  if (user.avatar?.publicId) {
    await cloudinary.uploader.destroy(user.avatar.publicId);
  }

  return res.json({
    result: true,
    user: {
      id: user.id,
      firstname: user.firstname,
      lastname: user.lastname,
      email: user.email,
      avatar,
    },
  });
});

/* Changer son mot de passe (modale « Modifier mon mot de passe » du Profil) */
router.put('/me/password', requireAuth(), async (req, res) => {
  const user = req.user;

  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({
      result: false,
      error: 'Mot de passe actuel et nouveau mot de passe obligatoires.',
    });
  }

  if (!(await verifyPassword(user._id, currentPassword))) {
    return res.status(403).json({ result: false, error: 'Mot de passe actuel incorrect.' });
  }

  // même hash qu'à l'inscription
  const hash = bcrypt.hashSync(newPassword, 10);
  await User.updateOne({ _id: user._id }, { password: hash });

  return res.json({ result: true });
});

/* Demander à changer son adresse email : l'adresse ne change qu'au clic sur le lien */
router.put('/me/email', requireAuth(), async (req, res) => {
  const user = req.user;

  // même format que le champ email du modèle : minuscules, sans espaces
  const newEmail = req.body?.newEmail?.trim().toLowerCase();
  const password = req.body?.password;
  if (!newEmail || !password) {
    return res.status(400).json({
      result: false,
      error: 'Nouvelle adresse et mot de passe obligatoires.',
    });
  }

  if (!(await verifyPassword(user._id, password))) {
    return res.status(403).json({ result: false, error: 'Mot de passe incorrect.' });
  }

  // adresse déjà utilisée (par un autre compte, ou par soi-même)
  const existingEmail = await User.findOne({ email: newEmail });
  if (existingEmail) {
    return res.status(409).json({ result: false, error: 'Cet email est déjà utilisé.' });
  }

  // une nouvelle demande écrase la précédente : seul le dernier lien marche
  const emailChangeToken = uid2(32);
  await User.updateOne(
    { _id: user._id },
    {
      pendingEmail: newEmail,
      emailChangeToken,
      emailChangeExpires: new Date(Date.now() + 24 * 60 * 60 * 1000), // dans 24 h
    },
  );

  // le lien part à la NOUVELLE adresse
  const link = `${process.env.BACKEND_URL}/users/confirm-email/${emailChangeToken}`;
  const { error: emailError } = await sendEmail(
    newEmail,
    'Confirme ta nouvelle adresse e-mail',
    emailLayout(
      'Confirme ta nouvelle adresse e-mail',
      "Clique sur le bouton pour utiliser cette adresse sur MyEvent. Ce lien est valable 24 h. Si tu n'as rien demandé, ignore cet e-mail.",
      'Confirmer cette adresse',
      link,
    ),
  );
  if (emailError) {
    console.error('Erreur envoi e-mail de changement d’adresse :', emailError);
    return res.status(500).json({ result: false, error: "L'e-mail n'a pas pu être envoyé." });
  }

  return res.json({ result: true, pendingEmail: newEmail });
});

/* Valider la nouvelle adresse email (lien reçu à la nouvelle adresse) */
router.get('/confirm-email/:token', async (req, res) => {
  const user = await User.findOne({ emailChangeToken: req.params.token });
  // token inconnu, déjà utilisé, remplacé par une demande plus récente, ou expiré
  if (!user || user.emailChangeExpires < new Date()) {
    return res
      .status(400)
      .send(
        htmlPage(
          'Lien invalide ou expiré',
          'Ce lien ne fonctionne plus. Refais une demande depuis ton profil dans MyEvent.',
        ),
      );
  }

  // l'adresse a pu être prise par un autre compte depuis la demande
  const existingEmail = await User.findOne({ email: user.pendingEmail });
  if (existingEmail) {
    return res
      .status(409)
      .send(
        htmlPage(
          'Adresse déjà utilisée',
          'Un autre compte utilise déjà cette adresse. Ton adresse actuelle reste active.',
        ),
      );
  }

  // remplace l'adresse et vide les 3 champs pour que le lien ne serve qu'une fois
  user.email = user.pendingEmail;
  user.pendingEmail = undefined;
  user.emailChangeToken = undefined;
  user.emailChangeExpires = undefined;
  await user.save();

  return res.send(
    htmlPage(
      'Adresse modifiée ✅',
      'Ton adresse e-mail a été mise à jour. Tu peux retourner dans l’application MyEvent.',
    ),
  );
});

/* Mot de passe oublié (écran « Se connecter ») : envoie un lien valable 1 h */
router.post('/forgot-password', async (req, res) => {
  const email = req.body?.email?.trim().toLowerCase();
  if (!email) {
    return res.status(400).json({ result: false, error: 'Email obligatoire.' });
  }

  // email inconnu : même réponse, sans e-mail, pour ne pas révéler qui a un compte
  const user = await User.findOne({ email });
  if (!user) {
    return res.json({ result: true });
  }

  // une nouvelle demande écrase la précédente : seul le dernier lien marche
  user.resetPasswordToken = uid2(32);
  user.resetPasswordExpires = new Date(Date.now() + 60 * 60 * 1000); // dans 1 h
  await user.save();

  const link = `${process.env.BACKEND_URL}/users/reset-password/${user.resetPasswordToken}`;
  const { error: emailError } = await sendEmail(
    email,
    'Réinitialise ton mot de passe',
    emailLayout(
      'Réinitialise ton mot de passe',
      "Clique sur le bouton pour choisir un nouveau mot de passe. Ce lien est valable 1 h. Si tu n'as rien demandé, ignore cet e-mail.",
      'Choisir un nouveau mot de passe',
      link,
    ),
  );
  if (emailError) {
    console.error('Erreur envoi e-mail de mot de passe oublié :', emailError);
    return res.status(500).json({ result: false, error: "L'e-mail n'a pas pu être envoyé." });
  }

  return res.json({ result: true });
});

// Page « lien invalide », commune au GET et au POST
const invalidResetLink = htmlPage(
  'Lien invalide ou expiré',
  'Ce lien ne fonctionne plus. Refais une demande depuis l’écran « Se connecter » de MyEvent.',
);

// Formulaire affiché dans le navigateur. Sans action, il est envoyé à la même adresse.
function resetPasswordForm(error = '') {
  return htmlPage(
    'Nouveau mot de passe',
    `${error ? `${error}<br /><br />` : ''}
    <form method="POST">
      <input type="password" name="password" placeholder="Nouveau mot de passe" required
        style="width: 100%; box-sizing: border-box; padding: 12px; border: none; border-radius: 12px; font-size: 16px" />
      <button type="submit"
        style="margin-top: 12px; width: 100%; padding: 14px; border: none; border-radius: 999px; background: #FF3D8B; color: #fff; font-weight: bold; font-size: 16px">
        Valider
      </button>
    </form>`,
  );
}

// token inconnu, déjà utilisé, remplacé par une demande plus récente, ou expiré
async function findUserByResetToken(token) {
  const user = await User.findOne({ resetPasswordToken: token });
  if (!user || user.resetPasswordExpires < new Date()) {
    return null;
  }
  return user;
}

/* Ouvrir le lien reçu par e-mail : affiche le formulaire */
router.get('/reset-password/:token', async (req, res) => {
  const user = await findUserByResetToken(req.params.token);
  if (!user) {
    return res.status(400).send(invalidResetLink);
  }
  return res.send(resetPasswordForm());
});

/* Envoi du formulaire : enregistre le nouveau mot de passe */
router.post('/reset-password/:token', async (req, res) => {
  const user = await findUserByResetToken(req.params.token);
  if (!user) {
    return res.status(400).send(invalidResetLink);
  }

  // mot de passe vide : le lien reste valable, on peut réessayer
  const password = req.body?.password;
  if (!password?.trim()) {
    return res.status(400).send(resetPasswordForm('Le mot de passe est obligatoire.'));
  }

  user.password = bcrypt.hashSync(password, 10); // même hash qu'à l'inscription
  user.tokenVersion += 1; // déconnecte les sessions ouvertes
  // vide les 2 champs pour que le lien ne serve qu'une fois
  user.resetPasswordToken = undefined;
  user.resetPasswordExpires = undefined;
  await user.save();

  return res.send(
    htmlPage(
      'Mot de passe modifié ✅',
      'Tu peux retourner dans l’application MyEvent et te connecter avec ton nouveau mot de passe.',
    ),
  );
});

/* Supprimer son compte (écran Profil) : demande le mot de passe.
   Supprime aussi les events qu'il organise, et toutes ses traces dans les autres events. */
router.delete('/me', requireAuth(), async (req, res) => {
  const user = req.user;

  const password = req.body?.password;
  if (!password) {
    return res.status(400).json({ result: false, error: 'Mot de passe obligatoire.' });
  }

  if (!(await verifyPassword(user._id, password))) {
    return res.status(403).json({ result: false, error: 'Mot de passe incorrect.' });
  }

  // 1. Les events qu'il organise : ils sont supprimés avec tout leur contenu (comme DELETE /events/:id)
  const events = await Event.find({ organiser: user._id });
  const eventIds = events.map((event) => event._id);

  // Ce qu'on supprime : tout ce qui est dans ses events, ou ce qu'il a écrit ailleurs
  const inHisEvents = { event: { $in: eventIds } };

  // 2. Images à supprimer sur Cloudinary : sa photo, les couvertures de ses events, les photos des posts supprimés
  const publications = await Publication.find({
    $or: [inHisEvents, { author: user._id }],
  }).select('post.media');
  const images = [
    ...(user.avatar?.publicId ? [user.avatar] : []),
    ...events.filter((event) => event.coverImage?.publicId).map((event) => event.coverImage),
    ...publications.flatMap((publication) => publication.post?.media ?? []),
  ];

  // 3. Suppressions en base
  await Promise.all([
    Participant.deleteMany({ $or: [inHisEvents, { user: user._id }] }),
    Publication.deleteMany({ $or: [inHisEvents, { author: user._id }] }),
    Message.deleteMany({ $or: [inHisEvents, { sender: user._id }] }),
    Notification.deleteMany({
      $or: [inHisEvents, { recipient: user._id }, { sender: user._id }],
    }),
  ]);
  await Event.deleteMany({ _id: { $in: eventIds } });

  // 4. Dans les publications des autres : on retire ses likes, ses commentaires et ses votes
  await Publication.updateMany(
    { kind: 'post' },
    { $pull: { 'post.likes': user._id, 'post.comments': { author: user._id } } },
  );
  await Publication.updateMany(
    { kind: 'poll' },
    { $pull: { 'poll.options.$[].votes': user._id } }, // $[] : dans chaque option du sondage
  );

  // 5. Le compte lui-même
  await User.deleteOne({ _id: user._id });

  // 6. Cloudinary : allSettled, un échec d'image ne bloque pas la suppression du compte
  await deleteCloudinaryMedia(images);

  return res.json({ result: true });
});

// Variantes de chaque lettre : « e » trouve aussi é, è, ê, ë
const VARIANTS = {
  a: 'aàâäáã',
  c: 'cç',
  e: 'eéèêë',
  i: 'iîïíì',
  o: 'oôöóò',
  u: 'uùûüú',
  y: 'yÿý',
  n: 'nñ',
};

// Un mot tapé → une regex qui trouve un prénom ou un nom commençant par ce mot, avec ou sans accents.
// (^|[\s'’-]) : début du champ, ou début d'un mot après un espace, une apostrophe ou un tiret (Jean-Pierre)
function startOfWord(word) {
  const pattern = word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // « Béa » tapé → « Bea »
    .toLowerCase()
    .split('')
    .map(
      (ch) =>
        VARIANTS[ch]
          ? `[${VARIANTS[ch]}${VARIANTS[ch].toUpperCase()}]`
          : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), // « . » ou « ( » ne cassent pas la regex
    )
    .join('');
  return new RegExp(`(^|[\\s'’-])${pattern}`, 'i');
}

/* Chercher des users par prénom ou nom (écran 04c « Inviter ») */
router.get('/search', requireAuth(), async (req, res) => {
  const user = req.user;

  const q = (req.query.q || '').trim();
  if (!q) return res.json({ result: true, users: [] }); // dès la 1re lettre

  // « bob ma » : chaque mot doit être le début du prénom ou du nom
  const words = q.split(/\s+/);
  const users = await User.find({
    _id: { $ne: user._id }, // ne pas se trouver soi-même
    isVerified: true, // un compte non validé n'est pas invitable (mauvaise adresse, supprimé sous 24 h)
    $and: words.map((w) => ({
      $or: [{ firstname: startOfWord(w) }, { lastname: startOfWord(w) }],
    })),
  })
    .select('firstname lastname avatar') // jamais password, token, email
    .collation({ locale: 'fr' }) // tri à la française : « Éloïse » avec les E, pas après « Z »
    .sort({ firstname: 1, lastname: 1 })
    .limit(10);

  return res.json({ result: true, users });
});

module.exports = router;
