// pages.test.js — every element a page's scripts look for ($("#something")) must exist on that page (in its HTML, or be created by a script on it).
// A missing id makes the page's script stop with an error on load, which looks like "the page does nothing".
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const front = path.join(__dirname, "..", "..", "meher-textile"), skip = !fs.existsSync(front) && "website folder not found next to the backend";
const read = f => fs.readFileSync(f, "utf8");
const pages = skip ? [] : [...fs.readdirSync(front).filter(f => f.endsWith(".html")).map(f => path.join(front, f)), ...fs.readdirSync(path.join(front, "admin")).filter(f => f.endsWith(".html")).map(f => path.join(front, "admin", f))];

test("every id a page's scripts use exists on that page", { skip }, () => {
  const bad = [];
  for (const page of pages) {
    const html = read(page), ids = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map(m => m[1]));
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => path.join(path.dirname(page), m[1].split("?")[0])).filter(f => fs.existsSync(f));
    const texts = scripts.map(read);
    for (const t of texts) for (const m of t.matchAll(/\bid="([\w-]+)"|\bid = "([\w-]+)"|id: "([\w-]+)"/g)) ids.add(m[1] || m[2] || m[3]);                       // ids a script creates itself
    scripts.forEach((s, i) => { for (const m of texts[i].matchAll(/\$\(\s*["']#([\w-]+)["']\s*[,)]|getElementById\(\s*["']([\w-]+)["']\s*\)/g)) { const id = m[1] || m[2]; if (!ids.has(id)) bad.push(`${path.basename(page)} <- ${path.basename(s)}: #${id}`); } });
  }
  assert.deepEqual([...new Set(bad)], []);
});
test("every script a page loads exists", { skip }, () => {
  const bad = [];
  for (const page of pages) for (const m of read(page).matchAll(/<script src="([^"]+)"/g)) if (!/^https?:/.test(m[1]) && !fs.existsSync(path.join(path.dirname(page), m[1].split("?")[0]))) bad.push(`${path.basename(page)}: ${m[1]}`);
  assert.deepEqual(bad, []);
});
test("pages never load two scripts that define the same top-level name (that stops the page)", { skip }, () => {
  const bad = [];
  for (const page of pages) {
    const seen = new Map();
    for (const m of read(page).matchAll(/<script src="([^"]+)"/g)) { const f = path.join(path.dirname(page), m[1]); if (!fs.existsSync(f)) continue;
      for (const d of read(f).matchAll(/^(?:const|let|function|async function)\s+(\w+)/gm)) { if (seen.has(d[1]) && seen.get(d[1]) !== m[1]) bad.push(`${path.basename(page)}: ${d[1]} in ${seen.get(d[1])} and ${m[1]}`); seen.set(d[1], m[1]); } }
  }
  assert.deepEqual(bad, []);
});
