// notify.js — sending messages. Each channel has its OWN switch, so you can turn them on one at a time:
//   EMAIL_MODE = mock | smtp   (smtp = real email through any SMTP server, e.g. your email host)
//   SMS_MODE   = mock | msg91 | off   (msg91 = real SMS through MSG91, see src/sms.js)
//   WHATSAPP_MODE = mock | cloud | off  (cloud = Meta WhatsApp Cloud API, see src/whatsapp.js)
//   PUSH_MODE     = mock | webpush | off (browser notifications, see src/push.js)
// "mock": nothing leaves the server; OTP codes are the fixed demo code and outbox rows are marked "simulated".
// "off" (default for WhatsApp): nothing is queued. Any other value without a working adapter FAILS loudly instead of pretending.
const crypto = require("crypto");
const mode = ch => process.env[ch.toUpperCase() + "_MODE"] || process.env.NOTIFY_MODE || (ch === "whatsapp" || ch === "push" ? "off" : "mock");
const isMock = ch => mode(ch) === "mock";
const anyMock = () => isMock("email") || isMock("sms");
const newOtp = ch => isMock(ch) ? (process.env.DEMO_OTP || "123456") : String(crypto.randomInt(100000, 1000000));
let transporter = null;
async function smtp(to, subject, text) {
  const nodemailer = require("nodemailer");                                      // loaded only when real email is used
  transporter = transporter || nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_PORT === "465",
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  await transporter.sendMail({ from: process.env.MAIL_FROM, to, subject, text });
}
// Returns "simulated" (mock) or "sent" (a real provider accepted it). Throws if the channel cannot really send.
async function deliver(channel, to, subject, body, meta = {}) {
  const m = mode(channel);
  if (m === "mock") return "simulated";
  if (channel === "email" && m === "smtp") {
    if (!["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "MAIL_FROM"].every(k => process.env[k])) throw new Error("SMTP settings are incomplete");
    await smtp(to, subject, body); return "sent";
  }
  if (channel === "sms" && m === "msg91") { await require("./sms").sendMsg91(to, body, meta); return "sent"; }
  if (channel === "whatsapp" && m === "cloud") { await require("./whatsapp").sendWhatsApp(to, body); return "sent"; }
  if (channel === "push" && m === "webpush") { await require("./push").sendToCustomer(Number(String(to).replace("cust:", "")), { title: subject, body }); return "sent"; }
  throw new Error(`${channel} provider is not configured (mode: ${m})`);
}
const sendOtp = (channel, to, code) => deliver(channel, to, "Your verification code", `Your Meher Textile Traders code is ${code}. It expires in 10 minutes.`, { otp: code });
module.exports = { mode, isMock, anyMock, newOtp, sendOtp, deliver };
