// Two-step sign-in: after the email + password login, a 6-digit code is
// emailed to the staff member. Valid 10 minutes, 5 tries. A verified login
// lasts 6 hours from sign-in; after that the console asks to sign in again.
const crypto = require("crypto");
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const mailer = require("../lib/mailer");
const {audit} = require("../lib/audit");
const {str, bad} = require("../lib/http");
const {SESSION_HOURS, sessionState} = require("../lib/auth");

const r = express.Router();
const CODE_MIN = 10;
const hash = (uid, code) => crypto.createHash("sha256").update(uid + ":" + code).digest("hex");
const mask = (e) => String(e || "").replace(/^(.)(.*)(@.*)$/, (_m, a, b, c) => a + "•".repeat(Math.min(6, b.length)) + c);

r.get("/status", async (req, res) => {
  const st = await sessionState(req);
  res.json({codeRequired: mailer.configured(), verified: st.verified,
    expiresAt: new Date(st.expiresAtMs).toISOString(), email: mask(req.staff.email),
    sessionHours: SESSION_HOURS});
});

r.post("/send-code", async (req, res) => {
  if (!mailer.configured()) throw bad("Email sign-in codes aren't set up yet.");
  if (!req.staff.email) throw bad("This staff account has no email address.");
  const ref = db.collection("staffCodes").doc(req.staff.uid);
  const now = Date.now();
  const prev = await ref.get();
  const p = prev.exists ? prev.data() : {};
  if (p.sentAtMs && now - p.sentAtMs < 45e3) throw bad("Please wait a few seconds before asking for another code.");
  const hourStart = p.hourStartMs && now - p.hourStartMs < 3600e3 ? p.hourStartMs : now;
  const sentThisHour = hourStart === p.hourStartMs ? (p.sentThisHour || 0) : 0;
  if (sentThisHour >= 6) throw bad("Too many codes this hour. Try again later.");
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
  await ref.set({hash: hash(req.staff.uid, code), expiresAtMs: now + CODE_MIN * 60e3, tries: 0,
    sentAtMs: now, hourStartMs: hourStart, sentThisHour: sentThisHour + 1});
  await mailer.send({to: req.staff.email, subject: `NavGati Admin sign-in code: ${code}`,
    text: `Your NavGati Admin sign-in code is ${code}\n\nIt works for ${CODE_MIN} minutes. ` +
      "If you didn't try to sign in, change your password and tell the super admin."});
  res.json({ok: true, sentTo: mask(req.staff.email)});
});

r.post("/verify-code", async (req, res) => {
  const code = str((req.body || {}).code, 10).replace(/\D/g, "");
  if (code.length !== 6) throw bad("Enter the 6-digit code.");
  const ref = db.collection("staffCodes").doc(req.staff.uid);
  const snap = await ref.get();
  if (!snap.exists || snap.get("expiresAtMs") < Date.now()) throw bad("This code has expired. Ask for a new one.");
  if ((snap.get("tries") || 0) >= 5) throw bad("Too many wrong tries. Ask for a new code.");
  if (snap.get("hash") !== hash(req.staff.uid, code)) {
    await ref.update({tries: FieldValue.increment(1)});
    throw bad("That code is wrong.");
  }
  await ref.delete();
  const st = await sessionState(req);
  await db.collection("staffSessions").doc(req.staff.uid).set({authTime: req.authTime,
    verifiedAtMs: Date.now(), expiresAtMs: st.expiresAtMs});
  await audit(req, "staff_signed_in", {method: "email_code"});
  res.json({ok: true, expiresAt: new Date(st.expiresAtMs).toISOString()});
});

module.exports = r;
