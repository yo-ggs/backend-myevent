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
  const { firstname, lastname, email, password } = req.body;
  const photo = req.files?.photo;
  console.log({
  firstname: Boolean(firstname),
  lastname: Boolean(lastname),
  email: Boolean(email),
  password: Boolean(password),
  photo: Boolean(photo),
});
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

module.exports = router;
