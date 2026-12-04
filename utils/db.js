const mongoose = require("mongoose");

// Disable buffering to prevent hanging requests in serverless cold starts
mongoose.set("bufferCommands", false);

let isConnected = false;
let warnedMissingUri = false;

const connectDB = async () => {
  if (isConnected || mongoose.connection.readyState === 1) {
    return;
  }

  if (!process.env.MONGO_URI) {
    if (!warnedMissingUri) {
      warnedMissingUri = true;
      console.warn("⚠️ MONGO_URI is not set in environment variables. Database operations will be skipped.");
    }
    return;
  }

  try {
    const db = await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 4000,
      connectTimeoutMS: 4000,
      socketTimeoutMS: 10000,
    });
    isConnected = db.connections[0].readyState === 1;
    console.log("MongoDB Connected");

    // Only run schema migrations in non-serverless environments to avoid function timeouts
    if (!process.env.VERCEL && isConnected) {
      try {
        if (mongoose.connection && mongoose.connection.db) {
          await mongoose.connection.db.collection("weekmaterials").dropIndex("subject_1_week_1_type_1").catch(() => {});
        }
      } catch (e) {}

      try {
        const Note = require("../models/Note");
        await Note.updateMany(
          { status: { $exists: false } },
          { $set: { status: "approved" } }
        ).catch(() => {});
      } catch (e) {}
    }
  } catch (err) {
    console.error("Database connection failure:", err.message || err);
  }
};

module.exports = connectDB;
