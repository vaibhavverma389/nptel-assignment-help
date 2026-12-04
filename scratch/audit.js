const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");
const ejs = require("ejs");

function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir)) {
    if (f === "node_modules" || f === ".git" || f === "scratch") continue;
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const allFiles = walk(".");
const jsFiles = allFiles.filter(f => f.endsWith(".js"));
const ejsFiles = allFiles.filter(f => f.endsWith(".ejs"));

console.log("=== 1. JS SYNTAX CHECK ===");
let jsFailures = 0;
for (const f of jsFiles) {
  try {
    execSync(`node -c "${f}"`, { stdio: "pipe" });
  } catch (err) {
    jsFailures++;
    console.error("JS FAIL:", f, err.stderr.toString());
  }
}
console.log(`Checked ${jsFiles.length} JS files, failures: ${jsFailures}`);

console.log("\n=== 2. EJS COMPILE CHECK ===");
let ejsFailures = 0;
for (const f of ejsFiles) {
  try {
    ejs.compile(fs.readFileSync(f, "utf8"), { filename: f });
  } catch (err) {
    ejsFailures++;
    console.error("EJS FAIL:", f, err.message);
  }
}
console.log(`Checked ${ejsFiles.length} EJS files, failures: ${ejsFailures}`);

console.log("\n=== 3. CSRF & FORM CHECK ===");
for (const f of ejsFiles) {
  const txt = fs.readFileSync(f, "utf8");
  const formRegex = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m;
  while ((m = formRegex.exec(txt)) !== null) {
    const attrs = m[1];
    const body = m[2];
    if (/method=["']post["']/i.test(attrs)) {
      const hasHiddenCsrf = body.includes("_csrf");
      const hasQueryCsrf = /action=["'][^"']*_csrf=/i.test(attrs);
      if (!hasHiddenCsrf && !hasQueryCsrf) {
        console.log("MISSING CSRF:", f, attrs.trim());
      }
      if (/enctype=["']multipart\/form-data["']/i.test(attrs) && !hasQueryCsrf) {
        console.log("MULTIPART FORM WITHOUT QUERY _csrf (req.body not parsed before csrfMiddleware!):", f, attrs.trim());
      }
    }
  }
}

console.log("\n=== 4. INTERNAL LINKS & ACTIONS ===");
for (const f of ejsFiles) {
  const txt = fs.readFileSync(f, "utf8");
  const links = [...txt.matchAll(/(?:href|action)=["']([^"'#][^"']*)["']/gi)].map(x => x[1]);
  const internal = [...new Set(links)].filter(l => !l.startsWith("http") && !l.startsWith("mailto:") && !l.startsWith("<%="));
  if (internal.length) {
    console.log(f + ":\n  " + internal.join("\n  "));
  }
}
