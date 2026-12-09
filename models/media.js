const mongoose = require('mongoose');

const mediaSchema = mongoose.Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    resourceType: { type: String, enum: ['image', 'video'], default: 'image' },
    width: Number,
    height: Number,
  },
  { _id: false },
);

module.exports = mediaSchema;
