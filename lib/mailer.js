// Sends email from a Gmail account using an "app password".
// Secrets (Secret Manager → Cloud Run env): GMAIL_USER, GMAIL_APP_PASSWORD.
// "NOT_SET" or empty = email is off (sign-in codes are skipped and the
// console shows a red warning).
const nodemailer = require("nodemailer");

let transport = null;
const clean = (v) => String(v || "").trim();

function configured() {
  const u = clean(process.env.GMAIL_USER);
  const p = clean(process.env.GMAIL_APP_PASSWORD).replace(/\s/g, "");
  return !!(u && p && u !== "NOT_SET" && p !== "NOT_SET");
}

async function send({to, subject, text, html}) {
  // Tests replace this hook to capture mail instead of sending it.
  if (typeof global.__testMailHook === "function") return global.__testMailHook({to, subject, text});
  if (!configured()) throw new Error("Email sender isn't set up.");
  if (!transport) {
    transport = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true,
      auth: {user: clean(process.env.GMAIL_USER),
        pass: clean(process.env.GMAIL_APP_PASSWORD).replace(/\s/g, "")},
    });
  }
  await transport.sendMail({from: `"NavGati Admin" <${clean(process.env.GMAIL_USER)}>`,
    to, subject, text, html});
}

module.exports = {configured, send};
