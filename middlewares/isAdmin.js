const { logSecurityEvent } = require("../utils/securityLogger");

module.exports = (req, res, next) => {
  try {
    if (!req.isAuthenticated || !req.isAuthenticated() || !req.user) {
      logSecurityEvent("ADMIN_UNAUTHENTICATED_ACCESS", {
        req,
        level: "warn",
        statusCode: 401,
        reason: "Unauthenticated request to admin resource"
      });
      if (req.xhr || (req.headers.accept && req.headers.accept.includes("json"))) {
        return res.status(401).json({ error: "Authentication required" });
      }
      if (req.flash) {
        req.flash("error", "Please log in with an administrator account.");
      }
      return res.redirect("/auth/login");
    }

    if (req.user.role !== "admin") {
      logSecurityEvent("ADMIN_UNAUTHORIZED_ACCESS", {
        req,
        level: "warn",
        statusCode: 403,
        reason: `Non-admin role (${req.user.role}) attempted admin access`
      });
      if (req.xhr || (req.headers.accept && req.headers.accept.includes("json"))) {
        return res.status(403).json({ error: "Access Denied: Admins only" });
      }
      return res.status(403).render("404");
    }

    next();
  } catch (err) {
    console.error("isAdmin middleware error:", err);
    res.status(500).render("404");
  }
};
