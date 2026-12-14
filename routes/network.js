// Trips, drivers and vehicles kept inside each company's own records
// (users/{uid}/ledgers|drivers|fleet). Read 100 at a time ("Load more"),
// so opening a page never reads the whole database.
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {can} = require("../lib/roles");
const {last4} = require("../lib/mask");
const {TRIP_PHASES, TRIP_PHASE_KEYS, ACTIVE_PHASES} = require("../lib/catalog");
const {str, int, iso, bad, notFound} = require("../lib/http");
const {syncReputation} = require("../lib/reputation");
const {verifier} = require("../lib/verify");
const {VerifyError} = require("../lib/surepass");

const r = express.Router();
const SAFE = /^[A-Za-z0-9_-]{1,128}$/;
const PAGE = 100;

// One page of users/*/{coll}, or of one company's {coll}.
async function pageOf(coll, req) {
  const uid = str(req.query.uid, 128);
  const after = str(req.query.after, 400);
  const size = int(req.query.size, {min: 10, max: 200, def: PAGE});
  let q;
  if (uid) {
    if (!SAFE.test(uid)) throw bad("Invalid account id.");
    q = db.collection("users").doc(uid).collection(coll);
  } else {
    q = db.collectionGroup(coll);
  }
  if (after) {
    if (!/^users\/[A-Za-z0-9_-]+\/(ledgers|drivers|fleet)\/[^/]+$/.test(after)) throw bad("Bad page marker.");
    const snap = await db.doc(after).get();
    if (snap.exists) q = q.startAfter(snap);
  }
  const snap = await q.limit(size).get();
  const docs = snap.docs.filter((d) => {
    const p = d.ref.path.split("/");
    return p.length === 4 && p[0] === "users" && p[2] === coll;
  });
  const next = snap.docs.length === size ? snap.docs[snap.docs.length - 1].ref.path : "";
  return {docs, next};
}

// Company names for the owners on this page (one read per company).
async function names(docs) {
  const uids = [...new Set(docs.map((d) => d.ref.path.split("/")[1]))];
  if (!uids.length) return {};
  const snaps = await db.getAll(...uids.map((u) => db.collection("users").doc(u)));
  const out = {};
  snaps.forEach((s) => (out[s.id] = s.exists ? s.get("companyName") || "" : "(deleted)"));
  return out;
}

const phaseName = (k) => (TRIP_PHASES.find((p) => p.key === (k || "")) || {name: k}).name;
// Older trips have no stage but may be "in transit": treat them as Dispatched.
const stageOf = (x) => x.tripPhase || (x.isInTransit ? "dispatched" : "");
const hasPhoto = (v) => typeof v === "string" && v.startsWith("cloud:");
function times(x) {
  const t = x.phaseTimes && typeof x.phaseTimes === "object" ? {...x.phaseTimes} : {};
  if (!t.dispatched && typeof x.dispatchedAt === "string" && x.dispatchedAt) t.dispatched = x.dispatchedAt;
  return t;
}

// ── Trips ──
r.get("/trips", allow("network.view"), async (req, res) => {
  const {docs, next} = await pageOf("ledgers", req);
  const owners = await names(docs);
  res.json({next, rows: docs.map((d) => {
    const x = d.data();
    const uid = d.ref.path.split("/")[1];
    return {
      id: d.id, uid, company: owners[uid] || "", date: x.date || "",
      partyName: x.partyName || "",
      route: x.route || [x.loadingPoint, x.unloadingPoint].filter(Boolean).join(" → "),
      vehicleNo: x.vehicleNo || "", driverName: x.driverName || "",
      material: x.materialName || "", eWayBillNo: x.eWayBillNo || "",
      freightBilled: Number(x.freightBilled) || 0, paymentReceived: Number(x.paymentReceived) || 0,
      phase: stageOf(x), phaseName: phaseName(stageOf(x)), phaseTimes: times(x),
      loadPhoto: hasPhoto(x.loadingDocPath), unloadPhoto: hasPhoto(x.unloadingLrPath),
    };
  })});
});

// ── Loaded / in transit: every vehicle on a trip right now ──
r.get("/intransit", allow("network.view"), async (req, res) => {
  const uid = str(req.query.uid, 128);
  if (uid && !SAFE.test(uid)) throw bad("Invalid account id.");
  const base = uid ? db.collection("users").doc(uid).collection("ledgers") : db.collectionGroup("ledgers");
  const snap = await base.where("isInTransit", "==", true).limit(1000).get();
  const docs = snap.docs.filter((d) => d.ref.path.startsWith("users/"));
  const owners = await names(docs);
  const now = Date.now();
  const rows = docs.map((d) => {
    const x = d.data();
    const o = d.ref.path.split("/")[1];
    const phase = stageOf(x);
    const t = times(x);
    const since = t[phase] || "";
    const sinceMs = Date.parse(since);
    const etaMs = Date.parse(x.estimatedArrival || "");
    return {id: d.id, uid: o, company: owners[o] || "", vehicleNo: x.vehicleNo || "", driverName: x.driverName || "",
      route: x.route || [x.loadingPoint, x.unloadingPoint].filter(Boolean).join(" → "),
      partyName: x.partyName || "", material: x.materialName || "", phase, phaseName: phaseName(phase),
      phaseTimes: t, since, hoursInStage: Number.isNaN(sinceMs) ? null : Math.round((now - sinceMs) / 36e5 * 10) / 10,
      eta: x.estimatedArrival || "", overdue: !Number.isNaN(etaMs) && etaMs < now,
      loadPhoto: hasPhoto(x.loadingDocPath), unloadPhoto: hasPhoto(x.unloadingLrPath),
      byDriver: x.lastStageBy === "driver"};
  }).sort((a, b) => (b.overdue - a.overdue) || ((b.hoursInStage || 0) - (a.hoursInStage || 0)));
  const byStage = Object.fromEntries(ACTIVE_PHASES.map((k) => [k, rows.filter((x) => x.phase === k).length]));
  res.json({rows, byStage, overdue: rows.filter((x) => x.overdue).length, capped: snap.size >= 1000});
});

// A loading / unloading photo taken in the app (owner or driver).
r.get("/trips/:uid/:id/photo/:stage", allow("network.view"), async (req, res) => {
  const {uid, id, stage} = req.params;
  if (!SAFE.test(uid) || !SAFE.test(id) || !["loading_docs_uploaded", "unloading_docs_uploaded"].includes(stage)) {
    throw bad("Unknown photo.");
  }
  const s = await db.collection("users").doc(uid).collection("tripPhotos").doc(`${id}_${stage}`).get();
  if (!s.exists || !s.get("b64")) throw notFound("No photo for this stage.");
  await audit(req, "trip_photo_viewed", {uid, tripId: id, stage});
  res.json({b64: s.get("b64"), by: s.get("by") || "", driverName: s.get("driverName") || "", at: iso(s.get("at"))});
});

// Super admin only, with a written reason; before/after go to the audit log.
r.put("/trips/:uid/:id", allow("trips.edit"), async (req, res) => {
  const {uid, id} = req.params;
  if (!SAFE.test(uid) || !SAFE.test(id)) throw bad("Invalid trip.");
  const b = req.body || {};
  const reason = str(b.reason, 300);
  if (reason.length < 10) throw bad("Please write a clear reason (at least 10 characters). It goes into the audit log.");
  const ref = db.collection("users").doc(uid).collection("ledgers").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Trip not found.");
  const before = snap.data();
  const change = {};
  if (b.tripPhase !== undefined) {
    if (!TRIP_PHASE_KEYS.includes(b.tripPhase)) throw bad("Unknown trip stage.");
    change.tripPhase = b.tripPhase;
    change.isInTransit = ACTIVE_PHASES.includes(b.tripPhase);
    if (b.tripPhase) change[`phaseTimes.${b.tripPhase}`] = new Date().toISOString();
  }
  for (const k of ["freightBilled", "paymentReceived"]) {
    if (b[k] !== undefined) {
      const n = Number(b[k]);
      if (!Number.isFinite(n) || n < 0 || n > 1e9) throw bad("Amounts must be between ₹0 and ₹100 crore.");
      change[k] = Math.round(n * 100) / 100;
    }
  }
  if (b.vehicleNo !== undefined) change.vehicleNo = str(b.vehicleNo, 20).toUpperCase();
  const keys = Object.keys(change).filter((k) => k !== "isInTransit" && !k.startsWith("phaseTimes.") && before[k] !== change[k]);
  if (!keys.length) throw bad("Nothing changed.");
  await ref.update({...change, adminEdit: {by: req.staff.email, reason, atMs: Date.now()}});
  await audit(req, "trip_edited", {uid, tripId: id, reason,
    before: Object.fromEntries(keys.map((k) => [k, before[k] ?? null])),
    after: Object.fromEntries(keys.map((k) => [k, change[k]]))});
  res.json({ok: true});
});

// ── Drivers ──
r.get("/drivers", allow("network.view"), async (req, res) => {
  const {docs, next} = await pageOf("drivers", req);
  const owners = await names(docs);
  const pii = can(req.staff.role, "users.pii");
  const vrefs = docs.map((d) => db.collection("verifications")
      .doc(`dl__${d.ref.path.split("/")[1]}__driver_${d.id}`));
  const vs = vrefs.length ? await db.getAll(...vrefs) : [];
  res.json({next, rows: docs.map((d, i) => {
    const x = d.data();
    const uid = d.ref.path.split("/")[1];
    const v = vs[i] && vs[i].exists ? vs[i].data() : null;
    return {
      id: d.id, uid, company: owners[uid] || "", name: x.name || "",
      phone: pii ? x.phone || "" : last4(x.phone), dlNum: pii ? x.dlNum || "" : last4(x.dlNum),
      hasDob: !!x.dob, salary: Number(x.monthlySalary) || 0,
      trustPoints: x.trustPoints ?? 100, violations: (x.violations || []).length,
      isBlacklisted: x.isBlacklisted === true, blacklistReason: x.blacklistReason || "",
      isVerifiedBadge: x.isVerifiedBadge === true,
      dlCheck: v ? {status: v.status, validUpto: (v.summary || {}).validUpto || ""} : null,
    };
  })});
});

r.put("/drivers/:uid/:id", allow("drivers.edit"), async (req, res) => {
  const {uid, id} = req.params;
  if (!SAFE.test(uid) || !SAFE.test(id)) throw bad("Invalid driver.");
  const b = req.body || {};
  const ref = db.collection("users").doc(uid).collection("drivers").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Driver not found.");
  const change = {};
  if (b.isBlacklisted !== undefined) {
    change.isBlacklisted = b.isBlacklisted === true;
    change.blacklistReason = change.isBlacklisted ? str(b.blacklistReason, 300) : "";
    if (change.isBlacklisted && !change.blacklistReason) throw bad("Please give a reason. The fleet owner sees it.");
  }
  if (b.isVerifiedBadge !== undefined) change.isVerifiedBadge = b.isVerifiedBadge === true;
  if (b.trustPoints !== undefined) change.trustPoints = int(b.trustPoints, {min: 0, max: 100, def: 100});
  if (!Object.keys(change).length) throw bad("Nothing changed.");
  await ref.update({...change, updatedAt: FieldValue.serverTimestamp()});
  // Keep the shared reputation other companies see in step.
  await syncReputation({...snap.data(), ...change});
  await audit(req, "driver_updated", {uid, driverId: id, ...change});
  res.json({ok: true});
});

// ── Vehicles (with document expiry from the app and from Surepass) ──
function docExpiry(docs, word) {
  const d = (docs || []).find((x) => String(x.name || "").toLowerCase().includes(word));
  const v = d ? String(d.expiryDate || "") : "";
  return v && v !== "Pending" ? v : "";
}
r.get("/vehicles", allow("network.view"), async (req, res) => {
  const {docs, next} = await pageOf("fleet", req);
  const owners = await names(docs);
  const vrefs = docs.map((d) => db.collection("verifications")
      .doc(`rc__${d.ref.path.split("/")[1]}__fleet_${d.id}`));
  const vs = vrefs.length ? await db.getAll(...vrefs) : [];
  res.json({next, rows: docs.map((d, i) => {
    const x = d.data();
    const uid = d.ref.path.split("/")[1];
    const v = vs[i] && vs[i].exists ? vs[i].data() : null;
    const s = v ? v.summary || {} : {};
    return {
      id: d.id, uid, company: owners[uid] || "", number: x.number || "", type: x.type || "",
      payload: x.payload || "", fuelType: x.fuelType || "", ownerName: x.ownerName || "",
      docs: (x.docs || []).filter((dd) => dd && dd.name).map((dd) => ({name: String(dd.name).slice(0, 60),
        uploaded: dd.isUploaded === true, expiry: dd.expiryDate && dd.expiryDate !== "Pending" ? String(dd.expiryDate) : ""})),
      app: {insurance: docExpiry(x.docs, "insur"), fitness: docExpiry(x.docs, "fitness"),
        permit: docExpiry(x.docs, "permit"), puc: docExpiry(x.docs, "puc")},
      rto: v ? {insurance: s.insuranceUpto || "", fitness: s.fitnessUpto || "",
        permit: s.permitUpto || "", puc: s.puccUpto || ""} : null,
      rcCheck: v ? {status: v.status, alerts: v.alerts || [], checkedAt: iso(v.checkedAt)} : null,
    };
  })});
});

// Pending traffic challans for one vehicle (Surepass; switch in Document checks).
r.post("/vehicles/:uid/:id/challan", allow("verify.run"), async (req, res) => {
  const {uid, id} = req.params;
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(uid) || !/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw bad("Invalid vehicle.");
  const v = await db.collection("users").doc(uid).collection("fleet").doc(id).get();
  if (!v.exists || !v.get("number")) throw bad("This vehicle has no number saved.");
  try {
    const out = await verifier.lookup("challan", {number: v.get("number")});
    await audit(req, "challan_check", {uid, vehicleId: id, found: out.found, fromCache: out.fromCache,
      pending: (out.summary || {}).pendingCount || 0});
    res.json(out);
  } catch (e) {
    if (e instanceof VerifyError) throw bad(e.message);
    throw e;
  }
});

module.exports = r;
