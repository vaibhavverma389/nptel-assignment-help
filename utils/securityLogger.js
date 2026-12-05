const crypto = require("crypto");

/**
 * Structured Security Audit Logger
 * Logs authentication, authorization, session lifecycle, and sensitive data events
 * as structured JSON. Never logs passwords, tokens, session IDs, or cookies.
 */
function getClientIp(req) {
  if (!req) return "unknown";
  let ip =
    req.headers?.["cf-connecting-ip"] ||
    req.headers?.["x-real-ip"] ||
    req.headers?.["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket?.remoteAddress ||
    req.ip ||
    "0.0.0.0";

  if (ip === "::1") ip = "127.0.0.1";
  if (typeof ip === "string" && ip.startsWith("::ffff:")) ip = ip.slice(7);
  return ip;
}

function logSecurityEvent(event, details = {}) {
  const entry = {
    timestamp: new Date().toISOString(),
    level: details.level || "info",
    event,
    requestId: details.requestId || details.req?.requestId || null,
    userId: details.userId || (details.req?.user?._id ? String(details.req.user._id) : null),
    email: details.email || details.req?.user?.email || null,
    role: details.role || details.req?.user?.role || null,
    endpoint: details.endpoint || details.req?.originalUrl || null,
    method: details.method || details.req?.method || null,
    statusCode: details.statusCode || null,
    ip: details.ip || getClientIp(details.req),
    reason: details.reason || undefined,
    meta: details.meta || undefined
  };

<<<<<<< HEAD
=======
  // Strip undefined fields for compact structured JSON logs
>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
  for (const k of Object.keys(entry)) {
    if (entry[k] === undefined) delete entry[k];
  }

  if (process.env.NODE_ENV !== "test") {
    const line = `[SECURITY_AUDIT] ${JSON.stringify(entry)}`;
    if (entry.level === "warn" || entry.level === "error") {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  return entry;
}

function requestMiddleware(req, res, next) {
  req.requestId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
  res.setHeader("X-Request-Id", req.requestId);

  res.on("finish", () => {
<<<<<<< HEAD
=======
    // Automatically log admin endpoint access & 401/403 security denials
>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
    const url = req.originalUrl || "";
    if (url.startsWith("/admin") || res.statusCode === 401 || res.statusCode === 403) {
      logSecurityEvent(
        res.statusCode === 401 || res.statusCode === 403 ? "ACCESS_DENIED" : "ADMIN_ENDPOINT_ACCESS",
        {
          req,
          level: res.statusCode >= 400 ? "warn" : "info",
          statusCode: res.statusCode
        }
      );
    }
  });

  next();
}

module.exports = {
  logSecurityEvent,
  requestMiddleware,
  getClientIp
};
