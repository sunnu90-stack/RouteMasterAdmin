// Companies (app accounts): search, plan, hold, per-company feature
// switches, and account deletion for verified requests.
const express = require("express");
const {admin, db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {can} = require("../lib/roles");
const {profileView} = require("../lib/mask");
const {str, int, oneOf, iso, bad, notFound} = require("../lib/http");
const {FEATURE_KEYS, TIERS, USER_ROLES, ADD_ON_IDS, monthlyValue} =
  require("../lib/catalog");
const {planDate} = require("../lib/dates");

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

// Find accounts cheaply: a search runs a few exact/prefix queries instead
// of reading every account. No search = the 100 most recently updated.
function phoneVariants(q) {
  const d = q.replace(/\D/g, "");
  if (d.length < 10) return [];
  const ten = d.slice(-10);
  return [...new Set([q, ten, "+91" + ten, "+91 " + ten, "91" + ten, "0" + ten])];
}

async function findUsers(q) {
  const users = db.collection("users");
  const found = new Map();
  const add = (snap) => snap.docs.forEach((d) => found.set(d.id, d));
  const jobs = [];
  if (/^[A-Za-z0-9_-]{20,128}$/.test(q)) {
    jobs.push(users.doc(q).get().then((d) => d.exists && found.set(d.id, d)));
  }
  const phones = phoneVariants(q);
  if (phones.length) jobs.push(users.where("phone", "in", phones.slice(0, 10)).limit(20).get().then(add));
  const up = q.toUpperCase().replace(/\s/g, "");
  if (/^\d{2}[A-Z]{5}\d{4}/.test(up)) jobs.push(users.where("gstin", "==", up).limit(20).get().then(add));
  if (q.includes("@")) jobs.push(users.where("email", "==", q.toLowerCase()).limit(20).get().then(add));
  if (!phones.length && q.length >= 2) {
    const forms = [...new Set([q, q.charAt(0).toUpperCase() + q.slice(1), q.toUpperCase(),
      q.replace(/\b\w/g, (c) => c.toUpperCase())])];
    for (const f of forms) {
      jobs.push(users.where("companyName", ">=", f).where("companyName", "<", f + "\uf8ff")
          .limit(30).get().then(add));
    }
  }
  await Promise.all(jobs);
  return [...found.values()];
}

r.get("/", allow("users.view"), async (req, res) => {
  const q = str(req.query.q, 80).trim();
  const tier = req.query.tier === undefined || req.query.tier === "" ?
    null : int(req.query.tier, {min: 0, max: 3});
  const status = oneOf(req.query.status, ["active", "suspended", ""], "");
  const showPii = can(req.staff.role, "users.pii");
  let docs;
  let onHold = null;
  if (q) {
    docs = await findUsers(q);
  } else if (status === "suspended") {
    onHold = await db.collection("accountControl").where("status", "==", "suspended").limit(200).get();
    const refs = onHold.docs.map((d) => db.collection("users").doc(d.id));
    docs = refs.length ? (await db.getAll(...refs)).filter((d) => d.exists) : [];
  } else if (tier !== null) {
    docs = (await db.collection("users").where("subscription.tier", "==", tier).limit(200).get()).docs;
  } else {
    docs = (await db.collection("users").orderBy("updatedAt", "desc").limit(100).get()).docs;
  }
  const refs = docs.map((d) => db.collection("accountControl").doc(d.id));
  const ctl = refs.length ? await db.getAll(...refs) : [];
  let rows = docs.map((d, i) => {
    const u = d.data();
    const sub = u.subscription || {};
    const c = ctl[i] && ctl[i].exists ? ctl[i].data() : {};
    return {
      uid: d.id,
      ...profileView(u, showPii),
      role: USER_ROLES[u.role] || "",
      tier: Number.isInteger(sub.tier) ? sub.tier : 0,
      tierName: TIERS[sub.tier] || TIERS[0],
      addOns: Array.isArray(sub.addOns) ? sub.addOns : [],
      monthly: monthlyValue(sub),
      expiryDate: planDate(sub.expiryDate),
      status: c.status || "active",
      featuresOff: Object.entries(c.features || {})
          .filter(([, v]) => v === false).map(([k]) => k),
      updatedAt: iso(u.updatedAt),
    };
  });
  if (tier !== null) rows = rows.filter((x) => x.tier === tier);
  if (status) rows = rows.filter((x) => x.status === status);
  rows.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  res.json({total: rows.length, rows, limited: !q && !status && tier === null});
});

// Phone / id → account (for quick plan changes and manual payments).
r.get("/lookup/one", allow("users.view"), async (req, res) => {
  const q = str(req.query.q, 80).trim();
  if (!q) throw bad("Enter a phone number or account id.");
  const docs = (await findUsers(q)).filter((d) =>
    d.id === q || phoneVariants(q).includes(String(d.get("phone") || "")));
  if (!docs.length) throw notFound("No account with that phone number or id.");
  if (docs.length > 1) throw bad("More than one account matches. Use the account id.");
  const d = docs[0];
  const sub = d.get("subscription") || {};
  res.json({uid: d.id, companyName: d.get("companyName") || "", tier: sub.tier || 0,
    tierName: TIERS[sub.tier] || TIERS[0]});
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
    role: USER_ROLES[u.get("role")] || "",
    subscription: {tier: sub.tier || 0, tierName: TIERS[sub.tier] || TIERS[0],
      expiryDate: planDate(sub.expiryDate), tripsUsedThisMonth: sub.tripsUsedThisMonth || 0,
      addOns: Array.isArray(sub.addOns) ? sub.addOns : [],
      extraUsers: sub.extraUsers || 0, extraVehicleBlocks: sub.extraVehicleBlocks || 0,
      monthly: monthlyValue(sub)},
    control: {status: ctl.status || "active", reason: ctl.reason || "",
      features: ctl.features || {}, updatedAt: iso(ctl.updatedAt),
      updatedBy: ctl.updatedBy || ""},
    counts: {trips, vehicles, drivers, loads, kredx},
    consents: consents.docs.map((d) => ({version: d.id,
      purposes: d.get("purposes") || {}, grantedAt: iso(d.get("grantedAt"))})),
    auth: authInfo,
    appInfo: u.get("appInfo") || null,
  });
});

// Change plan. The app listens to users/{uid}.subscription.tier and
// switches plan instantly.
r.put("/:uid/plan", allow("users.edit"), async (req, res) => {
  const uid = checkUid(req.params.uid);
  const b = req.body || {};
  const tier = int(b.tier, {min: 0, max: 3, def: -1});
  if (tier < 0) throw bad("Choose a plan.");
  const expiryDate = planDate(b.expiryDate);
  if (str(b.expiryDate, 12) && !expiryDate) throw bad("Expiry date must look like 2027-03-31.");
  const ref = db.collection("users").doc(uid);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Account not found.");
  const sub = {tier, expiryDate};
  if (Array.isArray(b.addOns)) sub.addOns = [...new Set(b.addOns.filter((x) => ADD_ON_IDS.includes(x)))];
  if (b.extraUsers !== undefined) sub.extraUsers = int(b.extraUsers, {min: 0, max: 500, def: 0});
  if (b.extraVehicleBlocks !== undefined) {
    sub.extraVehicleBlocks = int(b.extraVehicleBlocks, {min: 0, max: 500, def: 0});
  }
  await ref.set({subscription: sub, updatedAt: FieldValue.serverTimestamp()}, {merge: true});
  await audit(req, "user_plan_changed", {uid, tier: TIERS[tier], expiryDate,
    addOns: sub.addOns, extraUsers: sub.extraUsers, extraVehicleBlocks: sub.extraVehicleBlocks,
    before: {tier: (snap.get("subscription") || {}).tier ?? 0}});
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

// ── Company team members (staff logins a fleet owner added in the app's
// Operations hub: users/{uid}/staff/{phone10} + staffInvites/{phone10}) ──
r.get("/:uid/team", allow("users.view"), async (req, res) => {
  const uid = checkUid(req.params.uid);
  const snap = await db.collection("users").doc(uid).collection("staff").limit(200).get();
  const showPii = can(req.staff.role, "users.pii");
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, name: x.name || "", phone: showPii ? (x.phone10 || d.id) : "••••" + String(x.phone10 || d.id).slice(-4),
      role: x.role || "viewer", status: x.status || "invited", joined: !!x.memberUid,
      invitedAt: iso(x.invitedAt), removedAt: iso(x.removedAt)};
  }));
});

r.put("/:uid/team/:member", allow("team.edit"), async (req, res) => {
  const uid = checkUid(req.params.uid);
  const p10 = String(req.params.member || "").replace(/\D/g, "").slice(-10);
  if (p10.length !== 10) throw bad("Invalid team member.");
  if ((req.body || {}).action !== "remove") throw bad("Only removal is supported.");
  const ref = db.collection("users").doc(uid).collection("staff").doc(p10);
  const s = await ref.get();
  if (!s.exists) throw notFound("Team member not found.");
  const inv = await db.collection("staffInvites").doc(p10).get();
  if (inv.exists && inv.get("ownerUid") === uid) await inv.ref.delete();
  const memberUid = s.get("memberUid");
  if (memberUid) {
    await admin.auth().setCustomUserClaims(memberUid, null);
    await admin.auth().revokeRefreshTokens(memberUid);
  }
  await ref.set({status: "removed", removedAt: FieldValue.serverTimestamp(), removedBy: req.staff.email}, {merge: true});
  await audit(req, "team_member_removed", {uid, member: "••••" + p10.slice(-4), memberUid: memberUid || ""});
  res.json({ok: true});
});

module.exports = r;
