// product-data.js — DEMO data shaped like the future MySQL/API response.
// In Phase 2, getProduct(id) becomes: fetch("/api/products/" + id).
// Shape: product -> variants (one row per colour+size, each with its own SKU and stock) + images + reviews.
const SIZES = ["S", "M", "L", "XL"];
const DEMO_COLORS = [["Sand", "#C9B79C"], ["Charcoal", "#4A4744"], ["Olive", "#7A7A5A"]];
const VIEWS = ["Front", "Back", "Side", "Fabric close-up"];

function getProduct(id) {
  const base = DEMO_PRODUCTS.find(p => p.id === id); if (!base) return null;
  // Demo stock is derived from the card's stock number so the two pages agree; the real value comes from the inventory table
  const variants = [];
  DEMO_COLORS.forEach(([color, hex], ci) => SIZES.forEach((size, si) => variants.push({
    sku: `${base.sku}-${color.slice(0, 2).toUpperCase()}-${size}`, color, hex, size,
    stock: base.stock === 0 ? 0 : Math.max(0, (base.stock + ci * 2 - si * 4) % 12)
  })));
  return { ...base, variants, views: VIEWS, reviews: DEMO_REVIEWS,
    desc: "A demo description. In production this text is written in the admin panel. Cut from breathable cotton-blend cloth, finished by our own tailors." };
}
const DEMO_REVIEWS = [
  { name: "Demo Customer A", stars: 5, verified: true, text: "Fabric feels premium and the fit is true to size." },
  { name: "Demo Customer B", stars: 4, verified: true, text: "Good stitching. Colour is slightly lighter than shown." },
  { name: "Demo Customer C", stars: 4, verified: false, text: "Nice shirt for the price." }
];
// Measurement fields change with the garment type (category)
const MEASURE_FIELDS = {
  top: ["Chest", "Waist", "Shoulder", "Sleeve length", "Shirt length", "Neck"],
  bottom: ["Waist", "Hip", "Inseam", "Outseam", "Thigh", "Ankle"]
};
const BOTTOM_CATS = ["Jeans", "Trousers", "Shorts"];
