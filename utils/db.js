const mongoose = require("mongoose");

let isConnected = false;

const connectDB = async () => {
  if (isConnected || mongoose.connection.readyState === 1) {
    return;
  }

  if (!process.env.MONGO_URI) {
    console.warn("⚠️ MONGO_URI is not set in environment variables. Database operations will be skipped.");
    return;
  }

  try {
    const db = await mongoose.connect(process.env.MONGO_URI, {
      serverSelectionTimeoutMS: 5000,
    });
    isConnected = db.connections[0].readyState === 1;
    console.log("MongoDB Connected");

    // Optional safe index cleanup
    try {
      if (mongoose.connection && mongoose.connection.db) {
        await mongoose.connection.db.collection("weekmaterials").dropIndex("subject_1_week_1_type_1");
      }
    } catch (e) {
      // Index might not exist, perfectly fine
    }

    // Optional safe migration
    try {
      const Note = require("../models/Note");
      const result = await Note.updateMany(
        { status: { $exists: false } },
        { $set: { status: "approved" } }
      );
      if (result.modifiedCount > 0) {
        console.log(`Migrated ${result.modifiedCount} existing notes to approved status.`);
      }
    } catch (migrateErr) {
      // Safe to ignore in read-only / quick lambda
    }
  } catch (err) {
    console.error("Database connection failure:", err.message || err);
    // Never call process.exit(1) in cloud / serverless runtimes!
  }
};

module.exports = connectDB;
