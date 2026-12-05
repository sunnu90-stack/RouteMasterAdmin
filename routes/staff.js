// Staff accounts for this console (super admin only).
const express = require("express");
const crypto = require("crypto");
const {admin, db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {ROLES, ROLE_LABELS} = require("../lib/roles");
const {str, oneOf, iso, bad, notFound} = require("../lib/http");

const r = express.Router();
r.use(allow("staff.manage"));

r.get("/", async (_req, res) => {
  const snap = await db.collection("staff").get();
  res.json(snap.docs.map((d) => ({uid: d.id, name: d.get("name") || "",
    email: d.get("email") || "", role: d.get("role"), roleLabel: ROLE_LABELS[d.get("role")],
    active: d.get("active") !== false, createdAt: iso(d.get("createdAt"))}))
      .sort((a, b) => a.email.localeCompare(b.email)));
});

// Add a staff member. Returns a one-time "set your password" link for the
// super admin to share privately (WhatsApp/email).
r.post("/", async (req, res) => {
  const email = str(req.body && req.body.email, 160).toLowerCase();
  const name = str(req.body && req.body.name, 100);
  const role = oneOf(req.body && req.body.role, ROLES, "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad("Enter a valid email.");
  if (!role) throw bad("Choose a role.");
  let user;
  try {
    user = await admin.auth().getUserByEmail(email);
  } catch (e) {
    if (e.code !== "auth/user-not-found") throw e;
    user = await admin.auth().createUser({email, displayName: name,
      password: crypto.randomBytes(24).toString("base64url")});
  }
  await db.collection("staff").doc(user.uid).set({email, name, role, active: true,
    createdAt: FieldValue.serverTimestamp(), createdBy: req.staff.email}, {merge: true});
  const link = await admin.auth().generatePasswordResetLink(email);
  await audit(req, "staff_added", {uid: user.uid, email, role});
  res.json({ok: true, uid: user.uid, setPasswordLink: link});
});

r.put("/:uid", async (req, res) => {
  const uid = req.params.uid;
  const ref = db.collection("staff").doc(uid);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Staff member not found.");
  const role = oneOf(req.body && req.body.role, ROLES, snap.get("role"));
  const active = req.body && req.body.active === false ? false : true;
  if (uid === req.staff.uid && (role !== "superadmin" || !active)) {
    throw bad("You can't remove your own super admin access.");
  }
  await ref.set({role, active, updatedAt: FieldValue.serverTimestamp(),
    updatedBy: req.staff.email}, {merge: true});
  if (!active) await admin.auth().revokeRefreshTokens(uid).catch(() => {});
  await audit(req, "staff_updated", {uid, role, active});
  res.json({ok: true});
});

r.post("/:uid/password-link", async (req, res) => {
  const snap = await db.collection("staff").doc(req.params.uid).get();
  if (!snap.exists) throw notFound("Staff member not found.");
  const link = await admin.auth().generatePasswordResetLink(snap.get("email"));
  await audit(req, "staff_password_link", {uid: req.params.uid});
  res.json({ok: true, setPasswordLink: link});
});

module.exports = r;
