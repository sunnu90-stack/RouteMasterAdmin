// Companies (app accounts): search, plan, hold, per-company feature
// switches, and account deletion for verified requests.
const express = require("express");
const {admin, db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {can} = require("../lib/roles");
const {profileView} = require("../lib/mask");
const {str, int, oneOf, iso, bad, notFound} = require("../lib/http");
const {FEATURE_KEYS, TIERS} = require("../lib/catalog");

const r = express.Router();
const SAFE_UID = /^[A-Za-z0-9_-]{6,128}$/;

function checkUid(uid) {
  if (!SAFE_UID.test(uid)) throw bad("Invalid account id.");
  return uid;
}

async function countOf(q) {
  try {
    return (await q.count().get()).data().count;
  } catch (e) {
    return null;
  }
}

// List (up to 1,000 newest-first) with simple search and filters.
r.get("/", allow("users.view"), async (req, res) => {
  const q = str(req.query.q, 80).toLowerCase();
  const tier = req.query.tier === undefined || req.query.tier === "" ?
    null : int(req.query.tier, {min: 0, max: 3});
  const showPii = can(req.staff.role, "users.pii");
  const [usersSnap, controlSnap] = await Promise.all([
    db.collection("users").limit(1000).get(),
    db.collection("accountControl").get(),
  ]);
  const control = {};
  controlSnap.forEach((d) => (control[d.id] = d.data()));
  let rows = usersSnap.docs.map((d) => {
    const u = d.data();
    const sub = u.subscription || {};
    const c = control[d.id] || {};
    return {
      uid: d.id,
      ...profileView(u, showPii),
      tier: Number.isInteger(sub.tier) ? sub.tier : 0,
      tierName: TIERS[sub.tier] || TIERS[0],
      expiryDate: sub.expiryDate || "",
      status: c.status || "active",
      featuresOff: Object.entries(c.features || {})
          .filter(([, v]) => v === false).map(([k]) => k),
      updatedAt: iso(u.updatedAt),
      _search: [u.companyName, u.phone, u.email, u.gstin, d.id]
          .join(" ").toLowerCase(),
    };
  });
  if (q) rows = rows.filter((x) => x._search.includes(q));
  if (tier !== null) rows = rows.filter((x) => x.tier === tier);
  if (req.query.status) rows = rows.filter((x) => x.status === req.query.status);
  rows.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  rows.forEach((x) => delete x._search);
  res.json({total: rows.length, rows: rows.slice(0, 500)});
});

r.get("/:uid", allow("users.view"), async (req, res) => {
  const uid = checkUid(req.params.uid);
  const showPii = can(req.staff.role, "users.pii");
  const [u, c, consents] = await Promise.all([
    db.collection("users").doc(uid).get(),
    db.collection("accountControl").doc(uid).get(),
    db.collection("users").doc(uid).collection("consents").get(),
  ]);
  if (!u.exists) throw notFound("Account not found.");
  const base = db.collection("users").doc(uid);
  const [trips, vehicles, drivers, loads, kredx] = await Promise.all([
    countOf(base.collection("ledgers")),
    countOf(base.collection("fleet")),
    countOf(base.collection("drivers")),
    countOf(db.collection("marketLoads").where("postedByUid", "==", uid)),
    countOf(db.collection("kredxApplications").where("uid", "==", uid)),
  ]);
  let authInfo = {};
  try {
    const a = await admin.auth().getUser(uid);
    authInfo = {
      created: a.metadata.creationTime, lastSignIn: a.metadata.lastSignInTime,
      providers: a.providerData.map((p) => p.providerId), disabled: a.disabled,
    };
  } catch (e) {
    authInfo = {missing: true};
  }
  const sub = u.get("subscription") || {};
  const ctl = c.exists ? c.data() : {};
  res.json({
    uid,
    profile: profileView(u.data(), showPii),
    subscription: {tier: sub.tier || 0, tierName: TIERS[sub.tier] || TIERS[0],
      expiryDate: sub.expiryDate || "", tripsUsedThisMonth: sub.tripsUsedThisMonth || 0},
    control: {status: ctl.status || "active", reason: ctl.reason || "",
      features: ctl.features || {}, updatedAt: iso(ctl.updatedAt),
      updatedBy: ctl.updatedBy || ""},
    counts: {trips, vehicles, drivers, loads, kredx},
    consents: consents.docs.map((d) => ({version: d.id,
      purposes: d.get("purposes") || {}, grantedAt: iso(d.get("grantedAt"))})),
    auth: authInfo,
  });
});

// Change plan. The app listens to users/{uid}.subscription.tier and
// switches plan instantly.
r.put("/:uid/plan", allow("users.edit"), async (req, res) => {
  const uid = checkUid(req.params.uid);
  const tier = int(req.body && req.body.tier, {min: 0, max: 3, def: -1});
  if (tier < 0) throw bad("Choose a plan.");
  const expiryDate = str(req.body && req.body.expiryDate, 10);
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
    throw bad("Expiry date must look like 2027-03-31.");
  }
  const ref = db.collection("users").doc(uid);
  if (!(await ref.get()).exists) throw notFound("Account not found.");
  await ref.set({subscription: {tier, expiryDate},
    updatedAt: FieldValue.serverTimestamp()}, {merge: true});
  await audit(req, "user_plan_changed", {uid, tier: TIERS[tier], expiryDate});
  res.json({ok: true});
});

// Hold / release an account and switch features off for this company only.
r.put("/:uid/control", allow("users.edit"), async (req, res) => {
  const uid = checkUid(req.params.uid);
  const b = req.body || {};
  const status = oneOf(b.status, ["active", "suspended"], "active");
  const reason = str(b.reason, 300);
  if (status === "suspended" && !reason) {
    throw bad("Please give a reason. The user sees it in the app.");
  }
  const features = {};
  for (const k of FEATURE_KEYS) {
    if (b.features && b.features[k] === false) features[k] = false;
  }
  await db.collection("accountControl").doc(uid).set({
    status, reason, features,
    updatedAt: FieldValue.serverTimestamp(), updatedBy: req.staff.email,
  });
  await audit(req, "user_control_changed", {uid, status, reason,
    featuresOff: Object.keys(features)});
  res.json({ok: true});
});

// Delete an account for a verified deletion request (e.g. an email from
// the delete-account web page). Deleting the login starts the app repo's
// cleanupDeletedAccount function, which removes the account's data.
r.post("/:uid/delete", allow("account.delete"), async (req, res) => {
  const uid = checkUid(req.params.uid);
  if (str(req.body && req.body.confirm, 128) !== uid) {
    throw bad("Type the account id exactly to confirm.");
  }
  const requestId = str(req.body && req.body.requestId, 64);
  try {
    await admin.auth().deleteUser(uid);
  } catch (e) {
    if (e.code !== "auth/user-not-found") throw e;
  }
  await db.collection("accountControl").doc(uid).delete().catch(() => {});
  if (requestId) {
    await db.collection("dataRequests").doc(requestId).set({
      status: "completed", completedAt: FieldValue.serverTimestamp(),
      completedBy: req.staff.email, outcome: "Account deleted",
    }, {merge: true}).catch(() => {});
  }
  await audit(req, "user_account_deleted", {uid, requestId});
  res.json({ok: true});
});

module.exports = r;
