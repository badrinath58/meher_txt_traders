// sms.js — real SMS through MSG91 (https://msg91.com), written from MSG91's public documentation (v5 "flow" API).
// Indian SMS must use a DLT-registered TEMPLATE: you cannot send free text. So you create templates in MSG91 and put their ids in .env:
//   MSG91_TEMPLATE_ID_OTP     a template with one variable for the code (name it in MSG91_OTP_VAR, default "var1")
//   MSG91_TEMPLATE_ID_NOTIFY  OPTIONAL template with one variable for the message text (MSG91_NOTIFY_VAR, default "var1"); without it only OTP texts are sent by SMS
// NOT yet tested against a live MSG91 account: send yourself a test OTP first.
const { http } = require("./stockmath");
const URL = "https://control.msg91.com/api/v5/flow";

// 10-digit Indian mobile -> international form MSG91 expects (91XXXXXXXXXX)
function toIndianMobile(n) {
  const d = String(n || "").replace(/\D/g, "");
  if (d.length === 10) return "91" + d;
  if (d.length === 12 && d.startsWith("91")) return d;
  throw http(400, "Not a valid Indian mobile number");
}
// The request body. Variables are named exactly as in the template.
const buildPayload = ({ templateId, mobile, vars }) => ({ template_id: templateId, short_url: "0", recipients: [{ mobiles: toIndianMobile(mobile), ...vars }] });
const configured = () => !!(process.env.MSG91_AUTH_KEY && process.env.MSG91_TEMPLATE_ID_OTP);

// meta.otp present = a verification code; otherwise a general message (needs the optional NOTIFY template)
async function sendMsg91(to, body, meta = {}) {
  if (!configured()) throw new Error("MSG91 is not configured (MSG91_AUTH_KEY and MSG91_TEMPLATE_ID_OTP)");
  let templateId, vars;
  if (meta.otp) { templateId = process.env.MSG91_TEMPLATE_ID_OTP; vars = { [process.env.MSG91_OTP_VAR || "var1"]: String(meta.otp) }; }
  else {
    if (!process.env.MSG91_TEMPLATE_ID_NOTIFY) throw new Error("No MSG91 template for general messages (MSG91_TEMPLATE_ID_NOTIFY)");
    templateId = process.env.MSG91_TEMPLATE_ID_NOTIFY; vars = { [process.env.MSG91_NOTIFY_VAR || "var1"]: String(body).slice(0, 150) };
  }
  const res = await fetch(URL, { method: "POST", signal: AbortSignal.timeout(10_000), headers: { "Content-Type": "application/json", Accept: "application/json", authkey: process.env.MSG91_AUTH_KEY }, body: JSON.stringify(buildPayload({ templateId, mobile: to, vars })) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.type !== "success") throw new Error("MSG91 did not accept the message" + (j.message ? ": " + String(j.message).slice(0, 100) : ""));   // never includes the auth key or the code
}
module.exports = { toIndianMobile, buildPayload, configured, sendMsg91 };
