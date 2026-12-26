// returns.js — staff handling of return requests, refunds, flagged payments and the message log. The server enforces every rule.
const A = "/api/admin";
const LOADERS = { returns: loadReturns, refunds: loadRefunds, review: loadReview, messages: loadMessages };
function open(t) {
  document.querySelectorAll(".tabs button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
  Object.keys(LOADERS).forEach(k => $("#t-" + k).hidden = k !== t); say(""); LOADERS[t]().catch(err => say(err.message));
}
$("#tabs").onclick = e => { const b = e.target.closest("button"); if (b) open(b.dataset.t); };
// The buttons shown for each status (the server only accepts valid steps anyway)
const ACTIONS = { submitted: [["under_review", "Start review"], ["rejected", "Reject"]], under_review: [["approved", "Approve"], ["rejected", "Reject"]], approved: [["pickup_scheduled", "Schedule pickup"]],
  pickup_scheduled: [["received", "Mark received"]], received: [["inspected", "Inspect"]], inspected: [["completed", "Complete"], ["rejected", "Reject"]] };

async function loadReturns() {
  const { returns } = await api(`${A}/returns?status=${$("#rs").value}`);
  table("#retTable", ["#", "Order", "Customer", "Item", "Type", "Reason", "Status", "Refund", ""], returns.map(r => [r.id, esc(r.order_no), esc(r.customer), esc(r.product_name), esc(r.kind + " ×" + r.qty), esc(r.reason.replace(/_/g, " ")),
    esc(r.status.replace(/_/g, " ")), esc(r.refund_status || ""), `<button data-act="det" data-id="${r.id}">Details</button> ` + (ACTIONS[r.status] || []).map(([to, label]) => `<button data-to="${to}" data-id="${r.id}" data-kind="${r.kind}">${label}</button>`).join(" ")]));
}
$("#rs").onchange = run(loadReturns);
$("#retTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return; const id = b.dataset.id;
  if (b.dataset.act === "det") {
    const d = await api(`${A}/returns/${id}`), r = d.return, photos = typeof r.photo_urls === "string" ? JSON.parse(r.photo_urls) : r.photo_urls;
    $("#detail").innerHTML = `<h2>Return #${r.id}: ${esc(r.product_name)}${r.is_made_to_measure ? " (made to measure)" : ""}</h2><p>${esc(r.customer)} (${esc(r.phone || "")}) · ${esc(r.reason.replace(/_/g, " "))}</p><p>${esc(r.description || "No description")}</p>` +
      (photos || []).map(u => `<a href="${esc(u)}" target="_blank" rel="noopener">photo</a>`).join(" ") + (r.admin_note ? `<p>Note: ${esc(r.admin_note)}</p>` : "") +
      d.refunds.map(f => `<p>Refund ${money(f.amount)}: ${esc(f.status)} (${esc(f.method)})</p>`).join(""); return;
  }
  const to = b.dataset.to, body = { status: to };
  if (to === "rejected") { body.note = prompt("Reason for rejecting (the customer will see this):"); if (!body.note) return; }
  if (to === "pickup_scheduled") { body.pickup_date = prompt("Pickup date (YYYY-MM-DD):", new Date(Date.now() + 864e5).toISOString().slice(0, 10)); if (!body.pickup_date) return; }
  if (to === "inspected") { body.inspection_ok = confirm("Did the item pass inspection? (OK = yes, Cancel = no)"); if (body.inspection_ok) body.restock = confirm("Is it fit to sell again? (OK = put back in stock)"); }
  if (to === "completed" && b.dataset.kind === "replacement") body.convert_to_refund = !confirm("Send a replacement? (OK = replacement, Cancel = refund instead)");
  const r = await api(`${A}/returns/${id}/status`, "POST", body);
  say(r.refund_id ? "Completed. Refund started." : "Updated", true); loadReturns();
});

async function loadRefunds() {
  const { refunds } = await api(A + "/refunds");
  table("#refTable", ["#", "Order", "Amount", "Method", "Status", "Reference", "Reason", ""], refunds.map(f => [f.id, esc(f.order_no), money(f.amount), esc(f.method), esc(f.status), esc(f.reference || ""), esc(f.reason || ""),
    f.status !== "pending" ? "" : f.method === "manual" ? `<button data-id="${f.id}" data-a="paid">Mark paid</button>` : f.method === "phonepe" ? `<button data-id="${f.id}" data-a="sync">Check status</button>` : ""]));
}
$("#refTable").onclick = run(async e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.a === "paid") { const ref = prompt("Bank / UPI reference you paid it with:"); if (!ref) return; await api(`${A}/refunds/${b.dataset.id}/mark-paid`, "POST", { reference: ref }); }
  else await api(`${A}/refunds/${b.dataset.id}/sync`, "POST", {});
  say("Updated", true); loadRefunds();
});
async function loadReview() {
  const { payments } = await api(A + "/payments/attention");
  table("#revTable", ["Order", "Amount", "Problem", "Status", "Date", ""], payments.map(p => [esc(p.order_no), money(p.amount), esc(String(p.flag).replace(/_/g, " ")), esc(p.status), esc(day(p.created_at)),
    p.status === "success" && ["duplicate", "late_payment"].includes(p.flag) ? `<button data-id="${p.id}">Refund in full</button>` : ""]));
}
$("#revTable").onclick = run(async e => { const b = e.target.closest("button"); if (!b || !confirm("Refund this payment in full?")) return; await api(`${A}/payments/${b.dataset.id}/refund-flagged`, "POST", {}); say("Refund started", true); loadReview(); });
async function loadMessages() {
  const { messages } = await api(A + "/outbox");
  table("#msgTable", ["#", "Channel", "Type", "Subject", "Status", "Tries", "Error", "When"], messages.map(m => [m.id, esc(m.channel), esc(m.category), esc(m.subject || ""), esc(m.status), m.attempts, esc(m.error || ""), esc(day(m.created_at))]));
}
$("#flush").onclick = run(async () => { const r = await api(A + "/outbox/flush", "POST", {}); say(`Processed ${r.processed} messages`, true); loadMessages(); });
if (CONFIG.apiBase === null) say("Backend not connected: set CONFIG.apiBase in js/config.js"); else open("returns");
