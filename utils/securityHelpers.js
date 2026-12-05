const path = require("path");

/**
 * Prevents Open Redirect (CWE-601) via forged Referer/Referrer headers.
 * Only permits same-host relative paths starting with a single '/'.
 */
function getSafeReferrer(req, fallback = "/") {
  const ref = req.get("Referrer");
  if (!ref || typeof ref !== "string") return fallback;

  try {
    const host = req.get("host");
    const parsed = new URL(ref, `http://${host || "localhost"}`);
    if (host && parsed.host !== host) {
      return fallback;
    }
    const target = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!target.startsWith("/") || target.startsWith("//") || target.startsWith("/\\")) {
      return fallback;
    }
    return target;
  } catch {
    return fallback;
  }
}

/**
 * Validates that a stored/external file URL uses HTTPS (blocks javascript:, data:, file:, etc.)
 */
function isSafeHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Verifies file buffer magic bytes against expected extension to defeat MIME/extension spoofing.
 */
function validateMagicBytes(buffer, originalName) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) {
    return false;
  }
  const ext = path.extname(String(originalName || "")).toLowerCase();

  if (ext === ".pdf") {
<<<<<<< HEAD
    return buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46;
  }
  if (ext === ".png") {
=======
    // %PDF-
    return buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46;
  }
  if (ext === ".png") {
    // 89 50 4E 47 0D 0A 1A 0A
>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (ext === ".jpg" || ext === ".jpeg") {
<<<<<<< HEAD
=======
    // FF D8 FF
>>>>>>> ee4333c5ff73fdc2b0a82561bff98696ff7662ac
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return false;
}

module.exports = {
  getSafeReferrer,
  isSafeHttpsUrl,
  validateMagicBytes
};
