process.env.TZ = "Asia/Kolkata";
require("dotenv").config();

const crypto = require("crypto");
const express = require("express");
const session = require("express-session");
const MongoStore = require("connect-mongo").default;
const passport = require("passport");
const flash = require("connect-flash");
const path = require("path");
const helmet = require("helmet");
const hpp = require("hpp");
const compression = require("compression");
const mongoose = require("mongoose");

const http = require("http");
const { Server } = require("socket.io");

const connectDB = require("./utils/db");
const securityLogger = require("./utils/securityLogger");
const User = require("./models/User");

/* ================= SECURITY VALIDATION ================= */
const isProd = process.env.NODE_ENV === "production";
let sessionSecret = process.env.SESSION_SECRET;

if (isProd) {
  if (!sessionSecret || sessionSecret.length < 32) {
    throw new Error("FATAL: SESSION_SECRET must be configured with at least 32 characters in production.");
  }
} else if (!sessionSecret) {
<<<<<<< Updated upstream
  // Never use a static hardcoded fallback secret; generate an ephemeral CSPRNG secret for local dev/test.
=======
>>>>>>> Stashed changes
  sessionSecret = crypto.randomBytes(32).toString("hex");
  console.warn("⚠️ WARNING: SESSION_SECRET is not configured in .env. Using ephemeral CSPRNG secret for development.");
}

/* ================= ROUTES ================= */
const authRoutes = require("./routes/authRoutes");
const studentRoutes = require("./routes/studentRoutes");
const adminRoutes = require("./routes/adminRoutes");
const contactRoutes = require("./routes/contactRoutes");

/* ================= MIDDLEWARES ================= */
const lastActive = require("./middlewares/lastActive");
const csrfMiddleware = require("./middlewares/csrf");
const mongoSanitize = require("./middlewares/mongoSanitize");

require("./utils/passport");

const app = express();

app.disable("x-powered-by");

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://backend-flax-sigma-33.vercel.app",
          "https://cdnjs.cloudflare.com"
        ],
        styleSrc: [
          "'self'",
          "'unsafe-inline'",
          "https://fonts.googleapis.com",
          "https://cdnjs.cloudflare.com"
        ],
        fontSrc: [
          "'self'",
          "https://fonts.gstatic.com",
          "https://cdnjs.cloudflare.com",
          "data:"
        ],
        imgSrc: [
          "'self'",
          "data:",
          "https://ik.imagekit.io",
          "https://lh3.googleusercontent.com",
          "https://*.googleusercontent.com"
        ],
        connectSrc: [
          "'self'",
          "https://backend-flax-sigma-33.vercel.app",
          "ws:",
          "wss:"
        ],
        frameSrc: [
          "'self'",
          "https://ik.imagekit.io",
          "https://www.w3.org"
        ],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"]
      }
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "same-site" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    hsts: isProd
      ? {
          maxAge: 31536000,
          includeSubDomains: true,
          preload: true
        }
      : false,
    noSniff: true,
    frameguard: { action: "sameorigin" }
  })
);

app.use(compression());
app.set("trust proxy", 1);

<<<<<<< Updated upstream
// Production HTTPS Enforcement (safe against Host Header Injection)
=======
>>>>>>> Stashed changes
if (isProd) {
  app.use((req, res, next) => {
    if (req.headers["x-forwarded-proto"] && req.headers["x-forwarded-proto"] !== "https") {
      if (process.env.APP_URL) {
        try {
          const trustedOrigin = new URL(process.env.APP_URL).origin;
          return res.redirect(301, `${trustedOrigin}${req.originalUrl}`);
        } catch (e) {}
      }
      const rawHost = String(req.headers.host || "");
      if (/^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost)) {
        return res.redirect(301, `https://${rawHost}${req.originalUrl}`);
      }
      return res.status(400).send("Invalid Host Header");
    }
    next();
  });
}

connectDB();
app.use(async (req, res, next) => {
  try {
    await connectDB();
  } catch (e) {}
  next();
});

app.use(express.urlencoded({ extended: true, limit: "100kb" }));
app.use(express.json({ limit: "100kb" }));
app.use(hpp());
app.use(mongoSanitize);

app.use(express.static(path.join(__dirname, "public")));

let sessionStore = undefined;
if (process.env.MONGO_URI) {
  try {
    sessionStore = MongoStore.create({
      mongoUrl: process.env.MONGO_URI,
      collectionName: "sessions",
      ttl: 60 * 60 * 24 * 7
    });
  } catch (err) {
    console.error("MongoStore session initialization failed:", err.message);
  }
}

const sessionMiddleware = session({
  name: "nptel.sid",
  secret: sessionSecret,
  resave: false,
  saveUninitialized: false,
  ...(sessionStore ? { store: sessionStore } : {}),
  cookie: {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
});

app.use(sessionMiddleware);
app.use(flash());

app.use(passport.initialize());
app.use(passport.session());

<<<<<<< Updated upstream
// Attach requestId and automated admin/denial audit logging
app.use(securityLogger.requestMiddleware);

// Anti-CSRF Token Middleware (Session-bound)
=======
app.use(securityLogger.requestMiddleware);
>>>>>>> Stashed changes
app.use(csrfMiddleware);

app.use((req, res, next) => {
  res.locals.user = req.user || null;
  res.locals.success = req.flash("success");
  res.locals.error = req.flash("error");
  next();
});

app.use(lastActive);

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use("/auth", authRoutes);
app.use(studentRoutes);
app.use(adminRoutes);
app.use(contactRoutes);

app.get("/", (req, res) => {
  if (req.user) {
    return res.redirect("/dashboard");
  }
  res.render("home");
});

app.get("/login", (req, res) => {
  if (req.user) {
    return res.redirect("/dashboard");
  }
  res.redirect("/auth/login");
});

app.use((req, res) => {
  res.status(404).render("404");
});

app.use((err, req, res, next) => {
  console.error("Global Application Error:", err.stack || err.message || err);
  if (res.headersSent) {
    return next(err);
  }
  if (req.xhr || (req.headers.accept && req.headers.accept.includes("json"))) {
    return res.status(err.status || 500).json({
      error: isProd ? "An unexpected error occurred. Please try again later." : (err.message || "Internal Server Error")
    });
  }
  res.status(err.status || 500).render("404");
});

/* ================= HARDENED SOCKET.IO ================= */
const server = http.createServer(app);

const socketOrigin = process.env.APP_URL
  ? process.env.APP_URL
  : isProd
  ? false
  : ["http://localhost:3000", "http://127.0.0.1:3000"];

const io = new Server(server, {
  cors: {
    origin: socketOrigin,
    methods: ["GET", "POST"],
    credentials: true
  },
<<<<<<< Updated upstream
  maxHttpBufferSize: 1e4 // 10KB payload limit to mitigate memory DoS
});

// Share Express session with Socket.IO handshake
io.engine.use(sessionMiddleware);

// Enforce authenticated Passport session on all Socket.IO connections
=======
  maxHttpBufferSize: 1e4
});

io.engine.use(sessionMiddleware);

>>>>>>> Stashed changes
io.use(async (socket, next) => {
  try {
    const sess = socket.request.session;
    const userId = sess?.passport?.user;

    if (!userId) {
      securityLogger.logSecurityEvent("SOCKET_UNAUTHENTICATED_REJECTED", {
        level: "warn",
        ip: socket.handshake.address,
        reason: "No authenticated session on Socket.IO handshake"
      });
      return next(new Error("Unauthorized: Authentication required"));
    }

    let user = null;
    if (mongoose.connection.readyState === 1) {
      user = await User.findById(userId).select("-password").lean();
    } else if (sess.passport?.userObj) {
<<<<<<< Updated upstream
      // Test/offline fallback when passport session holds verified user object
=======
>>>>>>> Stashed changes
      user = sess.passport.userObj;
    }

    if (!user) {
      securityLogger.logSecurityEvent("SOCKET_INVALID_USER_REJECTED", {
        level: "warn",
        ip: socket.handshake.address,
        reason: "Session user not found"
      });
      return next(new Error("Unauthorized: Invalid user session"));
    }

    socket.user = user;
    next();
  } catch (err) {
    next(new Error("Unauthorized"));
  }
});

app.set("io", io);

let onlineUsers = 0;

io.on("connection", (socket) => {
  onlineUsers++;

<<<<<<< Updated upstream
  // Only verified administrators receive live user telemetry broadcasts
=======
>>>>>>> Stashed changes
  if (socket.user && socket.user.role === "admin") {
    socket.join("admins");
  }

  io.to("admins").emit("liveUsers", onlineUsers);

<<<<<<< Updated upstream
  // Reject any client-emitted custom events (server-to-admin broadcast only)
=======
>>>>>>> Stashed changes
  socket.onAny((eventName) => {
    securityLogger.logSecurityEvent("SOCKET_UNAUTHORIZED_CLIENT_EVENT", {
      level: "warn",
      userId: socket.user?._id ? String(socket.user._id) : null,
      email: socket.user?.email || null,
      role: socket.user?.role || null,
      ip: socket.handshake.address,
      reason: `Rejected client Socket.IO event: ${String(eventName).slice(0, 64)}`
    });
    socket.emit("error", { error: "Unauthorized Socket.IO event" });
  });

  socket.on("disconnect", () => {
    if (onlineUsers > 0) onlineUsers--;
    io.to("admins").emit("liveUsers", onlineUsers);
  });
});

const PORT = process.env.PORT || 3000;

if (require.main === module && !process.env.VERCEL) {
  server.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });
}

app.server = server;
app.io = io;
module.exports = app;
