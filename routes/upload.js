const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const uniqid = require('uniqid');
const cloudinary = require('../config/cloudinary');

// POST /api/upload  →  champ fichier : "file", champ texte facultatif : "folder"
router.post('/', async (req, res) => {
  const file = req.files?.file;
  if (!file) {
    return res.status(400).json({ result: false, error: 'Aucun fichier reçu' });
  }

  const isVideo = file.mimetype.startsWith('video/');
  const isImage = file.mimetype.startsWith('image/');
  if (!isVideo && !isImage) {
    return res
      .status(400)
      .json({ result: false, error: 'Seules les images et vidéos sont acceptées' });
  }

  const extension = path.extname(file.name) || (isVideo ? '.mp4' : '.jpg');
  const tmpPath = `./tmp/${uniqid()}${extension}`;

  try {
    await file.mv(tmpPath);

    const result = await cloudinary.uploader.upload(tmpPath, {
      folder: req.body.folder ? `myevent/${req.body.folder}` : 'myevent',
      resource_type: isVideo ? 'video' : 'image',
      ...(isImage && {
        transformation: [{ width: 1600, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
      }),
    });

    res.json({
      result: true,
      media: {
        url: result.secure_url,
        publicId: result.public_id,
        resourceType: result.resource_type, // "image" ou "video"
        width: result.width,
        height: result.height,
      },
    });
  } catch (error) {
    res.status(500).json({ result: false, error: error.message });
  } finally {
    if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
  }
});

module.exports = router;
