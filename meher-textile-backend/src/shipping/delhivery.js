// shipping/delhivery.js — Delhivery Express API (https://delhivery-express-api-doc.readme.io), written from its public documentation.
// Needs an API token from your Delhivery account and a registered pickup (warehouse) name.
// NOT yet tested against a live account: use the staging host first (DELHIVERY_ENV=staging) and confirm the create-order fields with Delhivery.
const { http } = require("../stockmath");
const { isPin, normalizeStatus } = require("./common");
const base = () => process.env.DELHIVERY_ENV === "production" ? "https://track.delhivery.com" : "https://staging-express.delhivery.com";
const auth = () => ({ Authorization: `Token ${process.env.DELHIVERY_TOKEN}` });
async function get(path) {
  const res = await fetch(base() + path, { signal: AbortSignal.timeout(15_000), headers: { ...auth(), Accept: "application/json" } });
  const j = await res.json().catch(() => ({})); if (!res.ok) throw http(502, "Courier service error"); return j;
}
module.exports = {
  name: "delhivery", mock: false,
  configured: () => process.env.DELHIVERY_TOKEN && process.env.DELHIVERY_PICKUP_NAME ? true : false,
  async checkPin(pin, { cod }) {
    if (!isPin(pin)) return { serviceable: false, etaDays: null };
    const j = await get(`/c/api/pin-codes/json/?filter_codes=${pin}`), row = j.delivery_codes && j.delivery_codes[0] && j.delivery_codes[0].postal_code;
    if (!row) return { serviceable: false, etaDays: null };
    return { serviceable: cod ? row.cod === "Y" : row.pre_paid === "Y", etaDays: null };       // Delhivery's PIN API gives no delivery estimate
  },
  async createShipment({ order, address, customer, items }) {
    const cod = order.payment_method === "cod";
    const data = { shipments: [{ name: customer.name, add: `${address.line1} ${address.line2 || ""}`.trim(), pin: address.pincode, city: address.city, state: address.state, country: "India", phone: customer.phone,
      order: order.order_no, payment_mode: cod ? "COD" : "Prepaid", cod_amount: cod ? Number(order.total) : 0, total_amount: Number(order.total),
      products_desc: items.map(i => i.product_name).join(", ").slice(0, 200), quantity: items.reduce((s, i) => s + i.qty, 0) }],
      pickup_location: { name: process.env.DELHIVERY_PICKUP_NAME } };
    const res = await fetch(base() + "/api/cmu/create.json", { method: "POST", signal: AbortSignal.timeout(20_000), headers: { ...auth(), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ format: "json", data: JSON.stringify(data) }) });
    const j = await res.json().catch(() => ({})), pkg = j.packages && j.packages[0];
    if (!res.ok || !pkg || !pkg.waybill) throw http(502, (pkg && pkg.remarks && String(pkg.remarks)) || "Courier did not accept the order");
    return { awb: String(pkg.waybill), courier: "Delhivery" };
  },
  async track(awb) {
    const j = await get(`/api/v1/packages/json/?waybill=${encodeURIComponent(awb)}`), s = j.ShipmentData && j.ShipmentData[0] && j.ShipmentData[0].Shipment;
    if (!s) return { status: "unknown", label: "", events: [] };
    const label = (s.Status && (s.Status.Status || s.Status.Instructions)) || "";
    return { status: normalizeStatus(label), label, events: (s.Scans || []).map(x => ({ date: x.ScanDetail && x.ScanDetail.ScanDateTime, activity: x.ScanDetail && x.ScanDetail.Scan, location: x.ScanDetail && x.ScanDetail.ScannedLocation })) };
  }
};
