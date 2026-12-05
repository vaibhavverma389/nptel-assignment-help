const passport = require("passport");
const GoogleStrategy = require("passport-google-oauth20").Strategy;
const mongoose = require("mongoose");
const User = require("../models/User");
const { logSecurityEvent } = require("./securityLogger");

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
<<<<<<< HEAD
        callbackURL: process.env.GOOGLE_CALLBACK_URL || "/auth/google/callback"
=======
        callbackURL: process.env.GOOGLE_CALLBACK_URL || "/auth/google/callback",
>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          if (mongoose.connection.readyState !== 1) {
            return done(new Error("Database unavailable for Google authentication"), null);
          }

          const emailEntry = profile.emails && profile.emails[0];
          const rawEmail = emailEntry ? emailEntry.value : null;
          const isEmailVerified =
            profile._json?.email_verified !== false && emailEntry?.verified !== false;
<<<<<<< HEAD

          if (!rawEmail || !isEmailVerified) {
            logSecurityEvent("GOOGLE_AUTH_FAILED", {
              level: "warn",
              reason: "Missing or unverified email from Google OAuth"
            });
            return done(new Error("A verified Google email is required"), null);
          }

          const email = String(rawEmail).trim().toLowerCase();
          const photo =
            profile.photos && profile.photos.length > 0 ? profile.photos[0].value : null;

=======

          if (!rawEmail || !isEmailVerified) {
            logSecurityEvent("GOOGLE_AUTH_FAILED", {
              level: "warn",
              reason: "Missing or unverified email from Google OAuth"
            });
            return done(new Error("A verified Google email is required"), null);
          }

          const email = String(rawEmail).trim().toLowerCase();

          const photo =
            profile.photos && profile.photos.length > 0
              ? profile.photos[0].value
              : null;

>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
          let user = await User.findOne({ email }).select("-password");

          if (!user) {
            user = await User.create({
              name: String(profile.displayName || "Student").trim().slice(0, 120),
              email,
              role: "student",
              photo
            });
            user = user.toObject();
            delete user.password;
          }

          return done(null, user);
        } catch (err) {
          logSecurityEvent("GOOGLE_AUTH_ERROR", {
            level: "error",
            reason: err.message
          });
          return done(err, null);
        }
      }
    )
  );
} else {
  console.warn("⚠️ Google OAuth credentials missing (GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET). Google Login strategy disabled.");
}

passport.serializeUser((user, done) => {
  done(null, user._id ? String(user._id) : user.id);
});

passport.deserializeUser(async (id, done) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      return done(null, false);
    }
    const user = await User.findById(id).select("-password").lean();
<<<<<<< HEAD
    if (user && !user.id) user.id = String(user._id);
=======
>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
    done(null, user || false);
  } catch (err) {
    done(err, null);
  }
});

module.exports = passport;
