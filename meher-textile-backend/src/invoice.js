// invoice.js — printable GST invoice (HTML). Business details and tax split come from settings; no tax rate is hardcoded.
const { splitTax, invoiceNo } = require("./checkout");
const { http } = require("./stockmath");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const inr = n => "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// customerId given = a customer asking (must own the order). null = staff.
async function renderInvoice(db, orderId, customerId) {
  const [[o]] = await db.query("SELECT o.*, c.name AS cname, c.email, c.phone FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ?" + (customerId ? " AND o.customer_id = ?" : ""), customerId ? [orderId, customerId] : [orderId]);
  if (!o) throw http(404, "Order not found");
  if (!o.confirmed_at) throw http(409, "The invoice is available once the order is confirmed");
  const [items] = await db.query("SELECT product_name, unit_price, qty, tax FROM order_items WHERE order_id = ?", [orderId]);
  const [rows] = await db.query("SELECT setting_key AS k, setting_value AS v FROM settings WHERE setting_key LIKE 'business_%'"); const b = Object.fromEntries(rows.map(r => [r.k, r.v]));
  const addr = typeof o.address_snapshot === "string" ? JSON.parse(o.address_snapshot) : o.address_snapshot, tax = splitTax(Number(o.tax), b.business_state, addr.state);
  const line = (l, v) => v ? `<tr><td colspan="4" align="right">${l}</td><td align="right">${inr(v)}</td></tr>` : "";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(invoiceNo(o))}</title>
<style>body{font:14px/1.5 sans-serif;max-width:720px;margin:24px auto;padding:0 16px;color:#2E2C2A}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left}h1{font-size:22px}</style></head><body>
<h1>${esc(b.business_name || "Meher Textile Traders")}</h1><p>${esc(b.business_address)}<br>${b.business_gstin ? "GSTIN: " + esc(b.business_gstin) : ""}</p>
<h2>Tax invoice ${esc(invoiceNo(o))}</h2><p>Order ${esc(o.order_no)} · ${esc(new Date(o.created_at).toLocaleDateString("en-IN"))} · Payment: ${esc(o.payment_method)} (${esc(o.payment_status)})</p>
<p><b>Bill to:</b> ${esc(o.cname)}<br>${esc(addr.line1)} ${esc(addr.line2 || "")}<br>${esc(addr.city)}, ${esc(addr.state)} ${esc(addr.pincode)}</p>
<table><tr><th>Item</th><th>Qty</th><th>Price</th><th>GST in price</th><th>Amount</th></tr>
${items.map(i => `<tr><td>${esc(i.product_name)}</td><td>${i.qty}</td><td>${inr(i.unit_price)}</td><td>${inr(i.tax)}</td><td>${inr(i.unit_price * i.qty)}</td></tr>`).join("")}
${line("Discount", -Number(o.discount) || 0)}${line("Delivery", Number(o.delivery_charge))}
<tr><td colspan="4" align="right"><b>Total</b></td><td align="right"><b>${inr(o.total)}</b></td></tr></table>
<p>Tax included (${esc(tax.label)}): ${tax.cgst ? `CGST ${inr(tax.cgst)}, SGST ${inr(tax.sgst)}` : inr(tax.igst)}</p></body></html>`;
}
module.exports = { renderInvoice };
