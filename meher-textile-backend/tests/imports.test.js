// imports.test.js — every name one backend file imports from another backend file (const { a, b } = require("./x"), or x.name used later) must really be exported by that file.
// A wrong name is not a syntax error: it silently becomes `undefined` and only fails when that line runs. Outside packages (express, mysql2...) are replaced by dummies here.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const root = path.join(__dirname, "..");
const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => "" : k === "then" ? undefined : stub()), apply: () => stub(), construct: () => stub() });
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {                       // outside packages become dummies; our own files and Node's built-ins load for real
  if (request.startsWith(".") || path.isAbsolute(request) || request.startsWith("node:") || Module.builtinModules.includes(request)) return realLoad.apply(this, arguments);
  return stub();
};
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (["node_modules", "tests", "scripts"].includes(e.name) ? [] : walk(path.join(d, e.name))) : e.name.endsWith(".js") ? [path.join(d, e.name)] : []);
const files = [path.join(root, "server.js"), ...walk(path.join(root, "src")), ...walk(path.join(root, "api"))];
const exportsOf = f => { try { return require(f); } catch (e) { return { __error: e.message }; } };

test("every backend file loads (with outside packages replaced by dummies)", () => {
  const bad = files.filter(f => exportsOf(f).__error !== undefined && typeof exportsOf(f) === "object").map(f => `${path.relative(root, f)}: ${exportsOf(f).__error}`);
  assert.deepEqual(bad, []);
});
test("every imported name exists in the file it comes from", () => {
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8"), dir = path.dirname(f);
    const target = rel => { const p = path.resolve(dir, rel); return fs.existsSync(p + ".js") ? p + ".js" : fs.existsSync(path.join(p, "index.js")) ? path.join(p, "index.js") : null; };
    for (const m of src.matchAll(/(?:const|let)\s*\{([^}]+)\}\s*=\s*require\("(\.[^"]+)"\)/g)) {          // const { a, b } = require("./x")
      const t = target(m[2]); if (!t) { bad.push(`${path.relative(root, f)}: cannot find ${m[2]}`); continue; }
      const ex = exportsOf(t); for (const name of m[1].split(",").map(s => s.trim().split(":")[0].trim()).filter(Boolean)) if (!(name in ex)) bad.push(`${path.relative(root, f)}: ${name} is not exported by ${m[2]}`);
    }
    for (const m of src.matchAll(/(?:const|let)\s+(\w+)\s*=\s*require\("(\.[^"]+)"\)(?![.(])/g)) {                // const x = require("./y"); then x.name
      const t = target(m[2]); if (!t) { bad.push(`${path.relative(root, f)}: cannot find ${m[2]}`); continue; }
      const ex = exportsOf(t); for (const u of new Set([...src.matchAll(new RegExp(`\\b${m[1]}\\.(\\w+)`, "g"))].map(x => x[1]))) if (!(u in ex) && !(u in Function.prototype)) bad.push(`${path.relative(root, f)}: ${m[1]}.${u} is not exported by ${m[2]}`);
    }
    for (const m of src.matchAll(/require\("(\.[^"]+)"\)\.(\w+)/g)) { const t = target(m[1]); if (t && !(m[2] in exportsOf(t))) bad.push(`${path.relative(root, f)}: require("${m[1]}").${m[2]} is not exported`); }   // require("./x").name
  }
  assert.deepEqual([...new Set(bad)], []);
});
