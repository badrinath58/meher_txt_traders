// contract.test.js — every server call the website makes (api("/api/...")) must match a real route in the backend, with the right method.
// This catches mismatched addresses and methods between the website and the server, without running either.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const back = path.join(__dirname, ".."), front = path.join(back, "..", "meher-textile"), read = f => fs.readFileSync(f, "utf8");
const skip = !fs.existsSync(front) && "website folder not found next to the backend";

// ---- backend route table ----
const routes = [];                                                           // { method, segs }
const add = (method, full) => routes.push({ method: method.toUpperCase(), segs: full.split("/").filter(Boolean) });
function fromFile(file, prefix) { for (const m of read(path.join(back, "src", "routes", file + ".js")).matchAll(/router\.(get|post|patch|put|delete)\(\s*"([^"]*)"/g)) add(m[1], prefix + (m[2] === "/" ? "" : m[2])); }
const server = read(path.join(back, "server.js"));
for (const m of server.matchAll(/app\.use\("(\/api[^"]*)"[^;]*?require\("\.\/src\/routes\/([\w-]+)"\)/g)) fromFile(m[2], m[1]);
for (const m of server.matchAll(/app\.(get|post)\("(\/api[^"]*)"/g)) add(m[1], m[2]);
const admin = read(path.join(back, "src", "routes", "admin.js"));
for (const m of admin.matchAll(/router\.use\(require\("\.\/([\w-]+)"\)\)/g)) fromFile(m[1], "/api/admin");

// ---- website calls ----
// Read the call's own argument list properly (balanced brackets and quotes), so the method is found even when the path is built with "+".
function splitArgs(s) {
  const out = []; let depth = 0, cur = "", q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === "\\") { cur += s[++i]; continue; } if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; cur += ch; continue; }
    if ("([{".includes(ch)) depth++; if (")]}".includes(ch)) depth--;
    if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim()); return out;
}
function splitPlus(s) {                                                         // "a" + b + `c` -> ["a", "b", "`c`"]
  const out = []; let depth = 0, cur = "", q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; cur += ch; continue; }
    if ("([{".includes(ch)) depth++; if (")]}".includes(ch)) depth--;
    if (ch === "+" && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch;
  }
  out.push(cur.trim()); return out;
}
function calls(file) {
  const src = read(file), consts = {}; for (const m of src.matchAll(/const (\w+) = "(\/api[^"]*)"/g)) consts[m[1]] = m[2];
  const out = [];
  for (const m of src.matchAll(/\bapi\(/g)) {
    let depth = 1, i = m.index + m[0].length, q = null, start = i;                // find the matching ")"
    for (; i < src.length && depth > 0; i++) { const ch = src[i]; if (q) { if (ch === "\\") i++; else if (ch === q) q = null; continue; } if (ch === '"' || ch === "'" || ch === "`") q = ch; else if (ch === "(") depth++; else if (ch === ")") depth--; }
    const args = splitArgs(src.slice(start, i - 1)); if (!args.length) continue;
    const parts = splitPlus(args[0]); let p = "";
    for (const part of parts) {
      if (/^["`]/.test(part)) p += part.slice(1, -1).replace(/\$\{(\w+)\}/g, (all, n) => consts[n] || ":p").replace(/\$\{[^}]*\}/g, ":p");
      else if (consts[part]) p += consts[part];
      else if (p === "") { p = null; break; } else p += ":p";                  // some other value: treat as one path piece
    }
    if (p === null) continue;
    p = p.split("?")[0]; if (p.endsWith("/")) p += ":p";
    const named = args[1] ? [...args[1].matchAll(/"(GET|POST|PATCH|PUT|DELETE)"/g)].map(x => x[1]) : [], methods = named.length ? named : ["GET"];   // a choice like (on ? "POST" : "DELETE") lists both
    if (p.startsWith("/api")) for (const method of methods) out.push({ method, path: p, file: path.basename(file) });
  }
  return out;
}
const files = [...fs.readdirSync(path.join(front, "js")).map(f => path.join(front, "js", f)), ...fs.readdirSync(path.join(front, "admin")).filter(f => f.endsWith(".js")).map(f => path.join(front, "admin", f))].filter(f => f.endsWith(".js"));
const matches = (c, r) => c.method === r.method && c.segs.length === r.segs.length && c.segs.every((s, i) => s === r.segs[i] || s === ":p" || r.segs[i].startsWith(":"));
test("the backend route table was read", { skip }, () => assert.ok(routes.length > 150, `only ${routes.length} routes found`));
test("every call the website makes has a matching route and method", { skip }, () => {
  const bad = [];
  for (const f of files) for (const c of calls(f)) { const segs = c.path.split("/").filter(Boolean); if (!routes.some(r => matches({ method: c.method, segs }, r))) bad.push(`${c.file}: ${c.method} ${c.path}`); }
  assert.deepEqual([...new Set(bad)], []);
});
test("the website makes a healthy number of server calls (the check is really looking)", { skip }, () => assert.ok(files.flatMap(calls).length > 120));
