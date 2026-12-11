const express = require('express');
const bcrypt = require('bcrypt');
const uid2 = require('uid2');
const uniqid = require('uniqid');
const fs = require('fs');
const Participant = require('../models/participants');

const User = require('../models/users');
const cloudinary = require('../config/cloudinary');
const sendVerificationEmail = require('../modules/sendVerificationEmail');
const getUserFromHeaders = require('../modules/auth');

const router = express.Router();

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
  if (existingEmail) {
    //409 permet d'informer que le compte entre en conflit car email existe déjà
    return res.status(409).json({
      result: false,
      error: 'Cet email est déjà utilisé.',
    });
  }
  //hasher le mdp+genere le token
  const hash = bcrypt.hashSync(password, 10);
  const token = uid2(32);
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
    token,
    verificationToken,
    avatar,
  });
  await newUser.save();
  //envoie l'e-mail avec le lien de validation
  const { error: emailError } = await sendVerificationEmail(email, verificationToken);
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
    token,
  });
});

/* Valider son adresse e-mail (lien reçu par e-mail) */
router.get('/verify/:token', async (req, res) => {
  //cherche le user qui possède ce token de vérification
  const user = await User.findOne({ verificationToken: req.params.token });
  if (!user) {
    //token inconnu, ou déjà utilisé
    return res.status(400).json({
      result: false,
      error: 'Lien de validation invalide ou déjà utilisé.',
    });
  }
  //valide le compte et supprime le token pour qu'il ne serve qu'une fois
  user.isVerified = true;
  user.verificationToken = undefined;
  await user.save();

  return res.json({ result: true, message: 'Adresse e-mail validée.' });
});

/* Renvoyer l'e-mail de validation (nouveau token) */
router.post('/resend-email', async (req, res) => {
  //retrouve le user connecté grâce au header Authorization: Bearer <token>
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }
  if (user.isVerified) {
    return res.status(400).json({ result: false, error: 'Adresse e-mail déjà validée.' });
  }
  //nouveau token : l'ancien lien ne fonctionne plus
  user.verificationToken = uid2(32);
  await user.save();
  const { error: emailError } = await sendVerificationEmail(user.email, user.verificationToken);
  if (emailError) {
    console.error('Erreur renvoi e-mail de vérification :', emailError);
    return res.status(500).json({ result: false, error: "L'e-mail n'a pas pu être envoyé." });
  }
  return res.json({ result: true });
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
      token: user.token,
    });
  } catch (error) {
    return res.status(500).json({ result: false, error: 'Erreur serveur.' });
  }
});

/* Se déconnecter : un nouveau token remplace l'ancien, qui ne marche plus */
router.post('/signout', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }
  // le nouveau token sera renvoyé à la prochaine connexion (signin)
  await User.updateOne({ _id: user._id }, { token: uid2(32) });
  return res.json({ result: true });
});

/* Infos du user connecté (utilisée par l'écran de validation pour savoir si isVerified est passé à true) */
router.get('/me', async (req, res) => {
  //retrouve le user connecté grâce au header Authorization: Bearer <token>
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }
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
    },
    stats: {
      created,
      participations,
    },
  });
});

/* Modifier son prénom et son nom (modale « Modifier » du Profil) */
router.put('/me', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }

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
router.put('/me/avatar', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }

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
router.put('/me/password', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }

  const { currentPassword, newPassword } = req.body ?? {};
  if (!currentPassword || !newPassword) {
    return res.status(400).json({
      result: false,
      error: 'Mot de passe actuel et nouveau mot de passe obligatoires.',
    });
  }

  // getUserFromHeaders ne renvoie pas le mot de passe : on relit le user avec son hash
  const userWithPassword = await User.findById(user._id);
  if (!bcrypt.compareSync(currentPassword, userWithPassword.password)) {
    return res.status(403).json({ result: false, error: 'Mot de passe actuel incorrect.' });
  }

  // même hash qu'à l'inscription
  const hash = bcrypt.hashSync(newPassword, 10);
  await User.updateOne({ _id: user._id }, { password: hash });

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
router.get('/search', async (req, res) => {
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Non connecté.' });
  }

  const q = (req.query.q || '').trim();
  if (!q) return res.json({ result: true, users: [] }); // dès la 1re lettre

  // « bob ma » : chaque mot doit être le début du prénom ou du nom
  const words = q.split(/\s+/);
  const users = await User.find({
    _id: { $ne: user._id }, // ne pas se trouver soi-même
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
