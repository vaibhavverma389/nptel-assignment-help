process.env.NODE_ENV = "test";

const assert = require("assert");
const http = require("http");
const path = require("path");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const mongoose = require("mongoose");

const app = require("../app");
const User = require("../models/User");
const Note = require("../models/Note");
const Answer = require("../models/Answer");
const Subject = require("../models/Subject");
const WeekMaterial = require("../models/WeekMaterial");
const ActivityLog = require("../models/ActivityLog");
const ContactMessage = require("../models/ContactMessage");
const { getSafeReferrer, isSafeHttpsUrl, validateMagicBytes } = require("../utils/securityHelpers");

function invokeApp(urlPath, method = "GET", headers = {}, bodyStr = null) {
  return new Promise((resolve) => {
    const sock = new PassThrough();
    const req = new PassThrough();
    req.url = urlPath;
    req.originalUrl = urlPath;
    req.method = method;
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;
    req.headers = {
      host: "studifyo.vercel.app",
      "user-agent": "SecurityTestSuite/1.0",
      ...(bodyStr !== null ? { "content-length": String(Buffer.byteLength(bodyStr)) } : {}),
      ...headers
    };
    req.connection = sock;
    req.socket = sock;

    const res = new http.ServerResponse(req);
    const chunks = [];
    res.write = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      res.emit("finish");
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        body: Buffer.concat(chunks).toString("utf8")
      });
    };

    if (bodyStr !== null) {
      req.end(bodyStr);
    } else {
      req.end();
    }
    app(req, res);
  });
}

function extractSession(res) {
  const setCookie = res.headers["set-cookie"];
  const cookie = Array.isArray(setCookie)
    ? setCookie.map((c) => c.split(";")[0]).join("; ")
    : setCookie
    ? setCookie.split(";")[0]
    : "";
  const csrfMatch = res.body.match(/name="_csrf"\s+value="([^"]+)"/);
  return { cookie, csrfToken: csrfMatch ? csrfMatch[1] : "" };
}

// Helper: Temporarily stub mongoose readyState and model query methods for isolated testing
function createQueryStub(result) {
  const q = {
    select() { return q; },
    sort() { return q; },
    limit() { return q; },
    lean() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
  };
  return q;
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`  [PASS] ${name}`);
      passed++;
    } catch (err) {
      console.error(`  [FAIL] ${name}: ${err.message}`);
      failed++;
    }
  }

  console.log("=== STUDIFYO AUTOMATED SECURITY TEST SUITE ===");

  // 1. Security Headers & Cookies
  await test("Security headers: Helmet CSP, frame-ancestors, nosniff, no X-Powered-By, X-Request-Id", async () => {
    const res = await invokeApp("/");
    assert.strictEqual(res.status, 200);
    assert.strictEqual(res.headers["x-powered-by"], undefined);
    assert.strictEqual(res.headers["x-content-type-options"], "nosniff");
    assert.ok(res.headers["x-request-id"], "X-Request-Id header should be set");
    const csp = res.headers["content-security-policy"];
    assert.ok(csp && csp.includes("object-src 'none'"), "CSP must disable object-src");
    assert.ok(csp && csp.includes("frame-ancestors 'self'"), "CSP must restrict frame-ancestors");
  });

  await test("Session cookie attributes: HttpOnly, SameSite=Lax, non-default name", async () => {
    const res = await invokeApp("/auth/login");
    const sc = Array.isArray(res.headers["set-cookie"]) ? res.headers["set-cookie"].join("; ") : String(res.headers["set-cookie"] || "");
    assert.ok(sc.includes("nptel.sid="), "Session cookie should use custom name nptel.sid");
    assert.ok(sc.toLowerCase().includes("httponly"), "Session cookie must be HttpOnly");
    assert.ok(sc.toLowerCase().includes("samesite=lax"), "Session cookie must set SameSite=Lax");
  });

  // 2. Production Secret Enforcement
  await test("Production fails closed if SESSION_SECRET is missing or weak", async () => {
    const { execFileSync } = require("child_process");
    let threw = false;
    try {
      execFileSync(process.execPath, ["-e", "require('./app')"], {
        cwd: path.resolve(__dirname, ".."),
        env: { ...process.env, NODE_ENV: "production", SESSION_SECRET: "weak" },
        stdio: "pipe"
      });
    } catch (e) {
      threw = true;
    }
    assert.strictEqual(threw, true, "App must refuse to boot in production with weak/missing SESSION_SECRET");
  });

  // 3. Logged-out users cannot access admin APIs
  await test("Logged-out users are blocked from all admin endpoints (HTML & JSON)", async () => {
    const endpoints = ["/admin", "/admin/answers", "/admin/activity-logs", "/admin/contact-messages", "/admin/users", "/admin/export/users"];
    for (const ep of endpoints) {
      const htmlRes = await invokeApp(ep);
      assert.strictEqual(htmlRes.status, 302, `${ep} HTML should redirect`);
      assert.strictEqual(htmlRes.headers.location, "/auth/login");

      const jsonRes = await invokeApp(ep, "GET", { accept: "application/json" });
      assert.strictEqual(jsonRes.status, 401, `${ep} JSON should return 401`);
    }
  });

  // 4. CSRF Protection on state-changing endpoints
  await test("CSRF protection blocks state-changing POSTs without valid token", async () => {
    const loginPage = await invokeApp("/auth/login");
    const { cookie, csrfToken } = extractSession(loginPage);
    assert.ok(cookie && csrfToken, "Session cookie and CSRF token should be issued");

    const routes = [
      "/auth/login",
      "/auth/register",
      "/contact-us",
      "/submit",
      "/submit-bulk",
      "/admin/subjects"
    ];
    for (const r of routes) {
      const noToken = await invokeApp(r, "POST", {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json"
      }, "test=1");
      assert.strictEqual(noToken.status, 403, `POST ${r} without CSRF must return 403`);

      const badToken = await invokeApp(r, "POST", {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json"
      }, `_csrf=${"0".repeat(csrfToken.length)}`);
      assert.strictEqual(badToken.status, 403, `POST ${r} with invalid CSRF must return 403`);
    }
  });

  // 5. Expired / Tampered Session Cookies Rejected
  await test("Tampered or expired session cookies cannot access protected routes", async () => {
    const tamperedCookie = "nptel.sid=s%3AfakeSessionId12345.invalidsignature";
    const res = await invokeApp("/admin/users", "GET", { cookie: tamperedCookie, accept: "application/json" });
    assert.strictEqual(res.status, 401);
  });

  // 6. Demo Login is completely removed
  await test("Demo login endpoints (/auth/demo*) are completely disabled (404)", async () => {
    for (const ep of ["/auth/demo", "/auth/demo/student", "/auth/demo/admin"]) {
      const res = await invokeApp(ep);
      assert.strictEqual(res.status, 404, `${ep} must return 404`);
    }
  });

  // 7. Helper Security Tests: Open Redirect, URL validation, Magic Bytes
  await test("Open Redirect protection rejects external and protocol-relative Referrers", () => {
    const fakeReq = (ref) => ({
      get: (h) => (h.toLowerCase() === "referrer" ? ref : h.toLowerCase() === "host" ? "studifyo.vercel.app" : null)
    });
    assert.strictEqual(getSafeReferrer(fakeReq("https://evil.com/phish"), "/notes"), "/notes");
    assert.strictEqual(getSafeReferrer(fakeReq("//evil.com/phish"), "/notes"), "/notes");
    assert.strictEqual(getSafeReferrer(fakeReq("https://studifyo.vercel.app/notes?subject=DBMS"), "/"), "/notes?subject=DBMS");
  });

  await test("File URL safety blocks javascript:/data: schemes and allows HTTPS", () => {
    assert.strictEqual(isSafeHttpsUrl("javascript:alert(1)"), false);
    assert.strictEqual(isSafeHttpsUrl("data:text/html,<script>alert(1)</script>"), false);
    assert.strictEqual(isSafeHttpsUrl("http://insecure.example.com/a.pdf"), false);
    assert.strictEqual(isSafeHttpsUrl("https://ik.imagekit.io/demo/file.pdf"), true);
  });

  await test("File upload magic-byte verification rejects spoofed executables/HTML disguised as PDF/PNG/JPEG", () => {
    const fakeHtmlAsPdf = Buffer.from("<html><script>alert(1)</script></html>");
    const realPdf = Buffer.from("%PDF-1.7\n...");
    const realPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const realJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

    assert.strictEqual(validateMagicBytes(fakeHtmlAsPdf, "evil.pdf"), false);
    assert.strictEqual(validateMagicBytes(realPdf, "notes.pdf"), true);
    assert.strictEqual(validateMagicBytes(realPng, "diagram.png"), true);
    assert.strictEqual(validateMagicBytes(realJpg, "photo.jpg"), true);
  });

  // 8. User Schema & Mass Assignment / Sensitive Field Protection
  await test("User schema hides password by default (select: false) and enforces role enum", () => {
    assert.strictEqual(User.schema.path("password").options.select, false);
    assert.deepStrictEqual(User.schema.path("role").options.enum, ["student", "admin"]);
    const badRoleDoc = new User({ name: "Test", email: "x@y.com", role: "superadmin" });
    const err = badRoleDoc.validateSync();
    assert.ok(err && err.errors.role, "Schema must reject arbitrary role values");
  });

  // 9. Authenticated Role-Based & Ownership Checks (Mocked Isolated DB Layer)
  const origReadyStateDesc = Object.getOwnPropertyDescriptor(mongoose.connection, "readyState");
  Object.defineProperty(mongoose.connection, "readyState", { configurable: true, get: () => 1 });

  const studentA = { _id: "507f1f77bcf86cd799439011", name: "Student A", email: "a@student.edu", role: "student", streak: 5 };
  const adminUser = { _id: "507f1f77bcf86cd799439099", name: "Admin", email: "admin@studifyo.edu", role: "admin", streak: 10 };

  const origFindById = User.findById;
  const origUserFind = User.find;
  const origUserCreate = User.create;
  const origUserFindOne = User.findOne;
  const origUserCount = User.countDocuments;
  const origAnswerCount = Answer.countDocuments;
  const origAnswerFind = Answer.find;
  const origActivityCount = ActivityLog.countDocuments;
  const origActivityFind = ActivityLog.find;
  const origContactFind = ContactMessage.find;
  const origSubjectFind = Subject.find;
  const origNoteFindById = Note.findById;
  const origNoteFindOne = Note.findOne;

  let currentMockUser = null;
  User.findById = (id) => createQueryStub(id === adminUser._id ? adminUser : id === studentA._id ? studentA : currentMockUser);
  User.find = () => createQueryStub([{ _id: studentA._id, name: studentA.name, email: studentA.email, role: "student" }]);
  User.findOne = () => createQueryStub(null);
  User.countDocuments = () => Promise.resolve(1);
  Answer.countDocuments = () => Promise.resolve(1);
  Answer.find = () => createQueryStub([]);
  ActivityLog.countDocuments = () => Promise.resolve(0);
  ActivityLog.find = () => createQueryStub([]);
  ContactMessage.find = () => createQueryStub([]);
  Subject.find = () => createQueryStub([{ _id: "507f1f77bcf86cd799439055", name: "DBMS" }]);

  // Helper to obtain a genuine logged-in session cookie via /auth/register
  async function createAuthenticatedSession(roleUser) {
    currentMockUser = roleUser;
    const regPage = await invokeApp("/auth/register");
    const { cookie, csrfToken } = extractSession(regPage);

    let capturedRole = null;
    User.create = async (doc) => {
      capturedRole = doc.role;
      return { ...roleUser, _id: roleUser._id, id: roleUser._id };
    };

    const formBody = `_csrf=${encodeURIComponent(csrfToken)}&name=TestUser&email=${encodeURIComponent(roleUser.email)}&password=StrongPass123&role=admin`;
    const postRes = await invokeApp("/auth/register", "POST", {
      cookie,
      "content-type": "application/x-www-form-urlencoded"
    }, formBody);
    if (capturedRole === null) {
      console.error("DEBUG register:", postRes.status, "cookie:", Boolean(cookie), "csrfLen:", csrfToken.length);
    }

    const newSetCookie = postRes.headers["set-cookie"];
    const authedCookie = Array.isArray(newSetCookie)
      ? newSetCookie.map((c) => c.split(";")[0]).join("; ")
      : newSetCookie
      ? newSetCookie.split(";")[0]
      : cookie;

    return { cookie: authedCookie, csrfToken, capturedRole };
  }

  try {
    const studentSess = await createAuthenticatedSession(studentA);
    const adminSess = await createAuthenticatedSession(adminUser);

    await test("Mass assignment blocked: Student registration ignores role=admin in request body", async () => {
      assert.strictEqual(studentSess.capturedRole, "student");
    });

    await test("Logged-in students are blocked (403) from all admin pages and APIs", async () => {
      const adminEndpoints = ["/admin", "/admin/answers", "/admin/activity-logs", "/admin/contact-messages", "/admin/users", "/admin/export/users"];
      for (const ep of adminEndpoints) {
        const res = await invokeApp(ep, "GET", { cookie: studentSess.cookie, accept: "application/json" });
        assert.strictEqual(res.status, 403, `Student access to ${ep} must return 403`);
      }

      // Refresh CSRF for student POST attempt
      const pg = await invokeApp("/dashboard", "GET", { cookie: studentSess.cookie });
      const sCsrf = extractSession(pg).csrfToken;
      const postAdmin = await invokeApp("/admin/subjects", "POST", {
        cookie: studentSess.cookie,
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json"
      }, `_csrf=${encodeURIComponent(sCsrf)}&name=HackedSubject`);
      assert.strictEqual(postAdmin.status, 403, "Student POST /admin/subjects must return 403");
    });

    await test("Administrators can access permitted admin pages (/admin, /admin/answers, /admin/activity-logs, /admin/contact-messages, /admin/users)", async () => {
      for (const ep of ["/admin", "/admin/answers", "/admin/activity-logs", "/admin/contact-messages", "/admin/users"]) {
        const res = await invokeApp(ep, "GET", { cookie: adminSess.cookie });
        assert.strictEqual(res.status, 200, `Admin access to ${ep} must return 200`);
        assert.ok(!res.body.includes("$2b$") && !res.body.includes("$2a$"), "Password hashes must never appear in HTML");
      }
    });

    await test("IDOR Protection: Student A cannot view, download, edit, or delete Student B's pending/private note", async () => {
      const studentBNoteId = "507f1f77bcf86cd799439022";
      const studentBNote = {
        _id: studentBNoteId,
        title: "Private Draft",
        subject: "DBMS",
        email: "b@student.edu",
        user: "Student B",
        status: "pending",
        fileUrl: "https://ik.imagekit.io/demo/private.pdf"
      };
      Note.findById = () => createQueryStub(studentBNote);
      Note.findOne = (q) => createQueryStub(q.email === "b@student.edu" ? studentBNote : null);

      const viewRes = await invokeApp(`/notes/view/${studentBNoteId}`, "GET", { cookie: studentSess.cookie });
      assert.strictEqual(viewRes.status, 403, "Viewing another student's pending note must return 403");

      const dlRes = await invokeApp(`/notes/download/${studentBNoteId}`, "GET", { cookie: studentSess.cookie });
      assert.strictEqual(dlRes.status, 403, "Downloading another student's pending note must return 403");

      const editGet = await invokeApp(`/notes/edit/${studentBNoteId}`, "GET", { cookie: studentSess.cookie });
      assert.strictEqual(editGet.status, 404, "Editing another student's note must return 404");

      const pg = await invokeApp("/dashboard", "GET", { cookie: studentSess.cookie });
      const sCsrf = extractSession(pg).csrfToken;
      const delPost = await invokeApp(`/notes/delete/${studentBNoteId}`, "POST", {
        cookie: studentSess.cookie,
        "content-type": "application/x-www-form-urlencoded"
      }, `_csrf=${encodeURIComponent(sCsrf)}`);
      assert.strictEqual(delPost.status, 302);
      assert.ok(delPost.headers.location.includes("error="), "Deleting another student's note must fail with unauthorized error");
    });

    await test("Socket.IO rejects unauthenticated connections, restricts liveUsers to admins, and blocks client events", async () => {
      const io = app.io;
      const nsp = io.of("/");
      const authMiddleware = (nsp._fns && nsp._fns[0]) || (nsp.fns && nsp.fns[0]);
      assert.ok(typeof authMiddleware === "function", "Socket.IO auth middleware must be registered");

      // 1. Unauthenticated socket rejected
      await new Promise((resolve) => {
        authMiddleware({ request: { session: {} }, handshake: { address: "127.0.0.1" } }, (err) => {
          assert.ok(err && err.message.includes("Unauthorized"));
          resolve();
        });
      });

      // 2. Student socket connects, does NOT join 'admins', and custom client events are rejected
      const studentSocket = new EventEmitter();
      studentSocket.on("error", () => {});
      studentSocket.user = studentA;
      studentSocket.handshake = { address: "127.0.0.1" };
      const joinedRooms = [];
      studentSocket.join = (room) => joinedRooms.push(room);
      const emittedToClient = [];
      const origEmit = studentSocket.emit.bind(studentSocket);
      studentSocket.emit = (ev, data) => {
        emittedToClient.push({ ev, data });
        return origEmit(ev, data);
      };
      const anyHandlers = [];
      studentSocket.onAny = (fn) => anyHandlers.push(fn);

      const connHandler = nsp.listeners("connection")[0];
      assert.ok(typeof connHandler === "function", "Socket.IO connection handler must be registered");
      connHandler(studentSocket);
      assert.strictEqual(joinedRooms.includes("admins"), false, "Student socket must NOT join admins room");
      assert.strictEqual(anyHandlers.length > 0, true, "onAny guard must be attached");
      anyHandlers[0]("admin:promote");
      assert.ok(emittedToClient.some((e) => e.ev === "error"), "Client-emitted Socket.IO event must trigger error");
      origEmit("disconnect");
    });
  } finally {
    if (origReadyStateDesc) Object.defineProperty(mongoose.connection, "readyState", origReadyStateDesc);
    User.findById = origFindById;
    User.find = origUserFind;
    User.create = origUserCreate;
    User.findOne = origUserFindOne;
    User.countDocuments = origUserCount;
    Answer.countDocuments = origAnswerCount;
    Answer.find = origAnswerFind;
    ActivityLog.countDocuments = origActivityCount;
    ActivityLog.find = origActivityFind;
    ContactMessage.find = origContactFind;
    Subject.find = origSubjectFind;
    Note.findById = origNoteFindById;
    Note.findOne = origNoteFindOne;
  }

  console.log(`\n=== SECURITY TEST SUMMARY: ${passed} passed, ${failed} failed ===`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error("Test suite fatal error:", err);
  process.exit(1);
});
