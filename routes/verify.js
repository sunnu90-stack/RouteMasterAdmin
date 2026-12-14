// Surepass verification centre: results, re-checks, one-off lookups,
// monthly cap and settings. Every paid call passes the shared cap.
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {verifier} = require("../lib/verify");
const {VERIFY_TYPES, REVIEW_STATUSES, VerifyError, subjectsFor} = require("../lib/surepass");
const {str, int, oneOf, iso, bad, notFound} = require("../lib/http");

const r = express.Router();
const SAFE = /^[A-Za-z0-9_-]{1,160}$/;
const AUTO_TYPES = Object.keys(VERIFY_TYPES).filter((k) => VERIFY_TYPES[k].auto);

function row(d) {
  const x = d.data();
  return {
    id: d.id, type: x.type, typeName: x.typeName || (VERIFY_TYPES[x.type] || {}).name || x.type,
    uid: x.uid || "", subjectId: x.subjectId || "", label: x.label || "",
    status: x.status, needsReview: !!x.needsReview, shown: x.shown || "",
    summary: x.summary || {}, alerts: x.alerts || [], nameCheck: x.nameCheck || null,
    message: x.message || "", fromCache: !!x.fromCache, mode: x.mode || "",
    source: x.source || "", checkedBy: x.checkedBy || "",
    checkedAt: iso(x.checkedAt) || (x.checkedAtMs ? new Date(x.checkedAtMs).toISOString() : ""),
    review: x.review ? {...x.review, at: iso(x.review.at)} : null,
    lastAttempt: x.lastAttempt || null,
  };
}

// Status, this month's usage, settings.
r.get("/status", allow("verify.view"), async (_req, res) => {
  res.json(await verifier.usage());
});

r.put("/settings", allow("verify.settings"), async (req, res) => {
  const b = req.body || {};
  const cur = await verifier.settings();
  const auto = {};
  for (const k of AUTO_TYPES) auto[k] = b.auto && b.auto[k] !== undefined ? b.auto[k] === true : cur.auto[k];
  const data = {
    mode: oneOf(b.mode, ["sandbox", "live"], cur.mode),
    monthlyCap: int(b.monthlyCap, {min: 0, max: 5000, def: cur.monthlyCap}),
    paused: b.paused === undefined ? !!cur.paused : b.paused === true,
    auto, updatedBy: req.staff.email, updatedAt: FieldValue.serverTimestamp(),
    challan: {
      enabled: b.challan && b.challan.enabled !== undefined ? b.challan.enabled === true : !!cur.challan.enabled,
      path: b.challan && b.challan.path !== undefined ? str(b.challan.path, 120) || cur.challan.path : cur.challan.path,
    },
  };
  if (!/^\/api\/v1\/[A-Za-z0-9/_-]+$/.test(data.challan.path)) throw bad("The challan path should look like /api/v1/...");
  await db.collection("verifySettings").doc("main").set(data, {merge: true});
  await audit(req, "verify_settings_changed", {mode: data.mode, monthlyCap: data.monthlyCap,
    paused: data.paused, auto});
  res.json({ok: true});
});

// Results. ?view=review (default) | all ; &type= ; &uid=
r.get("/results", allow("verify.view"), async (req, res) => {
  const view = oneOf(req.query.view, ["review", "all"], "review");
  const type = oneOf(req.query.type, Object.keys(VERIFY_TYPES), "");
  const uid = SAFE.test(str(req.query.uid, 160)) ? str(req.query.uid, 160) : "";
  let q = db.collection("verifications");
  if (uid) q = q.where("uid", "==", uid);
  else if (view === "review") q = q.where("needsReview", "==", true);
  else if (type) q = q.where("type", "==", type);
  const snap = await q.limit(300).get();
  let rows = snap.docs.map(row);
  if (type) rows = rows.filter((x) => x.type === type);
  if (view === "review" && uid) rows = rows.filter((x) => x.needsReview);
  rows.sort((a, b) => (b.checkedAt || "").localeCompare(a.checkedAt || ""));
  res.json(rows);
});

// Find what to check for a record and the inputs to use.
async function subjectInputs(uid, subjectId) {
  if (uid === "global" || subjectId.startsWith("party_")) {
    const pid = subjectId.replace(/^party_/, "");
    const p = await db.collection("partyTrust").doc(pid).get();
    if (!p.exists) throw notFound("Party not found.");
    return subjectsFor("party", p.data(), {uid, id: pid});
  }
  const u = await db.collection("users").doc(uid).get();
  if (!u.exists) throw notFound("Account not found.");
  const companyName = u.get("companyName") || "";
  if (subjectId === "profile") return subjectsFor("profile", u.data(), {uid, id: uid, companyName});
  const m = subjectId.match(/^(fleet|driver)_(.+)$/);
  if (!m) throw bad("Unknown record.");
  const coll = m[1] === "fleet" ? "fleet" : "drivers";
  const d = await db.collection("users").doc(uid).collection(coll).doc(m[2]).get();
  if (!d.exists) throw notFound("Record not found. It may have been deleted.");
  return subjectsFor(m[1] === "fleet" ? "vehicle" : "driver", d.data(),
      {uid, id: m[2], companyName});
}

// Re-check one record now (always a fresh, paid call unless `useCache`).
// Staff may fill a missing date of birth or IFSC.
r.post("/run", allow("verify.run"), async (req, res) => {
  const b = req.body || {};
  const type = oneOf(b.type, Object.keys(VERIFY_TYPES), "");
  const uid = str(b.uid, 160);
  const subjectId = str(b.subjectId, 160);
  if (!type || type === "aadhaar") throw bad("Choose what to check. Aadhaar can only be checked from the app with the holder's OTP.");
  if (!SAFE.test(uid) || !SAFE.test(subjectId)) throw bad("Invalid record.");
  const subj = (await subjectInputs(uid, subjectId)).find((s) => s.type === type);
  if (!subj) throw bad("This record has no number to check for that type.");
  if (b.dob) subj.input.dob = str(b.dob, 10);
  if (b.ifsc) subj.input.ifsc = str(b.ifsc, 11);
  const out = await verifier.verifySubject({...subj, uid, source: "manual",
    by: req.staff.email, fresh: b.useCache !== true});
  await audit(req, "verify_rechecked", {type, uid, subjectId, status: out.status});
  res.json(out);
});

// Check every record of one company that has never been checked.
r.post("/company/:uid", allow("verify.run"), async (req, res) => {
  const uid = str(req.params.uid, 160);
  if (!SAFE.test(uid)) throw bad("Invalid account id.");
  const u = await db.collection("users").doc(uid).get();
  if (!u.exists) throw notFound("Account not found.");
  const companyName = u.get("companyName") || "";
  const [fleet, drivers, done] = await Promise.all([
    db.collection("users").doc(uid).collection("fleet").limit(200).get(),
    db.collection("users").doc(uid).collection("drivers").limit(200).get(),
    db.collection("verifications").where("uid", "==", uid).get(),
  ]);
  const have = new Set(done.docs.map((d) => d.id));
  let subjects = subjectsFor("profile", u.data(), {uid, id: uid, companyName});
  fleet.forEach((d) => (subjects = subjects.concat(subjectsFor("vehicle", d.data(), {uid, id: d.id, companyName}))));
  drivers.forEach((d) => (subjects = subjects.concat(subjectsFor("driver", d.data(), {uid, id: d.id, companyName}))));
  subjects = subjects.filter((s) => !have.has(`${s.type}__${uid}__${s.subjectId}`));
  const max = int((req.body || {}).max, {min: 1, max: 50, def: 20});
  const results = [];
  for (const s of subjects.slice(0, max)) {
    const out = await verifier.verifySubject({...s, uid, source: "manual-bulk", by: req.staff.email});
    results.push({type: s.type, label: s.label, status: out.status});
    if (out.status === "cap_reached" || out.status === "not_connected" || out.status === "paused") break;
  }
  await audit(req, "verify_company_scan", {uid, checked: results.length, waiting: subjects.length - results.length});
  res.json({checked: results, remaining: Math.max(0, subjects.length - results.length)});
});

// One-off lookup of a number typed in by staff (not linked to a record).
r.post("/lookup", allow("verify.run"), async (req, res) => {
  const b = req.body || {};
  const type = oneOf(b.type, Object.keys(VERIFY_TYPES).filter((k) => k !== "aadhaar"), "");
  if (!type) throw bad("Choose what to check.");
  try {
    const out = await verifier.lookup(type, {number: str(b.number, 40), dob: str(b.dob, 10),
      ifsc: str(b.ifsc, 11)});
    await audit(req, "verify_lookup", {type, shown: out.shown, found: out.found, fromCache: out.fromCache});
    res.json(out);
  } catch (e) {
    if (e instanceof VerifyError) throw bad(e.message);
    throw e;
  }
});

// A person accepts or rejects a result that needed review.
r.put("/results/:id/review", allow("verify.run"), async (req, res) => {
  const id = str(req.params.id, 400);
  const decision = oneOf((req.body || {}).decision, ["accepted", "rejected"], "");
  if (!decision) throw bad("Choose accept or reject.");
  const note = str((req.body || {}).note, 300);
  if (decision === "rejected" && !note) throw bad("Please write why it's rejected.");
  const ref = db.collection("verifications").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Result not found.");
  await ref.update({needsReview: false, review: {decision, note, by: req.staff.email,
    at: FieldValue.serverTimestamp()}});
  await audit(req, "verify_reviewed", {id, decision, note, status: snap.get("status")});
  res.json({ok: true});
});

module.exports = r;
module.exports.REVIEW_STATUSES = REVIEW_STATUSES;
