// ui.js — small helpers shared by staff pages (kept in one place so each page file stays short).
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); // XSS protection for every value
const money = n => "₹" + Number(n).toLocaleString("en-IN");
const day = v => String(v || "").slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const say = (t, ok) => { const m = $("#msg"); m.textContent = t; m.className = "msg" + (ok ? " ok" : ""); };
// Build a table: heads = column titles, rows = arrays of already-safe HTML strings
const table = (el, heads, rows) => $(el).innerHTML = "<tr>" + heads.map(h => `<th>${h}</th>`).join("") + "</tr>" + rows.map(r => "<tr>" + r.map(c => `<td>${c}</td>`).join("") + "</tr>").join("");
const opts = (list, val, label, blank) => (blank ? `<option value="">${blank}</option>` : "") + list.map(x => `<option value="${esc(x[val])}">${esc(typeof label === "function" ? label(x) : x[label])}</option>`).join("");
// Run an action; show its error message instead of failing silently
const run = fn => async e => { if (e && e.preventDefault) e.preventDefault(); try { await fn(e); } catch (err) { say(err.message); } };
