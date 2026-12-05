const express = require("express");
const router = express.Router();
const path = require("path");
const multer = require("multer");
const mongoose = require("mongoose");
const imagekit = require("../utils/imagekit");

const Answer = require("../models/Answer");
const Subject = require("../models/Subject");
const WeekMaterial = require("../models/WeekMaterial");
const Note = require("../models/Note");
const ActivityLog = require("../models/ActivityLog");
const isAuth = require("../middlewares/auth");
const csrfMiddleware = require("../middlewares/csrf");
const { uploadLimiter } = require("../middlewares/rateLimiter");
const { getSafeReferrer, isSafeHttpsUrl, validateMagicBytes } = require("../utils/securityHelpers");
const { logSecurityEvent } = require("../utils/securityLogger");

const ALLOWED_OPTIONS = new Set(["A", "B", "C", "D", "True", "False"]);

const DEFAULT_SUBJECTS = [
  { name: "Deep Learning (IIT Madras)" },
  { name: "Cloud Computing (IIT Kharagpur)" },
  { name: "Data Science for Engineers" },
  { name: "Programming in Java (IIT Kharagpur)" },
  { name: "Joy of Computing using Python" }
];

const SAMPLE_NOTES = [
  {
    _id: "660000000000000000000001",
    title: "Deep Neural Networks: Backpropagation & Optimization Math",
    description: "Comprehensive handwritten summary covering Gradient Descent variants (SGD, Adam, RMSProp) and activation functions with derivations.",
    subject: "Deep Learning (IIT Madras)",
    user: "Aarav Sharma",
    email: "student@sample.edu",
    fileName: "DNN_Backprop_Optimization_Guide.pdf",
    fileUrl: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
    status: "approved",
    viewsCount: 128,
    createdAt: new Date("2026-10-15T10:00:00Z")
  },
  {
    _id: "660000000000000000000002",
    title: "Cloud Virtualization, Hypervisors & Container Orchestration",
    description: "Detailed notes on Type-1 vs Type-2 hypervisors, Docker container architecture, Kubernetes Pods, and AWS EC2 virtualization primitives.",
    subject: "Cloud Computing (IIT Kharagpur)",
    user: "Priya Nair",
    email: "priya@sample.edu",
    fileName: "Cloud_Virtualization_K8s_Notes.pdf",
    fileUrl: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
    status: "approved",
    viewsCount: 94,
    createdAt: new Date("2026-10-18T10:00:00Z")
  },
  {
    _id: "660000000000000000000003",
    title: "Probability Distributions, Hypothesis Testing & ANOVA Formula Sheet",
    description: "Quick revision formula sheet for Normal, Binomial, Poisson distributions, p-value calculations, and Chi-Square test statistics.",
    subject: "Data Science for Engineers",
    user: "Rohan Verma",
    email: "rohan@sample.edu",
    fileName: "DataScience_Probability_ANOVA_Sheet.pdf",
    fileUrl: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
    status: "approved",
    viewsCount: 152,
    createdAt: new Date("2026-10-20T10:00:00Z")
  }
];

// Validate MongoDB ObjectId params across all student routes
router.param("id", (req, res, next, id) => {
  if (!/^[0-9a-fA-F]{24}$/.test(id)) {
    return res.status(400).render("404");
  }
  next();
});

// Secure Multer configuration with 10MB limit and MIME & extension validation
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB Max limit
  fileFilter: (req, file, cb) => {
    const allowedTypes = ["application/pdf", "image/jpeg", "image/png", "image/jpg"];
    const allowedExts = [".pdf", ".jpeg", ".jpg", ".png"];
    const ext = path.extname(file.originalname).toLowerCase();

    if (allowedTypes.includes(file.mimetype) && allowedExts.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only PDF, PNG, and JPEG files are allowed."));
    }
  }
});

// Multer error handling wrapper
const handleUpload = (req, res, next) => {
  upload.single("noteFile")(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        req.flash("error", "File size exceeds 10MB limit.");
        return res.redirect("/upload");
      }
      req.flash("error", err.message);
      return res.redirect("/upload");
    } else if (err) {
      req.flash("error", err.message);
      return res.redirect("/upload");
    }
    next();
  });
};

// Helper: Escape special regex characters to prevent ReDoS injection
function escapeRegex(text) {
  return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

// Constants
const WEEK_RANGE = { MIN: 1, MAX: 12 };
const MATERIAL_TYPES = {
  assi: "assignment",
  study: "material"
};

// Async handler
const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Validate week
const isValidWeek = (week) => {
  const weekNum = Number(week);
  return !isNaN(weekNum) && weekNum >= WEEK_RANGE.MIN && weekNum <= WEEK_RANGE.MAX;
};


/* ================= DASHBOARD ================= */
router.get("/dashboard", asyncHandler(async (req, res) => {
  const { course = "", week = null, demo } = req.query;
  const isDbReady = mongoose.connection.readyState === 1;
  const isDemo = demo === "true" || !isDbReady;
  const weekNum = week ? Number(week) : null;

  let subjects = [];
  let answers = [];
  let material = null;

  if (isDbReady) {
    try {
      subjects = await Subject.find().sort({ name: 1 }).lean();
      if (course && weekNum) {
        answers = await Answer.find({ course: String(course), week: weekNum })
          .select("question option -_id")
          .sort({ question: 1 })
          .lean();
        material = await WeekMaterial.findOne({
          subject: String(course),
          week: weekNum,
          type: "material"
        }).lean();
        if (material && !isSafeHttpsUrl(material.fileUrl)) {
          material = null;
        }
      }
    } catch (dbErr) {
      console.warn("Dashboard DB query fallback:", dbErr.message);
    }
  }

  // Study Insights & Stats
  let personalNotesCount = 0;
  let favoriteNotesCount = 0;
  let recentActivityCount = 0;
  let mostViewedSubject = "None yet";
  let streak = req.user ? (req.user.streak || 0) : 0;

  if (req.user && isDbReady) {
    try {
      personalNotesCount = await Note.countDocuments({ email: req.user.email });
      favoriteNotesCount = await Note.countDocuments({ email: req.user.email, isFavorite: true });

      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      recentActivityCount = await Note.countDocuments({
        email: req.user.email,
        lastAccessed: { $gte: sevenDaysAgo }
      });

      const logs = await ActivityLog.find({
        email: req.user.email,
        subject: { $exists: true, $ne: "" }
      }).select("subject").lean();

      if (logs.length > 0) {
        const subjectCounts = {};
        logs.forEach(log => {
          if (log.subject) {
            subjectCounts[log.subject] = (subjectCounts[log.subject] || 0) + 1;
          }
        });

        let maxCount = 0;
        for (const [subj, count] of Object.entries(subjectCounts)) {
          if (count > maxCount) {
            maxCount = count;
            mostViewedSubject = subj;
          }
        }
      }
    } catch (err) {
      console.error("Dashboard activity log query error:", err.message);
    }
  }

  // Demo Sample Data Fallback & Showcase
  let displayCourse = course;
  let displayWeek = weekNum;
  let displaySubjects = subjects;
  let displayAnswers = answers;
  let displayMaterial = material;
  let displayStreak = streak;
  let displayPersonal = personalNotesCount;
  let displayFavorites = favoriteNotesCount;
  let displayRecent = recentActivityCount;
  let displayMost = mostViewedSubject;

  if (isDemo) {
    if (displaySubjects.length === 0) {
      displaySubjects = DEFAULT_SUBJECTS;
    }
    if (!displayCourse) {
      displayCourse = displaySubjects[0].name;
      displayWeek = 3;
    }
    if (displayAnswers.length === 0) {
      displayAnswers = [
        { question: 1, option: "B" },
        { question: 2, option: "D" },
        { question: 3, option: "A" },
        { question: 4, option: "C" },
        { question: 5, option: "A" },
        { question: 6, option: "C" },
        { question: 7, option: "B" },
        { question: 8, option: "D" },
        { question: 9, option: "A" },
        { question: 10, option: "C" }
      ];
    }
    if (!displayMaterial) {
      displayMaterial = {
        subject: displayCourse,
        week: displayWeek || 3,
        type: "material",
        fileUrl: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
        fileName: `${displayCourse.replace(/\s+/g, "_")}_Week_${displayWeek || 3}_Guide.pdf`
      };
    }
    displayStreak = 14;
    displayPersonal = 8;
    displayFavorites = 12;
    displayRecent = 24;
    displayMost = displayCourse;
  }

  res.render("student/dashboard", {
    user: req.user,
    subjects: displaySubjects,
    course: displayCourse,
    week: displayWeek,
    answers: displayAnswers,
    material: displayMaterial,
    personalNotesCount: displayPersonal,
    favoriteNotesCount: displayFavorites,
    recentActivityCount: displayRecent,
    mostViewedSubject: displayMost,
    streak: displayStreak,
    isDemo
  });
}));

/* ================= PUBLIC PROJECT OVERVIEW ================= */
router.get("/overview", asyncHandler(async (req, res) => {
  let coursesCount = 0;
  let notesCount = 0;
  let answersCount = 0;

  if (mongoose.connection.readyState === 1) {
    try {
      [coursesCount, notesCount, answersCount] = await Promise.all([
        Subject.countDocuments(),
        Note.countDocuments({ status: "approved" }),
        Answer.countDocuments()
      ]);
    } catch (err) {
      console.warn("Overview DB query fallback:", err.message);
    }
  }

  res.render("overview", {
    stats: {
      coursesCount: coursesCount || 15,
      notesCount: notesCount || 52,
      answersCount: answersCount || 160
    }
  });
}));

/* ================= STUDY MATERIAL ================= */
router.get("/study-material", asyncHandler(async (req, res) => {
  const { subject = "" } = req.query;
  const isDbReady = mongoose.connection.readyState === 1;

  let subjects = [];
  let materials = [];

  if (isDbReady) {
    try {
      subjects = await Subject.find().sort({ name: 1 });
      if (subject) {
        materials = await WeekMaterial.find({ subject, type: "material" }).sort({ createdAt: -1 }).lean();
      }
    } catch (err) {
      console.warn("Study material DB query fallback:", err.message);
    }
  }

  if (subjects.length === 0) {
    subjects = DEFAULT_SUBJECTS;
  }

  res.render("study", { subject, subjects, materials });
}));

/* ================= STUDY VIEW ================= */
router.get("/study-view", asyncHandler(async (req, res) => {
  const { subject, week } = req.query;

  if (!subject) {
    return res.status(400).send("Subject is required");
  }

  let material = null;
  if (mongoose.connection.readyState === 1) {
    try {
      material = await WeekMaterial.findOne({
        subject,
        week,
        type: "material"
      }).lean();
    } catch (err) {
      console.warn("Study view DB query fallback:", err.message);
    }
  }

  if (!material || !isSafeHttpsUrl(material.fileUrl)) {
    return res.render("student/pdf-view", {
      material: null,
      secureUrl: "",
      week: week || 1,
      subject,
      type: "material"
    });
  }

  res.render("student/pdf-view", {
    material,
    secureUrl: material.fileUrl,
    week: week || 1,
    subject,
    type: "material"
  });
}));

/* ================= SHORT PDF ROUTE ================= */
router.get("/pdf/:type/:week", asyncHandler(async (req, res) => {
  const { type, week } = req.params;
  const { subject } = req.query;

  if (!subject) {
    return res.status(400).send("Subject is required");
  }
  if (!["assi", "study"].includes(type) || !isValidWeek(week)) {
    return res.status(400).send("Invalid URL");
  }

  const materialType = MATERIAL_TYPES[type];
  let material = null;

  if (mongoose.connection.readyState === 1) {
    try {
      material = await WeekMaterial.findOne({
        subject,
        week: Number(week),
        type: materialType
      }).lean();
    } catch (err) {
      console.warn("PDF route DB query fallback:", err.message);
    }
  }

  if (!material || !isSafeHttpsUrl(material.fileUrl)) {
    return res.status(404).render("student/pdf-view", {
      material: null,
      secureUrl: "",
      week,
      subject,
      type: materialType
    });
  }

  res.render("student/pdf-view", {
    material,
    secureUrl: material.fileUrl,
    week,
    subject,
    type: material.type
  });
}));

/* ================= SINGLE ANSWER SUBMIT (REDIRECT TO BULK) ================= */
router.get("/submit", (req, res) => {
  res.redirect("/submit-bulk");
});

router.post("/submit", isAuth, asyncHandler(async (req, res) => {
  const { course, week, question, option } = req.body;
  const qNum = Number(question);

  if (
    typeof course !== "string" ||
    !course.trim() ||
    !isValidWeek(week) ||
    !Number.isInteger(qNum) ||
    qNum < 1 ||
    qNum > 100 ||
    !ALLOWED_OPTIONS.has(String(option))
  ) {
    return res.status(400).send("Invalid Course, Week, Question, or Option");
  }

  if (mongoose.connection.readyState !== 1) {
    req.flash("error", "Database is currently unavailable in preview mode.");
    return res.redirect("/dashboard");
  }

  await Answer.create({
    course: course.trim().slice(0, 150),
    week: Number(week),
    question: qNum,
    option: String(option),
    user: req.user.name,
    email: req.user.email
  });

  logSecurityEvent("ANSWER_SUBMITTED", {
    req,
    statusCode: 302,
    meta: { course: course.trim(), week: Number(week), question: qNum }
  });

  res.redirect(`/dashboard?course=${encodeURIComponent(course)}&week=${Number(week)}`);
}));

/* ================= BULK ANSWER SUBMIT ================= */
router.get("/submit-bulk", asyncHandler(async (req, res) => {
  const isDbReady = mongoose.connection.readyState === 1;
  let subjects = [];
  const { course = "", week = 1 } = req.query;
  const selectedWeek = Number(week) || 1;

  let existingAnswers = [];

  if (isDbReady) {
    try {
      subjects = await Subject.find().sort({ name: 1 }).lean();
      if (course) {
        const userEmail = req.user ? req.user.email : "guest@student.portal";
        existingAnswers = await Answer.find({
          email: userEmail,
          course,
          week: selectedWeek
        }).sort({ question: 1 }).lean();
      }
    } catch (err) {
      console.warn("Submit-bulk DB query fallback:", err.message);
    }
  }

  if (subjects.length === 0) {
    subjects = DEFAULT_SUBJECTS;
  }

  res.render("student/submitBulk", {
    subjects,
    selectedCourse: course,
    selectedWeek,
    existingAnswers
  });
}));

router.post("/submit-bulk", isAuth, asyncHandler(async (req, res) => {
  let { course, week, questions, options } = req.body;

  if (typeof course !== "string" || !course.trim() || !week || !questions || !options) {
    return res.status(400).send("Invalid Data");
  }

  const weekNum = Number(week);

  if (!isValidWeek(weekNum)) {
    return res.status(400).send("Invalid Week");
  }

  if (mongoose.connection.readyState !== 1) {
    req.flash("error", "Database is currently unavailable in preview mode.");
    return res.redirect("/submit-bulk");
  }

  const userEmail = req.user.email;
  const userName = req.user.name;

  const questionsArray = Array.isArray(questions) ? questions : [questions];
  const optionsArray = Array.isArray(options) ? options : [options];

  if (questionsArray.length !== optionsArray.length || questionsArray.length > 100) {
    return res.status(400).send("Invalid question/option count");
  }

  const safeCourse = course.trim().slice(0, 150);
  const answerDocs = [];
  for (let i = 0; i < questionsArray.length; i++) {
    const qNum = Number(questionsArray[i]);
    const opt = String(optionsArray[i]);
    if (!Number.isInteger(qNum) || qNum < 1 || qNum > 100 || !ALLOWED_OPTIONS.has(opt)) {
      return res.status(400).send("Invalid question number or option value");
    }
    answerDocs.push({
      email: userEmail,
      user: userName,
      course: safeCourse,
      week: weekNum,
      question: qNum,
      option: opt
    });
  }

  await Answer.deleteMany({
    email: userEmail,
    course: safeCourse,
    week: weekNum
  });

  await Answer.insertMany(answerDocs);

  logSecurityEvent("BULK_ANSWER_SUBMITTED", {
    req,
    statusCode: 302,
    meta: { course: safeCourse, week: weekNum, count: answerDocs.length }
  });

  res.redirect(`/submit-bulk?course=${encodeURIComponent(safeCourse)}&week=${weekNum}`);
}));

/* ================= NOTES MANAGEMENT ================= */

// List notes (All Students + Subject Filter + Admin Materials)
router.get("/notes", asyncHandler(async (req, res) => {
  const { subject = "" } = req.query;
  const isDbReady = mongoose.connection.readyState === 1;

  let subjects = [];
  let notes = [];
  let adminMaterials = [];

  if (isDbReady) {
    try {
      subjects = await Subject.find().sort({ name: 1 }).lean();

      const query = {};
      if (subject) {
        query.subject = subject;
      }

      if (!req.user) {
        query.status = "approved";
      } else if (req.user.role !== "admin") {
        query.$or = [
          { status: "approved" },
          { email: req.user.email }
        ];
      }

      const noteQuery = Note.find(query).sort({ createdAt: -1 });
      if (!req.user) {
        noteQuery.select("-email");
      }

      [notes, adminMaterials] = await Promise.all([
        noteQuery.lean(),
        subject ? WeekMaterial.find({ subject: String(subject), type: "material" }).sort({ createdAt: -1 }).lean() : []
      ]);
    } catch (dbErr) {
      console.warn("Notes DB query fallback:", dbErr.message);
    }
  }

  // Graceful fallback sample notes for cold-start / preview
  if (subjects.length === 0) {
    subjects = DEFAULT_SUBJECTS;
  }
  if (notes.length === 0 && (!isDbReady || !subject)) {
    notes = subject ? SAMPLE_NOTES.filter(n => n.subject === subject) : SAMPLE_NOTES;
  }

  res.render("student/notes", {
    notes,
    subjects,
    selectedSubject: subject,
    adminMaterials
  });
}));

// Render Upload note page
router.get("/upload", asyncHandler(async (req, res) => {
  let subjects = [];
  if (mongoose.connection.readyState === 1) {
    try {
      subjects = await Subject.find().sort({ name: 1 }).lean();
    } catch (err) {
      console.warn("Upload GET DB fallback:", err.message);
    }
  }
  if (subjects.length === 0) subjects = DEFAULT_SUBJECTS;
  res.render("student/upload", { subjects });
}));

// Handle note upload (file/text)
router.post("/upload", isAuth, uploadLimiter, handleUpload, csrfMiddleware.verifyToken, asyncHandler(async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    req.flash("error", "Database is currently unavailable in preview mode. Please configure MONGO_URI to save uploads.");
    return res.redirect("/upload");
  }
  const { title, description, subject } = req.body;

  if (typeof title !== "string" || typeof subject !== "string" || !title.trim() || !subject.trim()) {
    req.flash("error", "Title and subject are required");
    return res.redirect("/upload");
  }

  let fileUrl = null;
  let fileName = null;

  if (req.file) {
    if (!validateMagicBytes(req.file.buffer, req.file.originalname)) {
      logSecurityEvent("UPLOAD_MAGIC_BYTES_REJECTED", {
        req,
        level: "warn",
        statusCode: 400,
        reason: "Uploaded file content did not match allowed PDF/PNG/JPEG signature"
      });
      req.flash("error", "Invalid file content. Uploaded file signature does not match PDF, PNG, or JPEG.");
      return res.redirect("/upload");
    }

    try {
      const sanitizedOriginalName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      const safeUserName = (req.user ? req.user.name : "student").replace(/[^a-zA-Z0-9_-]/g, "_");
      const result = await imagekit.upload({
        file: req.file.buffer,
        fileName: `${safeUserName}-note-${Date.now()}-${sanitizedOriginalName}`,
        folder: "student-notes"
      });
      fileUrl = result.url;
      fileName = sanitizedOriginalName;
    } catch (error) {
      console.error("ImageKit upload error:", error);
      req.flash("error", "Error uploading file to storage. Please try again.");
      return res.redirect("/upload");
    }
  }

  const note = await Note.create({
    title: title.trim().slice(0, 200),
    description: typeof description === "string" ? description.trim().slice(0, 5000) : "",
    subject: subject.trim().slice(0, 150),
    fileUrl,
    fileName,
    email: req.user.email,
    user: req.user.name,
    status: "pending",
    lastAccessed: new Date()
  });

  // Log upload activity
  await ActivityLog.create({
    userId: req.user._id,
    email: req.user.email,
    userName: req.user.name,
    activityType: "upload",
    itemType: "Note",
    itemId: note._id,
    title: note.title,
    fileName: note.fileName || "Text Note (No File)",
    subject: note.subject,
    timestamp: new Date()
  });

  logSecurityEvent("NOTE_UPLOADED", {
    req,
    statusCode: 302,
    meta: { noteId: String(note._id), subject: note.subject }
  });

  res.redirect("/notes?success=Note added successfully and submitted for approval");
}));

// Toggle Favorite status
router.post("/notes/favorite/:id", isAuth, asyncHandler(async (req, res) => {
  const note = await Note.findOne({ _id: req.params.id, email: req.user.email });
  if (note) {
    note.isFavorite = !note.isFavorite;
    await note.save();
  }
  res.redirect(getSafeReferrer(req, "/notes"));
}));

// Favorite Notes list
router.get("/favorites", asyncHandler(async (req, res) => {
  if (!req.user || mongoose.connection.readyState !== 1) {
    return res.render("student/favorites", { notes: [] });
  }
  const notes = await Note.find({ email: req.user.email, isFavorite: true }).sort({ createdAt: -1 }).lean();
  res.render("student/favorites", { notes });
}));

// Recent Activity
router.get("/recent", asyncHandler(async (req, res) => {
  if (!req.user || mongoose.connection.readyState !== 1) {
    return res.render("student/recent", { notes: [] });
  }
  const notes = await Note.find({ email: req.user.email }).sort({ lastAccessed: -1 }).limit(12).lean();
  res.render("student/recent", { notes });
}));

// Search Notes
router.get("/search", asyncHandler(async (req, res) => {
  const { query = "" } = req.query;
  let notes = [];
  const trimmed = query.trim();

  if (trimmed) {
    if (mongoose.connection.readyState === 1) {
      try {
        const safeQuery = escapeRegex(trimmed);
        const statusQuery = {};
        if (!req.user) {
          statusQuery.status = "approved";
        } else if (req.user.role !== "admin") {
          statusQuery.$or = [
            { status: "approved" },
            { email: req.user.email }
          ];
        }

        const searchQuery = Note.find({
          $and: [
            statusQuery,
            {
              $or: [
                { title: { $regex: safeQuery, $options: "i" } },
                { description: { $regex: safeQuery, $options: "i" } },
                { subject: { $regex: safeQuery, $options: "i" } }
              ]
            }
          ]
        }).sort({ createdAt: -1 });
        if (!req.user) {
          searchQuery.select("-email");
        }
        notes = await searchQuery.lean();
      } catch (err) {
        console.warn("Search DB fallback:", err.message);
      }
    } else {
      const term = trimmed.toLowerCase();
      notes = SAMPLE_NOTES.filter(n =>
        n.title.toLowerCase().includes(term) ||
        n.description.toLowerCase().includes(term) ||
        n.subject.toLowerCase().includes(term)
      );
    }
  }
  res.render("student/search", { notes, query });
}));

// View Single Note (tracks access / downloads / views)
router.get("/notes/view/:id", asyncHandler(async (req, res) => {
  let note = null;
  const isDbReady = mongoose.connection.readyState === 1;

  if (isDbReady) {
    try {
      note = await Note.findById(req.params.id);
    } catch (err) {
      console.warn("Note view DB fallback:", err.message);
    }
  }

  if (!note) {
    const sample = SAMPLE_NOTES.find(n => n._id === req.params.id);
    if (!sample) {
      return res.status(404).render("404");
    }
    if (sample.fileUrl && sample.fileUrl.toLowerCase().endsWith(".pdf")) {
      return res.render("student/pdf-view", {
        material: sample,
        secureUrl: sample.fileUrl,
        week: "Study Note",
        subject: sample.subject,
        type: "Note"
      });
    }
    return res.render("student/note-view", { note: sample });
  }

  // Authorization Check: prevent guests/other students from viewing pending/rejected notes
  if (note.status !== "approved") {
    const isOwner = req.user && req.user.email === note.email;
    const isAdmin = req.user && req.user.role === "admin";
    if (!isOwner && !isAdmin) {
      logSecurityEvent("NOTE_UNAUTHORIZED_VIEW", {
        req,
        level: "warn",
        statusCode: 403,
        meta: { noteId: String(note._id) }
      });
      return res.status(403).send("Unauthorized access. This note is pending approval or has been rejected.");
    }
  }

  note.viewsCount += 1;
  note.lastAccessed = new Date();
  await note.save();

  if (note.fileUrl && isSafeHttpsUrl(note.fileUrl) && note.fileUrl.toLowerCase().endsWith(".pdf")) {
    return res.render("student/pdf-view", {
      material: note,
      secureUrl: note.fileUrl,
      week: "Study Note",
      subject: note.subject,
      type: "Note"
    });
  }

  const safeNote = note.toObject();
  if (!req.user) delete safeNote.email;
  if (safeNote.fileUrl && !isSafeHttpsUrl(safeNote.fileUrl)) safeNote.fileUrl = null;
  res.render("student/note-view", { note: safeNote });
}));

// Edit Note GET
router.get("/notes/edit/:id", asyncHandler(async (req, res) => {
  if (!req.user) {
    req.flash("error", "Please login to edit your notes.");
    return res.redirect("/auth/login");
  }

  const query = { _id: req.params.id };
  if (req.user.role !== 'admin') {
    query.email = req.user.email;
  }
  const note = await Note.findOne(query).lean();
  if (!note) {
    return res.status(404).render("404");
  }
  const subjects = await Subject.find().sort({ name: 1 }).lean();
  res.render("student/edit", { note, subjects });
}));

// Edit Note POST
router.post("/notes/edit/:id", asyncHandler(async (req, res) => {
  if (!req.user) {
    req.flash("error", "Please login to edit your notes.");
    return res.redirect("/auth/login");
  }

  const { title, description, subject } = req.body;
  if (!title || !String(title).trim() || !subject) {
    req.flash("error", "Title and subject are required.");
    return res.redirect(`/notes/edit/${req.params.id}`);
  }
  const query = { _id: req.params.id };
  if (req.user.role !== 'admin') {
    query.email = req.user.email;
  }
  const note = await Note.findOne(query);
  if (!note) {
    return res.status(404).render("404");
  }

  note.title = title.trim().slice(0, 200);
  note.description = typeof description === "string" ? description.trim().slice(0, 5000) : "";
  note.subject = String(subject).trim().slice(0, 150);
  note.lastAccessed = new Date();
  await note.save();

  logSecurityEvent("NOTE_EDITED", {
    req,
    statusCode: 302,
    meta: { noteId: String(note._id) }
  });

  res.redirect("/notes?success=Note updated successfully");
}));

// Delete Note POST
router.post("/notes/delete/:id", asyncHandler(async (req, res) => {
  if (!req.user) {
    req.flash("error", "Please login to delete your notes.");
    return res.redirect("/auth/login");
  }

  const query = { _id: req.params.id };
  if (req.user.role !== 'admin') {
    query.email = req.user.email;
  }

  const note = await Note.findOne(query);
  if (!note) {
    return res.redirect("/notes?error=Note not found or unauthorized");
  }

  await Note.deleteOne({ _id: note._id });

  await ActivityLog.create({
    userId: req.user ? req.user._id : null,
    email: req.user ? req.user.email : "student",
    userName: req.user ? req.user.name : "Student",
    activityType: "delete_note",
    itemType: "Note",
    itemId: note._id,
    title: note.title,
    fileName: note.fileName || "Text Note (No File)",
    subject: note.subject,
    timestamp: new Date()
  });

  res.redirect("/notes?success=Note deleted successfully");
}));

// Download Student Note
router.get("/notes/download/:id", asyncHandler(async (req, res) => {
  let note = null;
  if (mongoose.connection.readyState === 1) {
    try {
      note = await Note.findById(req.params.id);
    } catch (err) {
      console.warn("Note download DB fallback:", err.message);
    }
  }

  if (!note) {
    const sample = SAMPLE_NOTES.find(n => n._id === req.params.id);
    if (sample && sample.fileUrl) {
      return res.redirect(sample.fileUrl);
    }
    return res.status(404).send("File not found");
  }

  if (!note.fileUrl || !isSafeHttpsUrl(note.fileUrl)) {
    return res.status(404).send("File not found");
  }

  // Authorization Check: prevent guests/other students from downloading pending/rejected notes
  if (note.status !== "approved") {
    const isOwner = req.user && req.user.email === note.email;
    const isAdmin = req.user && req.user.role === "admin";
    if (!isOwner && !isAdmin) {
      logSecurityEvent("NOTE_UNAUTHORIZED_DOWNLOAD", {
        req,
        level: "warn",
        statusCode: 403,
        meta: { noteId: String(note._id) }
      });
      return res.status(403).send("Unauthorized access. This note is pending approval or has been rejected.");
    }
  }

  if (mongoose.connection.readyState === 1) {
    try {
      await ActivityLog.create({
        userId: req.user ? req.user._id : null,
        email: req.user ? req.user.email : "guest",
        userName: req.user ? req.user.name : "Guest",
        activityType: "download",
        itemType: "Note",
        itemId: note._id,
        title: note.title,
        fileName: note.fileName || "attachment",
        subject: note.subject,
        timestamp: new Date()
      });
    } catch (err) {}
  }

  res.redirect(note.fileUrl);
}));

// Download WeekMaterial (Admin PDF)
router.get("/materials/download/:id", asyncHandler(async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(404).send("File not found");
  }
  const material = await WeekMaterial.findById(req.params.id);
  if (!material || !material.fileUrl || !isSafeHttpsUrl(material.fileUrl)) {
    return res.status(404).send("File not found");
  }

  try {
    await ActivityLog.create({
      userId: req.user ? req.user._id : null,
      email: req.user ? req.user.email : "guest",
      userName: req.user ? req.user.name : "Guest",
      activityType: "download",
      itemType: "WeekMaterial",
      itemId: material._id,
      title: `Week ${material.week} ${material.type === "assignment" ? "Assignment" : "Study Material"}`,
      fileName: material.fileName || `${material.subject}-week${material.week}-${material.type}.pdf`,
      subject: material.subject,
      timestamp: new Date()
    });
  } catch (err) {}

  res.redirect(material.fileUrl);
}));

module.exports = router;
