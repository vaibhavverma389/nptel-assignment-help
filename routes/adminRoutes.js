const express = require("express");
const path = require("path");
const multer = require("multer");
const router = express.Router();

const imagekit = require("../utils/imagekit");

// Import models individually
const User = require("../models/User");
const Answer = require("../models/Answer");
const Subject = require("../models/Subject");
const WeekMaterial = require("../models/WeekMaterial");
const ContactMessage = require("../models/ContactMessage");
const Note = require("../models/Note");
const ActivityLog = require("../models/ActivityLog");

const isAdmin = require("../middlewares/isAdmin");
const csrfMiddleware = require("../middlewares/csrf");
const asyncHandler = require("../utils/asyncHandler");
const exportExcel = require("../utils/exportExcel");
const { validateMagicBytes } = require("../utils/securityHelpers");
const { logSecurityEvent } = require("../utils/securityLogger");

// Validate MongoDB ObjectId params across all admin routes
router.param("id", (req, res, next, id) => {
  if (!/^[0-9a-fA-F]{24}$/.test(id)) {
    return res.status(400).send("Invalid ID format");
  }
  next();
});

// Secure Multer configuration for Admin study materials (25MB limit, PDF only)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB max
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const allowedTypes = ["application/pdf"];
    if (allowedTypes.includes(file.mimetype) && ext === ".pdf") {
      cb(null, true);
    } else {
      cb(new Error("Invalid file type. Only PDF documents are allowed."));
    }
  }
});

// Multer error handling wrapper for admin uploads
const handleAdminUpload = (req, res, next) => {
  upload.single("pdf")(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).send("File size exceeds 25MB limit.");
      }
      return res.status(400).send(err.message);
    } else if (err) {
      return res.status(400).send(err.message);
    }
    next();
  });
};

// ================= CONSTANTS & HELPERS =================

// Helper: Escape special regex characters to prevent ReDoS injection
function escapeRegex(text) {
  return text.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

const DATE_RANGES = {
  LAST_24_HOURS: () => new Date(Date.now() - 24 * 60 * 60 * 1000),
  LAST_7_DAYS: () => {
    const date = new Date();
    date.setDate(date.getDate() - 7);
    return date;
  },
  TODAY: () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return today;
  }
};


// Helper: Get dashboard statistics
const getDashboardStats = async () => {
  const last24Hours = DATE_RANGES.LAST_24_HOURS();

  return Promise.all([
    User.countDocuments(),
    Answer.countDocuments(),
    ActivityLog.countDocuments({ timestamp: { $gte: last24Hours } }),
    User.countDocuments({ date: { $gte: last24Hours } })
  ]);
};

// ================= DASHBOARD =================

router.get(
  "/admin",
  isAdmin,
  asyncHandler(async (req, res) => {
    const [
      usersCount,
      answersCount,
      logsLast24h,
      newUsersLast24h
    ] = await getDashboardStats();

    res.render("admin/dashboard", {
      usersCount,
      answersCount,
      logsLast24h,
      newUsersLast24h
    });
  })
);

// ================= MATERIALS =================

router.get(
  "/admin/materials",
  isAdmin,
  asyncHandler(async (req, res) => {
    const [subjects, materials] = await Promise.all([
      Subject.find().sort({ name: 1 }).lean(),
      WeekMaterial.find()
        .sort({ subject: 1, week: 1 })
        .lean()
    ]);

    res.render("admin/materials", { subjects, materials });
  })
);

router.post(
  "/admin/materials",
  isAdmin,
  handleAdminUpload,
  csrfMiddleware.verifyToken,
  asyncHandler(async (req, res) => {
    const { subject, week, type } = req.body;

    if (!req.file) {
      return res.status(400).redirect("/admin/materials");
    }

    // Validate required fields
    if (!subject || !type) {
      return res.status(400).send("Subject and type are required");
    }

    if (type === "assignment" && !week) {
      return res.status(400).send("Week is required for assignments");
    }

    if (!validateMagicBytes(req.file.buffer, req.file.originalname)) {
      logSecurityEvent("ADMIN_UPLOAD_MAGIC_BYTES_REJECTED", {
        req,
        level: "warn",
        statusCode: 400,
        reason: "Admin upload content did not match PDF magic bytes"
      });
      return res.status(400).send("Invalid file content. Only valid PDF documents are allowed.");
    }

    try {
      // Create a unique sanitized file name
      const safeSubject = subject.replace(/[^a-zA-Z0-9_-]/g, "_");
      const filePrefix = type === "assignment" 
        ? `${safeSubject}-week${week}` 
        : `${safeSubject}-material-${Date.now()}`;
      const sanitizedOriginalName = req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");

      // Upload to ImageKit
      const result = await imagekit.upload({
        file: req.file.buffer,
        fileName: `${filePrefix}.pdf`,
        folder: "study-material"
      });

      // Save in database
      if (type === "assignment") {
        await WeekMaterial.findOneAndUpdate(
          { subject, week: Number(week), type },
          {
            subject,
            week: Number(week),
            type,
            fileUrl: result.url,
            fileName: sanitizedOriginalName
          },
          { upsert: true, new: true }
        );
      } else {
        await WeekMaterial.create({
          subject,
          type,
          fileUrl: result.url,
          fileName: sanitizedOriginalName
        });
      }

      req.flash("success", "Material uploaded successfully");
      res.redirect("/admin/materials?success=Material uploaded successfully");
    } catch (error) {
      console.error("Upload error:", error);
      res.status(500).send("Error uploading material");
    }
  })
);

router.post(
  "/admin/materials/delete/:id",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).send("Invalid material ID");
    }

    await WeekMaterial.findByIdAndDelete(id);

    req.flash("success", "Material deleted successfully");
    res.redirect("/admin/materials?success=Material deleted successfully");
  })
);

// ================= SUBJECTS =================

router.get(
  "/admin/subjects",
  isAdmin,
  asyncHandler(async (req, res) => {
    const subjects = await Subject.find().sort({ name: 1 }).lean();
    res.render("admin/subjects", { subjects });
  })
);

router.post(
  "/admin/subjects",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { name } = req.body;

    if (!name || name.trim() === "") {
      return res.status(400).redirect("/admin/subjects");
    }

    await Subject.create({ name: name.trim() });

    res.redirect("/admin/subjects?success=Subject added");
  })
);

router.post(
  "/admin/subjects/delete/:id",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    // Validate ObjectId
    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).send("Invalid subject ID");
    }

    await Subject.findByIdAndDelete(id);

    res.redirect("/admin/subjects?success=Subject deleted");
  })
);

router.post(
  "/admin/subjects/edit/:id",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    const { name } = req.body;

    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).send("Invalid subject ID");
    }

    if (!name || name.trim() === "") {
      return res.status(400).redirect("/admin/subjects?error=Subject name cannot be empty");
    }

    const newName = name.trim();
    const subject = await Subject.findById(id);
    if (!subject) {
      return res.status(404).send("Subject not found");
    }

    const oldName = subject.name;
    
    // Update subject name
    subject.name = newName;
    await subject.save();

    // Cascading updates
    if (oldName !== newName) {
      await Promise.all([
        Answer.updateMany({ course: oldName }, { course: newName }),
        WeekMaterial.updateMany({ subject: oldName }, { subject: newName }),
        Note.updateMany({ subject: oldName }, { subject: newName })
      ]);
    }

    res.redirect("/admin/subjects?success=Subject updated successfully");
  })
);

// ================= ANSWERS =================

router.get(
  "/admin/answers",
  isAdmin,
  asyncHandler(async (req, res) => {
    const answers = await Answer.find()
      .sort({ course: 1, week: 1, question: 1 })
      .lean();

    res.render("admin/answers", { answers });
  })
);

router.post(
  "/admin/answers/delete/:id",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;

    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).send("Invalid answer ID");
    }

    await Answer.findByIdAndDelete(id);

    res.redirect("/admin/answers?success=Answer deleted");
  })
);

// ================= USERS =================

router.get(
  "/admin/users",
  isAdmin,
  asyncHandler(async (req, res) => {
    const users = await User.find().select("-password").lean();
    res.render("admin/users", { users });
  })
);

router.get(
  "/admin/export/users",
  isAdmin,
  asyncHandler(async (req, res) => {
    const users = await User.find().select("-password").sort({ date: -1 }).lean();

    const rows = users.map((u, i) => ({
      sn: i + 1,
      name: u.name || "Student",
      email: u.email || "",
      role: u.role || "student",
      streak: u.streak || 0,
      joinedAt: u.date ? new Date(u.date).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "",
      lastActive: u.lastActive ? new Date(u.lastActive).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""
    }));

    const columns = [
      { header: "S.N.", key: "sn", width: 8 },
      { header: "Name", key: "name", width: 24 },
      { header: "Email", key: "email", width: 30 },
      { header: "Role", key: "role", width: 12 },
      { header: "Streak (Days)", key: "streak", width: 14 },
      { header: "Joined Date (IST)", key: "joinedAt", width: 22 },
      { header: "Last Active (IST)", key: "lastActive", width: 22 }
    ];

    await exportExcel(res, "Registered Users", columns, rows, "users_registry.xlsx");
  })
);

// ================= CONTACT MESSAGES =================

router.get(
  "/admin/contact-messages",
  isAdmin,
  asyncHandler(async (req, res) => {
    const messages = await ContactMessage.find()
      .sort({ createdAt: -1 })
      .lean();

    res.render("admin/contactMessages", { messages });
  })
);

// ================= ACTIVITY LOGS =================

router.get(
  "/admin/activity-logs",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { email, activityType, subject, from, to } = req.query;
    const filter = {};

    if (email && email.trim()) {
      const safeQuery = escapeRegex(email.trim());
      filter.$or = [
        { email: { $regex: safeQuery, $options: "i" } },
        { userName: { $regex: safeQuery, $options: "i" } }
      ];
    }
    if (activityType) {
      filter.activityType = activityType;
    }
    if (subject) {
      filter.subject = subject;
    }
    if (from || to) {
      filter.timestamp = {};
      if (from) {
        const fromDate = new Date(from);
        if (!isNaN(fromDate.getTime())) {
          fromDate.setHours(0, 0, 0, 0);
          filter.timestamp.$gte = fromDate;
        }
      }
      if (to) {
        const toDate = new Date(to);
        if (!isNaN(toDate.getTime())) {
          toDate.setHours(23, 59, 59, 999);
          filter.timestamp.$lte = toDate;
        }
      }
    }

    const [logs, subjects] = await Promise.all([
      ActivityLog.find(filter).sort({ timestamp: -1 }).limit(1000).lean(),
      Subject.find().sort({ name: 1 }).lean()
    ]);

    res.render("admin/activityLogs", {
      logs,
      subjects,
      filter: {
        email: email || "",
        activityType: activityType || "",
        subject: subject || "",
        from: from || "",
        to: to || ""
      }
    });
  })
);

router.get(
  "/admin/export/activity-logs",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { email, activityType, subject, from, to } = req.query;
    const filter = {};

    if (email && email.trim()) {
      const safeQuery = escapeRegex(email.trim());
      filter.$or = [
        { email: { $regex: safeQuery, $options: "i" } },
        { userName: { $regex: safeQuery, $options: "i" } }
      ];
    }

    if (activityType) {
      filter.activityType = activityType;
    }
    if (subject) {
      filter.subject = subject;
    }
    if (from || to) {
      filter.timestamp = {};
      if (from) {
        const fromDate = new Date(from);
        if (!isNaN(fromDate.getTime())) {
          fromDate.setHours(0, 0, 0, 0);
          filter.timestamp.$gte = fromDate;
        }
      }
      if (to) {
        const toDate = new Date(to);
        if (!isNaN(toDate.getTime())) {
          toDate.setHours(23, 59, 59, 999);
          filter.timestamp.$lte = toDate;
        }
      }
    }

    const logs = await ActivityLog.find(filter).sort({ timestamp: -1 }).lean();

    const rows = logs.map((v, i) => ({
      sn: i + 1,
      userName: v.userName || "N/A",
      email: v.email || "N/A",
      activityType: v.activityType === "upload"
        ? "Upload"
        : v.activityType === "download"
          ? "Download"
          : v.activityType === "approve_note"
            ? "Approve Note"
            : v.activityType === "reject_note"
              ? "Reject Note"
              : v.activityType === "delete_note"
                ? "Delete Note"
                : v.activityType,
      itemType: v.itemType,
      title: v.title,
      fileName: v.fileName,
      subject: v.subject,
      timestamp: v.timestamp
        ? new Date(v.timestamp).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
        : ""
    }));

    const columns = [
      { header: "S.N.", key: "sn", width: 8 },
      { header: "Student Name", key: "userName", width: 22 },
      { header: "Email", key: "email", width: 28 },
      { header: "Action", key: "activityType", width: 14 },
      { header: "Type", key: "itemType", width: 16 },
      { header: "Title/Resource", key: "title", width: 30 },
      { header: "File Name", key: "fileName", width: 30 },
      { header: "Subject", key: "subject", width: 18 },
      { header: "Timestamp", key: "timestamp", width: 22 }
    ];

    await exportExcel(res, "Student Activity Logs", columns, rows, "student_activity_logs.xlsx");
  })
);

// ================= STUDENT NOTES MANAGEMENT =================

router.get(
  "/admin/notes",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { status = "", subject = "" } = req.query;
    
    const filter = {};
    if (status) {
      filter.status = status;
    }
    if (subject) {
      filter.subject = subject;
    }

    const [notes, subjects, stats] = await Promise.all([
      Note.find(filter).sort({ createdAt: -1 }).lean(),
      Subject.find().sort({ name: 1 }).lean(),
      Promise.all([
        Note.countDocuments(),
        Note.countDocuments({ status: "pending" }),
        Note.countDocuments({ status: "approved" }),
        Note.countDocuments({ status: "rejected" })
      ])
    ]);

    res.render("admin/notes", {
      notes,
      subjects,
      selectedStatus: status,
      selectedSubject: subject,
      stats: {
        total: stats[0],
        pending: stats[1],
        approved: stats[2],
        rejected: stats[3]
      }
    });
  })
);

router.post(
  "/admin/notes/approve/:id",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).send("Invalid note ID");
    }

    const note = await Note.findById(id);
    if (!note) {
      return res.status(404).send("Note not found");
    }

    note.status = "approved";
    await note.save();

    await ActivityLog.create({
      userId: req.user ? req.user._id : null,
      email: req.user ? req.user.email : "admin",
      userName: req.user ? req.user.name : "Admin",
      activityType: "approve_note",
      itemType: "Note",
      itemId: note._id,
      title: `Approved note: ${note.title}`,
      fileName: note.fileName || "Text Note (No File)",
      subject: note.subject,
      timestamp: new Date()
    });

    res.redirect("/admin/notes?success=Note approved successfully");
  })
);

router.post(
  "/admin/notes/reject/:id",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).send("Invalid note ID");
    }

    const note = await Note.findById(id);
    if (!note) {
      return res.status(404).send("Note not found");
    }

    note.status = "rejected";
    await note.save();

    await ActivityLog.create({
      userId: req.user ? req.user._id : null,
      email: req.user ? req.user.email : "admin",
      userName: req.user ? req.user.name : "Admin",
      activityType: "reject_note",
      itemType: "Note",
      itemId: note._id,
      title: `Rejected note: ${note.title}`,
      fileName: note.fileName || "Text Note (No File)",
      subject: note.subject,
      timestamp: new Date()
    });

    res.redirect("/admin/notes?success=Note rejected successfully");
  })
);

router.post(
  "/admin/notes/delete/:id",
  isAdmin,
  asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!id.match(/^[0-9a-fA-F]{24}$/)) {
      return res.status(400).send("Invalid note ID");
    }

    const note = await Note.findById(id);
    if (!note) {
      return res.status(404).send("Note not found");
    }

    await Note.deleteOne({ _id: id });

    await ActivityLog.create({
      userId: req.user ? req.user._id : null,
      email: req.user ? req.user.email : "admin",
      userName: req.user ? req.user.name : "Admin",
      activityType: "delete_note",
      itemType: "Note",
      itemId: note._id,
      title: `Deleted note: ${note.title}`,
      fileName: note.fileName || "Text Note (No File)",
      subject: note.subject,
      timestamp: new Date()
    });

    res.redirect("/admin/notes?success=Note deleted successfully");
  })
);

module.exports = router;