// whatsapp.js — WhatsApp through Meta's Cloud API, written from Meta's documentation (template messages).
// Business-started WhatsApp messages MUST use a template that Meta has approved. Create ONE template with a single text variable
// (e.g. body "{{1}}") in your WhatsApp Business account and put its name in WHATSAPP_TEMPLATE_NAME. NOT yet tested against a live account.
const { http } = require("./stockmath");
const configured = () => !!(process.env.WHATSAPP_PHONE_NUMBER_ID && process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_TEMPLATE_NAME);
// WhatsApp rejects template text with line breaks, tabs or more than 4 spaces in a row, and limits length
const cleanText = s => String(s).replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim().slice(0, 900);
const toWaNumber = n => { const d = String(n || "").replace(/\D/g, ""); if (d.length === 10) return "91" + d; if (d.length === 12 && d.startsWith("91")) return d; throw http(400, "Not a valid Indian mobile number"); };
const buildPayload = (to, text, name, lang = "en") => ({ messaging_product: "whatsapp", recipient_type: "individual", to: toWaNumber(to), type: "template",
  template: { name, language: { code: lang }, components: [{ type: "body", parameters: [{ type: "text", text: cleanText(text) }] }] } });
async function sendWhatsApp(to, text) {
  if (!configured()) throw new Error("WhatsApp is not configured (WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TOKEN, WHATSAPP_TEMPLATE_NAME)");
  const url = `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v23.0"}/${encodeURIComponent(process.env.WHATSAPP_PHONE_NUMBER_ID)}/messages`;
  const res = await fetch(url, { method: "POST", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` },
    body: JSON.stringify(buildPayload(to, text, process.env.WHATSAPP_TEMPLATE_NAME, process.env.WHATSAPP_TEMPLATE_LANG || "en")) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("WhatsApp did not accept the message" + (j.error && j.error.message ? ": " + String(j.error.message).slice(0, 100) : ""));   // never includes the token
}
module.exports = { configured, cleanText, toWaNumber, buildPayload, sendWhatsApp };
