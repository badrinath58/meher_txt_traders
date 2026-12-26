// people.js — tailors, production, tailor pay, employees, payroll. The server enforces every rule; this page shows its answers.
const A = "/api/admin";
const STATUS_NEXT = { pending_assignment: ["assigned"], assigned: ["cutting", "stitching"], cutting: ["stitching"], stitching: ["quality_inspection"], quality_inspection: ["completed", "rework_required"], rework_required: ["stitching"], completed: ["ready_for_dispatch"], ready_for_dispatch: [] };
const LOADERS = { tailors: loadTailors, production: loadProduction, tpay: loadTpay, employees: loadEmployees, payroll: loadPayroll };
let tailorsCache = [], empCache = [];
function open(t) {
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  Object.keys(LOADERS).forEach(k => $("#t-" + k).hidden = k !== t); say(""); LOADERS[t]().catch(err => say(err.message));
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) open(b.dataset.t); };
const thisMonth = today().slice(0, 7);
["#l-month", "#pm-month"].forEach(s => $(s).value = thisMonth);

// ---------- tailors ----------
async function loadTailors() {
  const { tailors } = await api(A + "/tailors"); tailorsCache = tailors;
  table("#tailTable", ["ID", "Name", "Pay", "Assigned", "Completed", "Pending", "Accepted", "Rejected", "Status", ""], tailors.map(t => [esc(t.tailor_code), esc(t.name),
    t.payment_type === "per_piece" ? money(t.per_piece_rate) + " / piece" : money(t.monthly_salary) + " / month", t.assigned, t.completed, t.pending, t.accepted, t.rejected,
    t.is_active ? "Active" : "Inactive", `<button data-id="${t.id}" data-on="${t.is_active ? 0 : 1}">${t.is_active ? "Deactivate" : "Activate"}</button> <button data-edit="${t.id}" data-type="${t.payment_type}">Edit pay</button>`]));
}
$("#tailTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.edit) {                                              // change the rate (affects NEW tasks only) or monthly salary
    const v = Number(prompt(b.dataset.type === "per_piece" ? "New rate per garment (applies to new tasks only):" : "New monthly salary:")); if (!(v > 0)) return;
    await api(`${A}/tailors/${b.dataset.edit}`, "PATCH", b.dataset.type === "per_piece" ? { per_piece_rate: v } : { monthly_salary: v }); say("Updated", true); return loadTailors();
  }
  await api(`${A}/tailors/${b.dataset.id}`, "PATCH", { is_active: b.dataset.on === "1" }); loadTailors(); });
$("#tailForm").onsubmit = run(async () => {
  const type = $("#t-type").value, amt = Number($("#t-amt").value);
  await api(A + "/tailors", "POST", { name: $("#t-name").value, phone: $("#t-phone").value, address: $("#t-addr").value, joining_date: $("#t-join").value, payment_type: type,
    per_piece_rate: type === "per_piece" ? amt : undefined, monthly_salary: type === "monthly" ? amt : undefined });
  $("#tailForm").reset(); say("Tailor added", true); loadTailors();
});

// ---------- production ----------
async function loadProduction() {
  const [{ tasks }, { tailors }] = await Promise.all([api(A + "/production"), api(A + "/tailors")]); tailorsCache = tailors;
  $("#pr-tailor").innerHTML = opts(tailors.filter(t => t.is_active), "id", t => `${t.tailor_code} ${t.name}`, "Assign later");
  table("#prodTable", ["Task", "Garment", "Tailor", "Required", "Done", "Pending", "Accepted", "Rejected", "Rework", "Due", "Status", ""], tasks.map(a => [esc(a.production_code), esc(a.garment_type), esc(a.tailor || "-"),
    a.qty_required, a.completed, a.pending, a.accepted, a.rejected, a.rework, esc(day(a.due_on)) + (a.overdue ? ' <b class="low">overdue</b>' : ""), esc(a.status.replace(/_/g, " ")),
    `<button data-act="rec" data-id="${a.id}">Record work</button> <button data-act="st" data-id="${a.id}" data-s="${a.status}">Status</button> ${a.tailor ? "" : `<button data-act="as" data-id="${a.id}">Assign</button> `}<button data-act="det" data-id="${a.id}">Details</button>`]));
}
$("#prodForm").onsubmit = run(async () => {
  await api(A + "/production", "POST", { garment_type: $("#pr-type").value, product_details: $("#pr-details").value, qty_required: Number($("#pr-qty").value), tailor_id: $("#pr-tailor").value || null,
    due_on: $("#pr-due").value || null, fabric_notes: $("#pr-fabric").value, order_item_id: $("#pr-order").value || null });
  $("#prodForm").reset(); say("Task created", true); loadProduction();
});
$("#prodTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return; const id = b.dataset.id;
  if (b.dataset.act === "rec") {                                   // ask for the day's numbers; the server checks them
    const n = prompt("Pieces completed today, accepted, rejected, rework (e.g. 12,11,1,0):"); if (!n) return; const [c, a, r, w] = n.split(",").map(x => Number(x.trim() || 0));
    await api(`${A}/production/${id}/records`, "POST", { record_date: today(), completed_qty: c, accepted_qty: a, rejected_qty: r, rework_qty: w }); say("Work recorded", true);
  } else if (b.dataset.act === "st") {
    const next = STATUS_NEXT[b.dataset.s]; if (!next.length) return say("This task is at its last step");
    const to = prompt("Move to: " + next.join(" / "), next[0]); if (!to) return; await api(`${A}/production/${id}/status`, "POST", { status: to.trim() }); say("Status updated", true);
  } else if (b.dataset.act === "as") {
    const list = tailorsCache.filter(t => t.is_active).map(t => `${t.id}=${t.name}`).join(", "); const t = prompt("Tailor number: " + list); if (!t) return;
    await api(`${A}/production/${id}/assign`, "POST", { tailor_id: Number(t) }); say("Tailor assigned", true);
  } else if (b.dataset.act === "det") {
    const d = await api(`${A}/production/${id}`), s = d.summary;
    const mz = typeof d.task.measurements === "string" ? JSON.parse(d.task.measurements) : d.task.measurements;     // what the customer entered, including optional reference photos
    $("#measureBox").innerHTML = mz ? `<p class="msg ok">Measurements (inches): ${Object.entries(mz.measurements || mz).filter(([k, v]) => typeof v === "number").map(([k, v]) => esc(k) + " " + v).join(", ")}${mz.fit ? " · Fit: " + esc(mz.fit) : ""}${mz.notes ? " · Notes: " + esc(mz.notes) : ""}</p>` + (mz.photos || []).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener">reference photo</a>`).join(" ") : "";
    $("#sumLine").textContent = `${d.task.production_code}: assigned ${s.assigned}, completed ${s.completed}, pending ${s.pending}, accepted ${s.accepted}, rejected ${s.rejected}, payable ${s.payable}`;
    table("#recTable", ["Date", "Completed", "Accepted", "Rejected", "Rework", "Approved to pay", ""], d.records.map(r => [esc(day(r.record_date)), r.completed_qty, r.accepted_qty, r.rejected_qty, r.rework_qty, r.approved_payable_qty,
      r.rejected_qty + r.rework_qty > r.approved_payable_qty ? `<button data-rec="${r.id}">Approve pay</button>` : ""])); return;
  }
  loadProduction();
});
$("#recTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return; const q = Number(prompt("How many rejected/rework pieces should be paid? (needs payroll permission)")); if (!q) return;
  await api(`${A}/production/records/${b.dataset.rec}/approve-payable`, "POST", { qty: q }); say("Approved for payment", true);
});
$("#repForm").onsubmit = run(async () => {
  const r = await api(`${A}/production-report?from=${$("#rp-from").value}&to=${$("#rp-to").value}`);
  table("#repTailor", ["Tailor", "Completed", "Accepted", "Rejected", "Rework"], r.byTailor.map(x => [esc(x.tailor), x.completed, x.accepted, x.rejected, x.rework]));
  table("#repDate", ["Date", "Completed", "Accepted", "Rejected"], r.byDate.map(x => [esc(day(x.record_date)), x.completed, x.accepted, x.rejected]));
});

// ---------- tailor pay ----------
async function loadTpay() { const { tailors } = await api(A + "/tailors"); $("#l-tailor").innerHTML = opts(tailors, "id", t => `${t.tailor_code} ${t.name}`); $("#tp-date").value = today(); }
async function showLedger() {
  const l = await api(`${A}/tailors/${$("#l-tailor").value}/ledger?month=${$("#l-month").value}`);
  $("#ledgerLine").textContent = `Earned ${money(l.earned)} | Wages paid ${money(l.wages)} | Advances ${money(l.advances)} | Deductions ${money(l.deductions)} | ${l.balance >= 0 ? "Balance owed" : "Advance to recover"} ${money(Math.abs(l.balance))}`;
  table("#payTable", ["Receipt", "Type", "Amount", "Date", "Method", "Status"], l.payments.map(p => [esc(p.receipt_no), esc(p.kind), money(p.amount), esc(day(p.paid_on)), esc(p.method || ""), esc(p.status)]));
}
$("#ledgerForm").onsubmit = run(showLedger);
$("#tpayForm").onsubmit = run(async () => {
  const r = await api(`${A}/tailors/${$("#l-tailor").value}/payments`, "POST", { kind: $("#tp-kind").value, amount: Number($("#tp-amt").value), period_month: $("#l-month").value, paid_on: $("#tp-date").value, method: $("#tp-method").value });
  say("Recorded. Receipt " + r.receipt_no, true); $("#tp-amt").value = ""; showLedger();
});

// ---------- employees and attendance ----------
async function loadEmployees() {
  const { employees } = await api(A + "/employees"); empCache = employees; $("#at-emp").innerHTML = opts(employees, "id", e => `${e.employee_code} ${e.name}`); $("#at-date").value = today();
  table("#empTable", ["ID", "Name", "Role", "Phone", "Salary", "Status", ""], employees.map(e => [esc(e.employee_code), esc(e.name), esc(e.job_role), esc(e.phone || ""), e.monthly_salary === undefined ? "hidden" : money(e.monthly_salary),
    e.is_active ? "Active" : "Inactive", `<button data-id="${e.id}" data-on="${e.is_active ? 0 : 1}">${e.is_active ? "Deactivate" : "Activate"}</button> <button data-edit="${e.id}">Edit</button>`]));
}
$("#empTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.edit) {                                              // blank = keep; a new salary applies to salaries generated from now on
    const role = prompt("New job role (blank = keep):"), phone = prompt("New phone (blank = keep):"), sal = prompt("New monthly salary (blank = keep):"), body = {};
    if (role) body.job_role = role; if (phone) body.phone = phone; if (sal) body.monthly_salary = Number(sal);
    if (!Object.keys(body).length) return; await api(`${A}/employees/${b.dataset.edit}`, "PATCH", body); say("Updated", true); return loadEmployees();
  }
  await api(`${A}/employees/${b.dataset.id}`, "PATCH", { is_active: b.dataset.on === "1" }); loadEmployees(); });
$("#empForm").onsubmit = run(async () => {
  await api(A + "/employees", "POST", { name: $("#e-name").value, phone: $("#e-phone").value, job_role: $("#e-role").value, joining_date: $("#e-join").value, monthly_salary: $("#e-sal").value || 0 });
  $("#empForm").reset(); say("Employee added", true); loadEmployees();
});
$("#attForm").onsubmit = run(async () => { await api(A + "/attendance", "POST", { employee_id: $("#at-emp").value, att_date: $("#at-date").value, status: $("#at-status").value }); say("Attendance saved", true); });

// ---------- payroll ----------
async function loadPayroll() {
  const { employees } = await api(A + "/employees"); $("#s-emp").innerHTML = opts(employees.filter(e => e.is_active), "id", e => `${e.employee_code} ${e.name}`); await showMonth();
}
async function showMonth() {
  const m = $("#pm-month").value, [{ salaries }, p] = await Promise.all([api(`${A}/salaries?month=${m}`), api(`${A}/payroll-summary?month=${m}`)]);
  $("#payrollLine").textContent = `Employee salaries: ${money(p.employees.payable)} payable, ${money(p.employees.paid)} paid | Tailor pay: ${money(p.tailors.earned)} earned, ${money(p.tailors.paid)} paid | Total payable ${money(p.totalPayable)}`;
  table("#salTable", ["Employee", "Gross", "Deductions", "Advances", "Net", "Paid", "Status", ""], salaries.map(s => [esc(s.employee_code + " " + s.name), money(s.gross), money(s.deductions), money(s.advances), money(s.net), money(s.paid), esc(s.status),
    s.status === "paid" ? "" : `<button data-id="${s.id}" data-left="${s.net - s.paid}">Pay</button>`]));
}
$("#monthForm").onsubmit = run(showMonth);
$("#salForm").onsubmit = run(async () => {
  const r = await api(A + "/salaries/generate", "POST", { employee_id: $("#s-emp").value, period_month: $("#pm-month").value, deductions: $("#s-ded").value || 0, advances: $("#s-adv").value || 0 });
  say(`Generated: gross ${money(r.gross)}, net ${money(r.net)}`, true); showMonth();
});
$("#salTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return; const amt = Number(prompt("Amount to pay now (left: " + b.dataset.left + "):", b.dataset.left)); if (!amt) return;
  await api(`${A}/salaries/${b.dataset.id}/pay`, "POST", { amount: amt, paid_on: today(), method: prompt("Method (cash, UPI, bank):") || "" }); say("Payment recorded", true); showMonth();
});
$("#leavePaid").onchange = run(async e => { await api(A + "/settings/leave-paid", "PATCH", { paid: e.target.checked }); say("Policy saved", true); });

if (CONFIG.apiBase === null) say("Backend not connected: set CONFIG.apiBase in js/config.js"); else open("tailors");
