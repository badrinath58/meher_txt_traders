// pricing.js — the price a shopper actually pays. The base price is `products.selling_price`; while a sale (campaign) is running, the best matching
// percentage comes off it. EVERY customer-facing query uses effective() so the shop page, product page, bag and checkout always agree.
const { tzMinutes, localTs } = require("./reportutil");
const { http } = require("./stockmath");
const TZ = tzMinutes(process.env.REPORT_TZ || "+05:30");
const nowLocal = () => localTs("NOW()", TZ);                 // campaign times are typed in the shop's local time
// SQL for the effective price. `base` and `cat` are SQL pieces from OUR code (never user input).
function effective(base, cat) {
  return `ROUND(${base} * (1 - CASE WHEN p.is_digital = 1 THEN 0 ELSE COALESCE((SELECT MAX(cp.discount_percent) FROM campaigns cp WHERE cp.is_active = 1 AND cp.starts_at <= ${nowLocal()} AND cp.ends_at >= ${nowLocal()}
    AND (cp.category_id IS NULL OR cp.category_id = ${cat} OR cp.category_id = (SELECT parent_id FROM categories WHERE id = ${cat}))), 0) END / 100), 2)`;   // p = the products table in the query
}
// Same maths in JavaScript (used by tests and as the reference for the SQL above)
const campaignPrice = (price, percent) => Math.round(price * (1 - percent / 100) * 100) / 100;
const DT = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/;
function checkCampaign(b) {
  const percent = Number(b.discount_percent), name = String(b.name || "").trim();
  if (name.length < 2 || name.length > 80) throw http(400, "Enter a name for the sale");
  if (!(percent > 0 && percent <= 90)) throw http(400, "Discount must be more than 0 and at most 90 percent");
  if (!DT.test(b.starts_at || "") || !DT.test(b.ends_at || "")) throw http(400, "Enter the start and end date and time");
  if (String(b.ends_at).replace("T", " ") <= String(b.starts_at).replace("T", " ")) throw http(400, "The sale must end after it starts");
  return { name, percent, starts: b.starts_at.replace("T", " ").padEnd(19, ":00"), ends: b.ends_at.replace("T", " ").padEnd(19, ":00") };
}
module.exports = { effective, nowLocal, campaignPrice, checkCampaign };
