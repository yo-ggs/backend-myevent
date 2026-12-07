const express = require('express');
const bcrypt = require('bcrypt');
const uid2 = require('uid2');
const uniqid = require('uniqid');
const fs = require('fs');



const User = require('../models/users');
const cloudinary = require('../config/cloudinary');

const router = express.Router();

/* Créer son compte */
router.post('/signup', async (req, res) => {
  //recup et verif des champsenvoyés
const { firstname, lastname, email, password } = req.body ?? {};
 const photo = req.files?.photo;
  if (!firstname || !lastname || !email || !password || !photo) {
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
  //enregistrer la photo en temporaire,envoyer puis suppr la copie locale
  const photoPath = `./tmp/${uniqid()}.jpg`;
  await photo.mv(photoPath);
  
  const image = await cloudinary.uploader.upload(photoPath);
  //supprime la copie locale 
  fs.unlinkSync(photoPath);
  const avatar = {
    url: image.secure_url,
    publicId: image.public_id,
  };
  //enr compte dans mongodb
  const newUser = new User({
    firstname, lastname, email, password: hash,
    token,
    avatar,
  });
await newUser.save();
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

module.exports = router;
