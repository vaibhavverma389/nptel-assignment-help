const http = require("http");
const { PassThrough } = require("stream");
const app = require("../app");

function invokeApp(urlPath, method = "GET", headers = {}, bodyStr = null) {
  return new Promise((resolve) => {
    const req = new http.IncomingMessage(new PassThrough());
    req.url = urlPath;
    req.originalUrl = urlPath;
    req.method = method;
    req.headers = { host: "studifyo.vercel.app", "user-agent": "AuditBot/1.0", ...headers };
    req.connection = { remoteAddress: "127.0.0.1" };

    const res = new http.ServerResponse(req);
    const chunks = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, enc, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk, enc, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      res.emit("finish");
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: Buffer.concat(chunks).toString("utf8")
      });
      return res;
    };

    app(req, res);
    if (bodyStr) req.push(bodyStr);
    req.push(null);
  });
}

(async () => {
  const routes = [
    "/",
    "/dashboard",
    "/dashboard?demo=true",
    "/dashboard?guest=true",
    "/overview",
    "/utm-builder",
    "/notes",
    "/notes/view/660000000000000000000001",
    "/notes/download/660000000000000000000001",
    "/study-material",
    "/study-view?subject=Test&week=1",
    "/pdf/assi/1?subject=Test",
    "/submit",
    "/submit-bulk",
    "/upload",
    "/favorites",
    "/recent",
    "/search?query=deep",
    "/auth/login",
    "/auth/register",
    "/auth/guest",
    "/auth/google",
    "/auth/demo/student",
    "/admin",
    "/admin/export/users",
    "/ping",
    "/css/app.css",
    "/js/visitorData.js",
    "/nonexistent-page-404"
  ];

  console.log("=== IN-MEMORY ROUTE AUDIT ===");
  let failures = 0;
  for (const r of routes) {
    const res = await invokeApp(r);
    const loc = res.headers.location ? ` -> ${res.headers.location}` : "";
    const isHtml = (res.headers["content-type"] || "").includes("text/html");
    const hasTracker = res.body.includes("backend-flax-sigma-33.vercel.app/tracker.js");
    console.log(`${res.status} ${r}${loc}${isHtml ? ` [tracker=${hasTracker}]` : ""}`);
    if (res.status >= 500) {
      failures++;
      console.error("  500 FAILURE on", r);
    }
    if (isHtml && !hasTracker) {
      failures++;
      console.error("  MISSING TRACKER on", r);
    }
  }

  // Check demo dashboard contains MCQ answers & study guide UI
  const dashRes = await invokeApp("/dashboard?demo=true");
  const hasMcq = dashRes.body.includes("mcq-badge") && dashRes.body.includes("Weekly Assignment Solutions");
  console.log("Demo Dashboard MCQ UI rendered:", hasMcq);
  if (!hasMcq) failures++;

  // Check POST /ping works without CSRF
  const pingRes = await invokeApp("/ping", "POST", { "content-type": "application/json" }, JSON.stringify({ path: "/" }));
  console.log("POST /ping status:", pingRes.status, pingRes.body);
  if (pingRes.status !== 200) failures++;

  // Extract session cookie and CSRF token from GET /upload
  const uploadPage = await invokeApp("/upload");
  const setCookie = uploadPage.headers["set-cookie"];
  const cookieHeader = Array.isArray(setCookie) ? setCookie.map(c => c.split(";")[0]).join("; ") : (setCookie ? setCookie.split(";")[0] : "");
  const csrfMatch = uploadPage.body.match(/name="_csrf"\s+value="([^"]+)"/);
  const csrfToken = csrfMatch ? csrfMatch[1] : "";

  // Test POST /upload multipart WITHOUT CSRF -> must be 403
  const boundary = "----AuditBoundary123";
  const badMultipart = `--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nTest Note\r\n--${boundary}--\r\n`;
  const badUpload = await invokeApp("/upload", "POST", {
    cookie: cookieHeader,
    "content-type": `multipart/form-data; boundary=${boundary}`,
    "content-length": Buffer.byteLength(badMultipart)
  }, badMultipart);
  console.log("POST /upload multipart WITHOUT _csrf status:", badUpload.status, badUpload.headers.location || "", "cookieLen:", cookieHeader.length);
  if (badUpload.status !== 403) failures++;

  // Test POST /upload multipart WITH CSRF -> must pass CSRF (302 redirect back to /upload in preview mode, NOT 403)
  const goodMultipart = `--${boundary}\r\nContent-Disposition: form-data; name="_csrf"\r\n\r\n${csrfToken}\r\n--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\nTest Note\r\n--${boundary}\r\nContent-Disposition: form-data; name="subject"\r\n\r\nDeep Learning\r\n--${boundary}--\r\n`;
  const goodUpload = await invokeApp("/upload", "POST", {
    cookie: cookieHeader,
    "content-type": `multipart/form-data; boundary=${boundary}`,
    "content-length": Buffer.byteLength(goodMultipart)
  }, goodMultipart);
  console.log("POST /upload multipart WITH _csrf status:", goodUpload.status, "->", goodUpload.headers.location || "");
  if (goodUpload.status === 403 || goodUpload.status >= 500) failures++;

  console.log("=== TOTAL FAILURES:", failures, "===");
  process.exit(failures > 0 ? 1 : 0);
})();
