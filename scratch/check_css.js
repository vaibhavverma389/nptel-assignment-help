const fs = require("fs");
const path = require("path");
const css = fs.readFileSync("public/css/app.css", "utf8");
function walk(d, out=[]) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p, out);
    else if (f.endsWith(".ejs")) out.push(p);
  }
  return out;
}
const used = new Set();
for (const v of walk("views")) {
  const txt = fs.readFileSync(v, "utf8");
  for (const m of txt.matchAll(/class=["']([^"']+)["']/g)) {
    for (const c of m[1].split(/\s+/)) {
      if (!c || c.startsWith("<") || c.startsWith("fa-") || c === "active") continue;
      used.add(c);
    }
  }
}
const missing = [...used].filter(c => !css.includes("." + c));
console.log("Classes in EJS not in app.css:", missing);
