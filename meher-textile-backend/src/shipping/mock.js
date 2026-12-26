// shipping/mock.js — SIMULATED courier for development. Nothing is booked and the results are labelled as demo.
const { isPin } = require("./common");
module.exports = {
  name: "mock", mock: true, configured: () => true,
  async checkPin(pin) { return { serviceable: isPin(pin), etaDays: isPin(pin) ? 2 + (Number(pin[0]) % 4) : null, mock: true }; },
  async createShipment(order) { return { awb: `MOCK${order.id}${String(Date.now()).slice(-6)}`, courier: "Mock Courier (demo)" }; },
  async track(awb) { return { status: "in_transit", label: "Demo: shipment in transit", events: [{ date: new Date().toISOString(), activity: "Demo tracking event", location: "Demo hub" }] }; }
};
