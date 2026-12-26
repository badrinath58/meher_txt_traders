// shipping/index.js — picks the courier by SHIPPING_MODE: "mock" (simulated), "shiprocket", "delhivery". Anything else = off.
// A live provider whose credentials are missing is treated as OFF, so the site never pretends a shipment was booked.
const providers = { mock: require("./mock"), shiprocket: require("./shiprocket"), delhivery: require("./delhivery") };
const runtime = require("../runtime");
const mode = () => runtime.get("shipping_provider", "") || process.env.SHIPPING_MODE || "off";   // admin choice first, then the environment
function active() { const p = providers[mode()]; return p && p.configured() ? p : null; }
function providerByName(name) { return providers[name] || null; }
module.exports = { mode, active, providerByName };
