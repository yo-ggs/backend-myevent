const express = require('express');
const mongoose = require('mongoose');

const getUserFromHeaders = require('../modules/auth');
const { getEventAccess } = require('../modules/eventAccess');
const notifyEventMessage = require('../modules/notifyEventMessage');
const Message = require('../models/messages');

const router = express.Router();
const MESSAGES_PATH = '/events/:id/messages';
const PAGE_SIZE = 30;
const MAX_CONTENT_LENGTH = 2000;
const SENDER_FIELDS = 'firstname lastname avatar';

router.use(MESSAGES_PATH, async (req, res, next) => {
  const user = await getUserFromHeaders(req.headers);
  if (!user) {
    return res.status(401).json({ result: false, error: 'Connecte-toi au chat.' });
  }

  const access = await getEventAccess(req.params.id, user);
  if (access.error) {
    return res.status(access.error.status).json({ result: false, error: access.error.message });
  }

  if (access.myStatus !== 'accepted') {
    return res.status(403).json({
      result: false,
      error: 'Tu dois participer à cet événement pour accéder au chat.',
    });
  }

  res.locals.chat = { event: access.event._id, user: user._id };
  return next();
});

router.get(MESSAGES_PATH, async (req, res) => {
  const { event } = res.locals.chat;
  const { before } = req.query;
  const filter = { event };

  if (before !== undefined) {
    if (typeof before !== 'string' || !mongoose.isObjectIdOrHexString(before)) {
      return res.status(400).json({ result: false, error: 'Curseur invalide.' });
    }

    const cursor = await Message.findOne({ _id: before, event }).select('createdAt').lean();
    if (!cursor) {
      return res.status(400).json({ result: false, error: 'Curseur introuvable.' });
    }

    filter.$or = [
      { createdAt: { $lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, _id: { $lt: cursor._id } },
    ];
  }

  const rows = await Message.find(filter)
    .sort({ createdAt: -1, _id: -1 })
    .limit(PAGE_SIZE + 1)
    .populate('sender', SENDER_FIELDS)
    .lean();

  const messages = rows.slice(0, PAGE_SIZE);
  const nextCursor = rows.length > PAGE_SIZE ? messages[messages.length - 1]._id : null;
  return res.json({ result: true, messages, nextCursor });
});

router.post(MESSAGES_PATH, async (req, res) => {
  const { event, user: sender } = res.locals.chat;
  const { content, attachment } = req.body ?? {};

  if (content !== undefined && typeof content !== 'string') {
    return res.status(400).json({ result: false, error: 'Texte invalide.' });
  }

  const text = content?.trim() ?? '';
  if (text.length > MAX_CONTENT_LENGTH || (!text && attachment == null)) {
    return res.status(400).json({
      result: false,
      error: 'Écris un message de 2 000 caractères maximum ou ajoute une photo.',
    });
  }

  let photo;
  if (attachment != null) {
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;
    const prefix = 'https://res.cloudinary.com/' + cloudName + '/image/upload/';

    if (
      !cloudName ||
      typeof attachment.url !== 'string' ||
      !attachment.url.startsWith(prefix) ||
      attachment.url.length <= prefix.length ||
      typeof attachment.publicId !== 'string' ||
      !attachment.publicId.trim() ||
      (attachment.resourceType !== undefined && attachment.resourceType !== 'image')
    ) {
      return res.status(400).json({ result: false, error: 'Photo invalide.' });
    }

    photo = {
      url: attachment.url,
      publicId: attachment.publicId.trim(),
      resourceType: 'image',
    };
  }

  const message = await Message.db.transaction(async (session) => {
    const [created] = await Message.create(
      [{ event, sender, content: text, attachment: photo, readBy: [sender] }],
      { session },
    );
    await notifyEventMessage(created, session);
    await created.populate({ path: 'sender', select: SENDER_FIELDS, options: { session } });
    return created;
  });

  return res.status(201).json({ result: true, message });
});

router.put(MESSAGES_PATH + '/read', async (req, res) => {
  const { event, user } = res.locals.chat;
  const { messageIds } = req.body ?? {};

  if (
    !Array.isArray(messageIds) ||
    messageIds.length === 0 ||
    messageIds.length > PAGE_SIZE ||
    !messageIds.every((id) => typeof id === 'string' && mongoose.isObjectIdOrHexString(id))
  ) {
    return res.status(400).json({ result: false, error: 'Messages invalides.' });
  }

  await Message.updateMany(
    { event, _id: { $in: messageIds } },
    { $addToSet: { readBy: user } },
  );
  return res.json({ result: true });
});

router.use(MESSAGES_PATH, (error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error('Erreur messagerie :', error.message);
  return res.status(500).json({ result: false, error: 'La messagerie est indisponible.' });
});

module.exports = router;
