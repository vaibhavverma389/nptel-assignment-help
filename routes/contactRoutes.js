const express = require("express");
const router = express.Router();
const mongoose = require("mongoose");
const ContactMessage = require("../models/ContactMessage");
const { contactLimiter } = require("../middlewares/rateLimiter");
const { getSafeReferrer } = require("../utils/securityHelpers");
const { logSecurityEvent } = require("../utils/securityLogger");

router.post("/contact-us", contactLimiter, async (req, res) => {
  const safeBack = getSafeReferrer(req, "/");

  try {
    const { name, email, mobile, message } = req.body;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof mobile !== "string" ||
      typeof message !== "string" ||
      !name.trim() ||
      !email.trim() ||
      !mobile.trim() ||
      !message.trim()
    ) {
      req.flash("error", "All fields are required");
      return res.redirect(safeBack);
    }

    const safeName = name.trim().slice(0, 100);
    const safeEmail = email.trim().toLowerCase().slice(0, 150);
    const safeMobile = mobile.trim().slice(0, 20);
    const safeMessage = message.trim().slice(0, 2000);

    if (mongoose.connection.readyState !== 1) {
      req.flash("error", "Support database is currently in offline preview mode. Please configure MONGO_URI to save inquiries.");
      return res.redirect(safeBack);
    }

    await ContactMessage.create({
      name: safeName,
      email: safeEmail,
      mobile: safeMobile,
      message: safeMessage,
      userId: req.user ? req.user._id : null
    });

    logSecurityEvent("CONTACT_MESSAGE_SUBMITTED", {
      req,
      email: safeEmail,
      statusCode: 302
    });

    req.flash("success", "Message sent successfully ✅");
    res.redirect(safeBack);
  } catch (err) {
    console.error("Contact message error:", err.message);
    req.flash("error", "Something went wrong sending your message ❌");
    res.redirect(safeBack);
  }
});

module.exports = router;
