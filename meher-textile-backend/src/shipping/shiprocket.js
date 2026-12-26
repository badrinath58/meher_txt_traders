// shipping/shiprocket.js — Shiprocket External API (https://apidocs.shiprocket.in), written from its public documentation.
// Needs an API USER created in the Shiprocket panel (Settings > API), not your normal login. The token lasts 10 days.
// NOT yet tested against a live account: check response field names in your own account before going live.
const { http } = require("../stockmath");
const { isPin, normalizeStatus, num } = require("./common");
const BASE = "https://apiv2.shiprocket.in/v1/external";
let cache = null;
async function token() {
  if (cache && cache.exp > Date.now()) return cache.token;
  const res = await fetch(BASE + "/auth/login", { method: "POST", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: process.env.SHIPROCKET_EMAIL, password: process.env.SHIPROCKET_PASSWORD }) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.token) throw http(502, "Courier sign-in failed");
  cache = { token: j.token, exp: Date.now() + 9 * 24 * 3600e3 };            // refresh a day before the 10-day limit
  return cache.token;
}
async function call(method, path, body) {
  const res = await fetch(BASE + path, { method, signal: AbortSignal.timeout(15_000), headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}` }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401) cache = null;
  if (!res.ok) throw http(502, j.message || "Courier service error");
  return j;
}
module.exports = {
  name: "shiprocket", mock: false,
  configured: () => ["SHIPROCKET_EMAIL", "SHIPROCKET_PASSWORD"].every(k => process.env[k]),
  async checkPin(pin, { cod, settings }) {
    if (!isPin(pin)) return { serviceable: false, etaDays: null };
    if (!settings.pickup_pincode) throw http(503, "Pickup PIN code is not set in settings");
    const j = await call("GET", `/courier/serviceability/?pickup_postcode=${settings.pickup_pincode}&delivery_postcode=${pin}&weight=${num(settings.default_weight_kg, 0.5)}&cod=${cod ? 1 : 0}`);
    const list = (j.data && j.data.available_courier_companies) || [];
    const days = list.map(c => Number(c.estimated_delivery_days)).filter(n => n > 0);
    return { serviceable: list.length > 0, etaDays: days.length ? Math.min(...days) : null };
  },
  async createShipment({ order, address, customer, items, settings }) {
    const cod = order.payment_method === "cod";
    const created = await call("POST", "/orders/create/adhoc", {
      order_id: order.order_no, order_date: new Date(order.created_at).toISOString().slice(0, 16).replace("T", " "), pickup_location: settings.pickup_location_name,
      billing_customer_name: customer.name, billing_last_name: "", billing_address: address.line1, billing_address_2: address.line2 || "", billing_city: address.city, billing_pincode: address.pincode,
      billing_state: address.state, billing_country: "India", billing_email: customer.email, billing_phone: customer.phone, shipping_is_billing: true,
      order_items: items.map(i => ({ name: i.product_name, sku: `ITEM-${i.id}`, units: i.qty, selling_price: Number(i.unit_price) })),
      payment_method: cod ? "COD" : "Prepaid", sub_total: Number(order.total),
      length: num(settings.default_length_cm, 30), breadth: num(settings.default_breadth_cm, 25), height: num(settings.default_height_cm, 5), weight: num(settings.default_weight_kg, 0.5) });
    if (!created.shipment_id) throw http(502, "Courier did not accept the order");
    const awb = await call("POST", "/courier/assign/awb", { shipment_id: created.shipment_id });
    const data = (awb.response && awb.response.data) || awb.data || {};
    if (!data.awb_code) throw http(502, "Courier did not assign a tracking number");
    return { awb: String(data.awb_code), courier: data.courier_name || "Shiprocket" };
  },
  async track(awb) {
    const j = await call("GET", `/courier/track/awb/${encodeURIComponent(awb)}`), t = j.tracking_data || {};
    const label = (t.shipment_track && t.shipment_track[0] && t.shipment_track[0].current_status) || "";
    return { status: normalizeStatus(label), label, events: (t.shipment_track_activities || []).map(a => ({ date: a.date, activity: a.activity, location: a.location })) };
  }
};
