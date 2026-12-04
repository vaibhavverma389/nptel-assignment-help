const express = require("express");
const passport = require("passport");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const mongoose = require("mongoose");
const User = require("../models/User");
const { authLimiter } = require("../middlewares/rateLimiter");

const router = express.Router();

router.get("/login", (req, res) => {
  res.render("auth/login");
});

router.get("/register", (req, res) => {
  res.render("auth/register");
});

router.post("/register", authLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      req.flash("error", "All fields are required");
      return res.redirect("/auth/register");
    }

    const trimmedPassword = String(password).trim();
    if (trimmedPassword.length < 8) {
      req.flash("error", "Password must be at least 8 characters long");
      return res.redirect("/auth/register");
    }

    if (!/[A-Za-z]/.test(trimmedPassword) || !/[0-9]/.test(trimmedPassword)) {
      req.flash("error", "Password must contain both letters and numbers");
      return res.redirect("/auth/register");
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      req.flash("error", "Email is already registered");
      return res.redirect("/auth/register");
    }

    const hashedPassword = await bcrypt.hash(trimmedPassword, 10);
    const user = await User.create({
      name: String(name).trim(),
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
    const { email, password } = req.body;
    if (!email || !password) {
      req.flash("error", "Email and password are required");
      return res.redirect("/auth/login");
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail });
    if (!user || !user.password) {
      req.flash("error", "Invalid credentials");
      return res.redirect("/auth/login");
    }

    const isMatch = await bcrypt.compare(String(password), user.password);
    if (!isMatch) {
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
    req.flash("error", "Google OAuth is not configured on this deployment. Try One-Click Demo or Email Login.");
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
    return passport.authenticate("google", { failureRedirect: "/auth/login" })(req, res, next);
  },
  (req, res) => {
    req.session.user = req.user;

    if (process.env.JWT_SECRET) {
      jwt.sign(
        {
          id: req.user.id,
          email: req.user.email,
          name: req.user.name,
        },
        process.env.JWT_SECRET,
        { expiresIn: "24h" }
      );
    }

    if (req.user.role === "admin") {
      return res.redirect("/admin");
    }

    return res.redirect("/dashboard");
  }
);

// ================= ONE-CLICK DEMO LOGIN =================
router.get(["/demo", "/demo/:role"], async (req, res) => {
  try {
    const role = (req.params.role || "student").toLowerCase();
    const isAdmin = role === "admin";
    const demoEmail = isAdmin ? "demo.admin@nptelhelper.com" : "demo.student@nptelhelper.com";
    const demoName = isAdmin ? "Demo Administrator" : "Demo Student";

    if (mongoose.connection.readyState !== 1) {
      req.flash(
        "success",
        "Database preview mode: launched Demo Showcase Dashboard!"
      );
      return res.redirect("/dashboard?demo=true");
    }

    let user = await User.findOne({ email: demoEmail });
    if (!user) {
      const demoPassword = await bcrypt.hash("Demo123456!", 10);
      user = await User.create({
        name: demoName,
        email: demoEmail,
        password: demoPassword,
        role: isAdmin ? "admin" : "student",
        streak: isAdmin ? 30 : 14,
        streakLastUpdated: new Date()
      });
    }

    const csrfToken = req.session ? req.session.csrfToken : null;
    req.session.regenerate((err) => {
      if (err) console.error("Demo login session regen error:", err);
      if (csrfToken) req.session.csrfToken = csrfToken;

      req.login(user, (loginErr) => {
        if (loginErr) {
          console.error("Demo login error:", loginErr);
          req.flash("error", "Failed to initiate demo login");
          return res.redirect("/auth/login");
        }

        req.flash(
          "success",
          isAdmin
            ? "Welcome to Demo Admin mode! You have full access to management features."
            : "Welcome to Demo Student mode! Feel free to explore."
        );
        return res.redirect(isAdmin ? "/admin" : "/dashboard?demo=true");
      });
    });
  } catch (err) {
    console.error("Demo login handler error:", err);
    req.flash("error", "Error logging in as demo user");
    res.redirect("/auth/login");
  }
});

// ================= EXPLORE AS GUEST =================
router.get("/guest", (req, res) => {
  if (req.session) {
    req.session.isGuest = true;
  }
  req.flash("success", "Exploring as Guest! You have full access to notes and study resources.");
  res.redirect("/dashboard?guest=true");
});

router.get("/logout", (req, res) => {
  req.logout((err) => {
    if (err) {
      console.error("Logout error:", err);
    }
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
