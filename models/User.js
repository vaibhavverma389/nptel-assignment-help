const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    trim: true,
    maxlength: 120
  },
  email: {
    type: String,
    required: true,
    trim: true,
    lowercase: true
  },
  password: {
    type: String,
    select: false
  },

  role: {
    type: String,
    enum: ["student", "admin"],
    default: "student"
  },

  date: {
    type: Date,
    default: Date.now
  },

  lastActive: {
    type: Date,
    default: null
  },
  photo: {
    type: String,
    default: null
  },
  streak: {
    type: Number,
    default: 0
  },
  streakLastUpdated: {
    type: Date,
    default: null
  }
});

userSchema.index({ email: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model("User", userSchema);
