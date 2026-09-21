const mongoose = require('mongoose');

const tripMemberSchema = new mongoose.Schema({
  tripId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Trip',
    required: true,
    unique: true
  },
  tripName: {
    type: String,
    required: true,
    trim: true
  },
  members: [{
    _id: false,
    name: {
      type: String,
      required: true,
      trim: true
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true
    }
  }]
}, { timestamps: true });

module.exports = mongoose.model('TripMember', tripMemberSchema);
