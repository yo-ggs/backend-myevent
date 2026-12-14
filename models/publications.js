const mongoose = require('mongoose');
const mediaSchema = require('./media'); // sous-doc Media partagé (fichier sur Cloudinary)

// ---------- Sous-documents ----------

// Comment (sous-doc de Post) : garde son _id auto pour pouvoir être supprimé
const commentSchema = mongoose.Schema({
  author: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'users',
    required: true,
  },
  content: { type: String, required: true },
  likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'users' }],
  createdAt: { type: Date, default: Date.now },
});

// Post (sous-doc de publications, si kind = "post")
const postSchema = mongoose.Schema({
  content: String,
  url: String, // lien cagnotte, billetterie...
  media: [mediaSchema],
  likes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'users' }],
  comments: [commentSchema],
  createdAt: { type: Date, default: Date.now },
});

// PollOption (sous-doc de Poll) : garde son _id auto pour pouvoir voter
const pollOptionSchema = mongoose.Schema({
  label: { type: String, required: true },
  votes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'users' }],
});

// Poll (sous-doc de publications, si kind = "poll")
const pollSchema = mongoose.Schema({
  question: { type: String, required: true },
  options: [pollOptionSchema],
  multipleChoice: { type: Boolean, default: false },
  closesAt: Date,
});

// ---------- Collection publications ----------

const publicationSchema = mongoose.Schema({
  event: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'events',
    required: true,
  },
  author: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'users',
    required: true,
  },
  kind: { type: String, enum: ['post', 'poll', 'countdown'], required: true },
  post: postSchema, // rempli si kind = "post"
  poll: pollSchema, // rempli si kind = "poll"
  countdownText: { type: String, trim: true, maxlength: 120 },
  countdownTo: Date, // date cible si kind = "countdown"
  pinned: { type: Boolean, default: false }, // post épinglé en haut du fil (un seul par event, géré par PUT /publications/:id/pin)
  createdAt: { type: Date, default: Date.now },
});

const Publication = mongoose.model('publications', publicationSchema);

module.exports = Publication;
