const crypto = require("crypto");
const { logSecurityEvent } = require("../utils/securityLogger");

function verifyCsrfToken(req, res, next) {
  if (!req.session) {
    return next();
  }

  const submittedToken =
    (req.body && req.body._csrf) ||
    (req.query && req.query._csrf) ||
    req.headers["x-csrf-token"] ||
    req.headers["csrf-token"] ||
    req.headers["x-xsrf-token"];

  if (
    !submittedToken ||
    typeof submittedToken !== "string" ||
    !req.session.csrfToken ||
    submittedToken.length !== req.session.csrfToken.length
  ) {
    logSecurityEvent("CSRF_VALIDATION_FAILED", {
      req,
      level: "warn",
      statusCode: 403,
      reason: "Missing or malformed CSRF token"
    });
    if (req.xhr || (req.headers.accept && req.headers.accept.includes("json"))) {
      return res.status(403).json({ error: "Invalid or missing CSRF token" });
    }
    if (req.flash) {
      req.flash("error", "Security validation failed: Invalid or expired session form token. Please try again.");
    }
    return res.status(403).render("404");
  }

  const isValid = crypto.timingSafeEqual(
    Buffer.from(submittedToken, "utf8"),
    Buffer.from(req.session.csrfToken, "utf8")
  );

  if (!isValid) {
    logSecurityEvent("CSRF_TOKEN_MISMATCH", {
      req,
      level: "warn",
      statusCode: 403,
      reason: "CSRF token mismatch"
    });
    if (req.xhr || (req.headers.accept && req.headers.accept.includes("json"))) {
      return res.status(403).json({ error: "CSRF token mismatch" });
    }
    if (req.flash) {
      req.flash("error", "Security validation failed: Form token mismatch. Please refresh and try again.");
    }
    return res.status(403).render("404");
  }

  next();
}

/**
 * Robust Zero-Dependency Session-Bound CSRF Protection Middleware
 */
function csrfMiddleware(req, res, next) {
  if (!req.session) {
    return next();
  }

  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString("hex");
  }

  res.locals.csrfToken = req.session.csrfToken;

  const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);
  if (safeMethods.has(req.method)) {
    return next();
  }

<<<<<<< HEAD
=======
  // Only Google OAuth callback handshakes are excluded from HTML form CSRF
>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
  const isExcluded = req.path.startsWith("/auth/google");
  if (isExcluded) {
    return next();
  }

  return verifyCsrfToken(req, res, next);
}

csrfMiddleware.verifyToken = verifyCsrfToken;
module.exports = csrfMiddleware;
