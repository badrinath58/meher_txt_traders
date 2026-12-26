// migrations.test.js — catches the mistakes that make `npm run migrate` FAIL on a real MySQL 8 server (no database needed here).
// It replays the migrations in order and checks what MySQL itself would complain about.
const test = require("node:test"), assert = require("node:assert"), fs = require("node:fs"), path = require("node:path");
const dir = path.join(__dirname, "..", "db", "migrations");
const splitTop = s => { const out = []; let depth = 0, cur = "", q = null; for (const ch of s) { if (q) { cur += ch; if (ch === q) q = null; continue; } if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; } if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { out.push(cur.trim()); cur = ""; } else cur += ch; } if (cur.trim()) out.push(cur.trim()); return out; };
const RESERVED = new Set("ADD ALL ALTER AND AS ASC BEFORE BETWEEN BY CALL CASCADE CASE CHANGE CHECK COLLATE COLUMN CONDITION CONSTRAINT CREATE CROSS CUBE CURRENT_DATE DATABASE DEFAULT DELETE DESC DESCRIBE DISTINCT DIV DROP DUAL ELSE EMPTY EXISTS EXPLAIN FALSE FETCH FOR FORCE FOREIGN FROM FULLTEXT FUNCTION GENERATED GET GRANT GROUP GROUPING GROUPS HAVING IF IGNORE IN INDEX INNER INSERT INTERVAL INTO IS JOIN KEY KEYS KILL LEAD LEFT LIKE LIMIT LOCK LONG LOOP MATCH MOD NATURAL NOT NULL OF ON OPTION OR ORDER OUT OUTER OVER PARTITION PRIMARY RANK READ REFERENCES REGEXP RELEASE RENAME REPEAT REPLACE REQUIRE RESTRICT RETURN REVOKE RIGHT RLIKE ROW ROWS SCHEMA SELECT SET SHOW SIGNAL SPATIAL SQL SSL SYSTEM TABLE THEN TO TRIGGER TRUE UNDO UNION UNIQUE UNLOCK UPDATE USAGE USE USING VALUES VIRTUAL WHEN WHERE WINDOW WITH WRITE XOR".split(" "));
const CONSTRAINT = /^(PRIMARY|FOREIGN|UNIQUE|INDEX|KEY|CHECK|CONSTRAINT)\b/i;

const tables = new Map(), problems = [];                                   // name -> { cols: Map(name -> {type, unsigned, text}), fks: [], checks: [], indexes: Set }
const typeOf = def => { const m = /^(\w+)(?:\([^)]*\))?(\s+UNSIGNED)?/i.exec(def); return m ? { base: m[1].toUpperCase(), unsigned: !!m[2], text: def } : null; };
function addColumn(t, name, def, where) {
  if (t.cols.has(name)) problems.push(`${where}: duplicate column ${name}`);
  if (RESERVED.has(name.toUpperCase())) problems.push(`${where}: column "${name}" is a MySQL reserved word`);
  const ty = typeOf(def); if (ty && /^(TEXT|JSON|BLOB|LONGTEXT|MEDIUMTEXT)$/.test(ty.base) && /\bDEFAULT\b/i.test(def.replace(/ON UPDATE.*/i, ""))) problems.push(`${where}: ${name} is ${ty.base} and cannot have a DEFAULT in MySQL`);
  t.cols.set(name, ty || { base: "?", unsigned: false, text: def });
}
function addConstraint(t, part, where, tname) {
  let m;
  if ((m = /^FOREIGN KEY\s*\((\w+)\)\s*REFERENCES\s+(\w+)\s*\((\w+)\)(.*)$/is.exec(part))) t.fks.push({ col: m[1], ref: m[2], refCol: m[3], action: /ON (DELETE|UPDATE) (CASCADE|SET NULL)/i.test(m[4]), where });
  else if (/^CHECK\b/i.test(part)) t.checks.push({ text: part, where });
  else if ((m = /^(?:UNIQUE\s+)?(?:KEY|INDEX)\s+(\w+)/i.exec(part))) { if (t.indexes.has(m[1])) problems.push(`${where}: duplicate index ${m[1]} on ${tname}`); t.indexes.add(m[1]); }
}
for (const f of fs.readdirSync(dir).sort()) {
  const sql = fs.readFileSync(path.join(dir, f), "utf8").replace(/--[^\n]*/g, "");
  for (const m of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\);/g)) {
    const t = { cols: new Map(), fks: [], checks: [], indexes: new Set() }, where = `${f} ${m[1]}`;
    if (tables.has(m[1])) problems.push(`${where}: table created twice`);
    for (const part of splitTop(m[2])) { if (CONSTRAINT.test(part)) addConstraint(t, part, where, m[1]); else addColumn(t, part.split(/\s+/)[0], part.slice(part.indexOf(" ") + 1), where); }
    tables.set(m[1], t);
    for (const fk of t.fks) {                                              // the target table must already exist (or be this table) and have that column
      const target = fk.ref === m[1] ? t : tables.get(fk.ref);
      if (!target) { problems.push(`${where}: foreign key to ${fk.ref}, which is not created yet`); continue; }
      if (!target.cols.has(fk.refCol)) problems.push(`${where}: ${fk.ref}.${fk.refCol} does not exist`);
      const a = t.cols.get(fk.col), b = target.cols.get(fk.refCol);
      if (a && b && (a.base !== b.base || a.unsigned !== b.unsigned)) problems.push(`${where}: ${fk.col} (${a.base}${a.unsigned ? " UNSIGNED" : ""}) does not match ${fk.ref}.${fk.refCol} (${b.base}${b.unsigned ? " UNSIGNED" : ""})`);
    }
  }
  for (const m of sql.matchAll(/ALTER TABLE (\w+)([\s\S]*?);/g)) {
    const t = tables.get(m[1]), where = `${f} ALTER ${m[1]}`; if (!t) { problems.push(`${where}: table does not exist`); continue; }
    for (const part of splitTop(m[2])) {
      let c;
      if ((c = /^ADD COLUMN (\w+)\s+(.*?)(?:\s+AFTER (\w+))?$/is.exec(part))) { addColumn(t, c[1], c[2], where); if (c[3] && !t.cols.has(c[3])) problems.push(`${where}: AFTER ${c[3]} does not exist`); }
      else if (/^ADD (FOREIGN KEY|UNIQUE|INDEX|KEY|CONSTRAINT)/i.test(part)) {
        addConstraint(t, part.replace(/^ADD\s+/i, ""), where, m[1]);
        const fk = t.fks[t.fks.length - 1]; if (fk && /^ADD FOREIGN/i.test(part) && !tables.has(fk.ref)) problems.push(`${where}: foreign key to missing ${fk.ref}`);
      }
    }
  }
}
test("every foreign key points at an existing table and column of the same type", () => assert.deepEqual(problems.filter(p => /foreign key|does not match|does not exist|not created|AFTER/.test(p)), []));
test("no reserved words, duplicate names, or DEFAULTs on TEXT/JSON columns", () => assert.deepEqual(problems.filter(p => /reserved|duplicate|DEFAULT|twice/.test(p)), []));
test("a CHECK never uses a column that has a cascading/set-null foreign key (MySQL error 3823)", () => {
  const bad = [];
  for (const [name, t] of tables) for (const fk of t.fks) if (fk.action) for (const ck of t.checks) if (new RegExp(`\\b${fk.col}\\b`).test(ck.text)) bad.push(`${name}.${fk.col} in ${ck.text.slice(0, 50)}`);
  assert.deepEqual(bad, []);
});
test("the whole schema has the expected size", () => assert.ok(tables.size >= 50, `only ${tables.size} tables`));
