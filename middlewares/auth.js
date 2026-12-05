const { logSecurityEvent } = require("../utils/securityLogger");

module.exports = (req, res, next) => {
  if (req.isAuthenticated && req.isAuthenticated() && req.user) {
    return next();
  }

  logSecurityEvent("UNAUTHENTICATED_PROTECTED_ACCESS", {
    req,
    level: "warn",
    statusCode: 401,
    reason: "Session missing or expired on protected route"
  });

  if (req.xhr || (req.headers.accept && req.headers.accept.includes("json"))) {
    return res.status(401).json({ error: "Authentication required" });
  }

  if (req.flash) {
    req.flash("error", "Please log in to continue.");
  }
  return res.redirect("/auth/login");
};
