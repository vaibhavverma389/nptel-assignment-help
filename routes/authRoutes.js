const express = require("express");
const passport = require("passport");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const User = require("../models/User");
const { authLimiter } = require("../middlewares/rateLimiter");
const { logSecurityEvent } = require("../utils/securityLogger");

const router = express.Router();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.get("/login", (req, res) => {
  res.render("auth/login");
});

router.get("/register", (req, res) => {
  res.render("auth/register");
});

router.post("/register", authLimiter, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      req.flash("error", "Database is currently unavailable. Please configure MONGO_URI to register.");
      return res.redirect("/auth/register");
    }

    const { name, email, password } = req.body;
    if (typeof name !== "string" || typeof email !== "string" || typeof password !== "string") {
      req.flash("error", "Invalid input format.");
      return res.redirect("/auth/register");
    }

    const trimmedName = name.trim();
    const normalizedEmail = email.trim().toLowerCase();
    const trimmedPassword = password.trim();

    if (!trimmedName || !normalizedEmail || !trimmedPassword) {
      req.flash("error", "All fields are required");
      return res.redirect("/auth/register");
    }

    if (trimmedName.length > 120 || !EMAIL_REGEX.test(normalizedEmail) || normalizedEmail.length > 150) {
      req.flash("error", "Please enter a valid name and email address.");
      return res.redirect("/auth/register");
    }

    if (trimmedPassword.length < 8 || trimmedPassword.length > 128) {
      req.flash("error", "Password must be between 8 and 128 characters long");
      return res.redirect("/auth/register");
    }

    if (!/[A-Za-z]/.test(trimmedPassword) || !/[0-9]/.test(trimmedPassword)) {
      req.flash("error", "Password must contain both letters and numbers");
      return res.redirect("/auth/register");
    }

    const existingUser = await User.findOne({ email: normalizedEmail }).lean();
    if (existingUser) {
      logSecurityEvent("REGISTRATION_DUPLICATE_EMAIL", {
        req,
        level: "warn",
        email: normalizedEmail
      });
      req.flash("error", "Email is already registered");
      return res.redirect("/auth/register");
    }

    const hashedPassword = await bcrypt.hash(trimmedPassword, 12);
    // Role is explicitly hardcoded to 'student' to prevent privilege escalation / mass assignment
    const user = await User.create({
      name: trimmedName,
      email: normalizedEmail,
      password: hashedPassword,
      role: "student"
    });

    // Session regeneration to prevent session fixation
    const csrfToken = req.session ? req.session.csrfToken : null;
    req.session.regenerate((regenErr) => {
      if (regenErr) {
        console.error("Session regeneration error during registration:", regenErr);
      }
      if (csrfToken) {
        req.session.csrfToken = csrfToken;
      }

      req.login(user, (err) => {
        if (err) {
          console.error(err);
          req.flash("error", "Error logging in after registration");
          return res.redirect("/auth/login");
        }
        logSecurityEvent("USER_REGISTERED", {
          req,
          userId: String(user._id),
          email: user.email,
          role: user.role,
          statusCode: 302
        });
        req.flash("success", "Registration successful! Welcome.");
        return res.redirect("/dashboard");
      });
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "Something went wrong during registration");
    res.redirect("/auth/register");
  }
});

router.post("/login", authLimiter, async (req, res) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      req.flash("error", "Database is currently unavailable. Please explore as Guest or configure MONGO_URI.");
      return res.redirect("/auth/login");
    }

    const { email, password } = req.body;
    if (typeof email !== "string" || typeof password !== "string" || !email.trim() || !password) {
      req.flash("error", "Email and password are required");
      return res.redirect("/auth/login");
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select("+password");
    if (!user || !user.password) {
      logSecurityEvent("LOGIN_FAILED", {
        req,
        level: "warn",
        email: normalizedEmail,
        statusCode: 401,
        reason: "Account not found or OAuth-only account"
      });
      req.flash("error", "Invalid credentials");
      return res.redirect("/auth/login");
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      logSecurityEvent("LOGIN_FAILED", {
        req,
        level: "warn",
        email: normalizedEmail,
        statusCode: 401,
        reason: "Incorrect password"
      });
      req.flash("error", "Invalid credentials");
      return res.redirect("/auth/login");
    }

    // Security: Regenerate session ID on login to eliminate Session Fixation vulnerabilities
    const csrfToken = req.session ? req.session.csrfToken : null;
    req.session.regenerate((regenErr) => {
      if (regenErr) {
        console.error("Session regeneration error during login:", regenErr);
      }
      if (csrfToken) {
        req.session.csrfToken = csrfToken;
      }

      req.login(user, (err) => {
        if (err) {
          console.error(err);
          req.flash("error", "Session login failed");
          return res.redirect("/auth/login");
        }
        logSecurityEvent(user.role === "admin" ? "ADMIN_LOGIN_SUCCESS" : "LOGIN_SUCCESS", {
          req,
          userId: String(user._id),
          email: user.email,
          role: user.role,
          statusCode: 302
        });
        req.flash("success", "Welcome back!");
        if (user.role === "admin") {
          return res.redirect("/admin");
        }
        return res.redirect("/dashboard");
      });
    });
  } catch (err) {
    console.error(err);
    req.flash("error", "Something went wrong during login");
    res.redirect("/auth/login");
  }
});

const isGoogleConfigured = Boolean(
  process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
);

router.get("/google", (req, res, next) => {
  if (!isGoogleConfigured) {
    req.flash("error", "Google OAuth is not configured on this deployment. Please sign in with your email and password.");
    return res.redirect("/auth/login");
  }
  return passport.authenticate("google", { scope: ["profile", "email"] })(req, res, next);
});

router.get(
  "/google/callback",
  (req, res, next) => {
    if (!isGoogleConfigured) {
      req.flash("error", "Google OAuth is not configured.");
      return res.redirect("/auth/login");
    }
    return passport.authenticate("google", (err, user, info) => {
      if (err || !user) {
        logSecurityEvent("GOOGLE_LOGIN_FAILED", {
          req,
          level: "warn",
          statusCode: 401,
          reason: err?.message || info?.message || "Google OAuth authentication rejected"
        });
        req.flash("error", "Google authentication failed. Please try again.");
        return res.redirect("/auth/login");
      }

      const csrfToken = req.session ? req.session.csrfToken : null;
      req.session.regenerate((regenErr) => {
        if (regenErr) {
          console.error("Session regeneration error during Google OAuth:", regenErr);
        }
        if (csrfToken) {
          req.session.csrfToken = csrfToken;
        }

        req.login(user, (loginErr) => {
          if (loginErr) {
            logSecurityEvent("GOOGLE_LOGIN_FAILED", {
              req,
              level: "error",
              statusCode: 500,
              reason: loginErr.message
            });
            req.flash("error", "Session login failed");
            return res.redirect("/auth/login");
          }

          logSecurityEvent(user.role === "admin" ? "ADMIN_GOOGLE_LOGIN_SUCCESS" : "GOOGLE_LOGIN_SUCCESS", {
            req,
            userId: String(user._id),
            email: user.email,
            role: user.role,
            statusCode: 302
          });

          if (user.role === "admin") {
            return res.redirect("/admin");
          }
          return res.redirect("/dashboard");
        });
      });
    })(req, res, next);
  }
);

// ================= EXPLORE AS GUEST =================
router.get("/guest", (req, res) => {
  if (req.session) {
    req.session.isGuest = true;
  }
  req.flash("success", "Exploring as Guest! You have full access to notes and study resources.");
  res.redirect("/dashboard?guest=true");
});

router.get("/logout", (req, res) => {
  const userId = req.user?._id ? String(req.user._id) : null;
  const email = req.user?.email || null;
  const role = req.user?.role || null;

  req.logout((err) => {
    if (err) {
      console.error("Logout error:", err);
    }
    logSecurityEvent("SESSION_DESTROYED", {
      req,
      userId,
      email,
      role,
      statusCode: 302
    });
    if (req.session) {
      req.session.destroy(() => {
        res.clearCookie("nptel.sid", { path: "/" });
        res.redirect("/auth/login");
      });
    } else {
      res.clearCookie("nptel.sid", { path: "/" });
      res.redirect("/auth/login");
    }
  });
});

module.exports = router;
