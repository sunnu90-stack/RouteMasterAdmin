// Day-to-day operations: load board, complaints, KredX, party trust.
const express = require("express");
const {syncReputation} = require("../lib/reputation");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {str, int, oneOf, iso, bad, notFound} = require("../lib/http");
const {KREDX_STATUS, LOAD_STATUS} = require("../lib/catalog");
const {last4} = require("../lib/mask");

const r = express.Router();
const SAFE_ID = /^[A-Za-z0-9_.:-]{1,200}$/;
const id = (v) => {
  if (!SAFE_ID.test(v)) throw bad("Invalid id.");
  return v;
};

// ── Load board ──
r.get("/loads", allow("ops.view"), async (req, res) => {
  const status = req.query.status === undefined || req.query.status === "" ?
    null : int(req.query.status, {min: 0, max: 4});
  let q = db.collection("marketLoads");
  if (status !== null) q = q.where("status", "==", status);
  const snap = await q.limit(500).get();
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id, route: x.route || `${x.originCity || ""} → ${x.destCity || ""}`,
      material: x.materialType || "", vehicleType: x.vehicleType || "",
      weightTons: x.weightTons || 0, targetPrice: x.targetPrice || 0,
      status: x.status || 0, statusName: LOAD_STATUS[x.status || 0],
      postedBy: x.postedByName || "", postedByUid: x.postedByUid || x.postedBy || "",
      postedDate: x.postedDate || "", postedMs: postedMs(x.postedDate),
      bids: (x.bids || []).length, isBulk: x.isBulk === true,
      verifiedPoster: x.isVerifiedPoster === true,
      consignorApproval: x.consignorApproval || "",
    };
  });
  rows.sort((a, b) => (b.postedMs || 0) - (a.postedMs || 0));
  res.json(rows);
});

// The app stores postedDate as "d/M/yyyy" (older loads may be ISO).
function postedMs(v) {
  const s = String(v || "");
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1]);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return 0;
}

r.put("/loads/:id", allow("ops.edit"), async (req, res) => {
  const loadId = id(req.params.id);
  const b = req.body || {};
  const ref = db.collection("marketLoads").doc(loadId);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Load not found.");
  const change = {};
  if (b.targetPrice !== undefined) {
    const n = Number(b.targetPrice);
    if (!Number.isFinite(n) || n < 0 || n > 1e8) throw bad("Price must be between ₹0 and ₹10 crore.");
    change.targetPrice = n;
  }
  if (b.weightTons !== undefined) {
    const n = Number(b.weightTons);
    if (!Number.isFinite(n) || n < 0 || n > 1000) throw bad("Weight must be between 0 and 1000 tons.");
    change.weightTons = n;
  }
  if (b.status !== undefined) change.status = int(b.status, {min: 0, max: LOAD_STATUS.length - 1, def: 0});
  if (b.materialType !== undefined) change.materialType = str(b.materialType, 80);
  if (!Object.keys(change).length) throw bad("Nothing changed.");
  const before = Object.fromEntries(Object.keys(change).map((k) => [k, snap.get(k) ?? null]));
  await ref.update(change);
  await audit(req, "load_edited", {loadId, before, after: change});
  res.json({ok: true});
});

// Remove loads older than N days (default 7). Two steps: dry run, then confirm.
r.post("/loads/purge", allow("ops.edit"), async (req, res) => {
  const days = int(req.body && req.body.days, {min: 3, max: 90, def: 7});
  const cutoff = Date.now() - days * 864e5;
  const snap = await db.collection("marketLoads").limit(2000).get();
  const stale = snap.docs.filter((d) => {
    const ms = postedMs(d.get("postedDate"));
    return ms && ms < cutoff;
  });
  if (!(req.body && req.body.confirm === true)) return res.json({wouldRemove: stale.length, days});
  for (let i = 0; i < stale.length; i += 400) {
    const batch = db.batch();
    stale.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
  await audit(req, "loads_purged", {days, removed: stale.length});
  res.json({removed: stale.length, days});
});

r.delete("/loads/:id", allow("ops.edit"), async (req, res) => {
  const loadId = id(req.params.id);
  const reason = str(req.body && req.body.reason, 200);
  const ref = db.collection("marketLoads").doc(loadId);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Load not found.");
  await ref.delete();
  await audit(req, "load_removed", {loadId, route: snap.get("route") || "", reason});
  res.json({ok: true});
});

// ── Complaints (party / driver reports) ──
r.get("/complaints", allow("ops.view"), async (req, res) => {
  const status = oneOf(req.query.status, ["pending", "approved", "rejected", ""], "");
  let q = db.collection("complaints");
  if (status) q = q.where("status", "==", status);
  const snap = await q.limit(500).get();
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id, reporterName: x.reporterName || "", targetName: x.targetName || "",
      targetType: x.targetType || "", reason: x.reason || "",
      suggestedPoints: x.suggestedPoints || 0, tripId: x.tripId || "",
      vehicleNo: x.vehicleNo || "", status: x.status || "pending",
      adminNote: x.adminNote || "", submittedAt: iso(x.submittedAt),
      resolvedAt: iso(x.resolvedAt),
    };
  });
  rows.sort((a, b) => b.submittedAt.localeCompare(a.submittedAt));
  res.json(rows);
});

// Same rules as the app (FirebaseService.resolveComplaint): approving takes
// the points off the driver or party, records the violation, and
// auto-blacklists at 0 points or 3 approved demerits.
function applyPoints(data, points, reason) {
  const cur = Number.isFinite(data.trustPoints) ? data.trustPoints : 100;
  const violations = Array.isArray(data.violations) ? [...data.violations] : [];
  if (points < 0) violations.push({reason, points: Math.abs(points), date: new Date().toISOString()});
  const trustPoints = Math.max(0, Math.min(100, cur + points));
  const black = trustPoints <= 0 || violations.length >= 3;
  return {trustPoints, violations, isBlacklisted: black || data.isBlacklisted === true,
    blacklistReason: black ? (trustPoints <= 0 ? "Auto-blacklisted: trust score reached 0" :
      "Auto-blacklisted: 3 admin-approved demerits") : (data.blacklistReason || "")};
}

// Drivers a driver complaint could be about (the fleet owner who booked
// the load, matched by name).
async function driverCandidates(c) {
  let owner = "";
  if (c.tripId && SAFE_ID.test(c.tripId)) {
    const load = await db.collection("marketLoads").doc(c.tripId).get();
    if (load.exists) owner = load.get("bookedByUid") || "";
  }
  const owners = [...new Set([owner, c.targetUid, c.driverUid, c.targetId].filter((x) => x && SAFE_ID.test(x)))];
  const out = [];
  for (const o of owners) {
    const snap = await db.collection("users").doc(o).collection("drivers").limit(300).get();
    snap.forEach((d) => out.push({path: d.ref.path, name: d.get("name") || "", ownerUid: o,
      exact: String(d.get("name") || "").trim().toLowerCase() === String(c.targetName || "").trim().toLowerCase()}));
  }
  return out;
}

r.get("/complaints/:id/drivers", allow("ops.view"), async (req, res) => {
  const snap = await db.collection("complaints").doc(id(req.params.id)).get();
  if (!snap.exists) throw notFound("Complaint not found.");
  res.json(await driverCandidates(snap.data()));
});

r.put("/complaints/:id", allow("ops.edit"), async (req, res) => {
  const cid = id(req.params.id);
  const b = req.body || {};
  const status = oneOf(b.status, ["approved", "rejected"], "");
  if (!status) throw bad("Choose approve or reject.");
  const adminNote = str(b.adminNote, 500);
  const ref = db.collection("complaints").doc(cid);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Complaint not found.");
  const c = snap.data();
  if (c.status && c.status !== "pending") throw bad("This complaint was already decided.");
  const points = b.points !== undefined ? int(b.points, {min: -100, max: 100, def: 0}) :
    (Number.isInteger(c.suggestedPoints) ? c.suggestedPoints : -10);
  const reason = c.reason || adminNote || "Admin decision";
  let applied = null;
  if (status === "approved" && points !== 0) {
    const type = String(c.targetType || "").toLowerCase();
    if (type === "driver") {
      let path = str(b.driverPath, 300);
      if (!path) {
        const exact = (await driverCandidates(c)).filter((x) => x.exact);
        if (exact.length === 1) path = exact[0].path;
        else {
          return res.status(409).json({error: exact.length ?
            "More than one driver has this name. Choose the right one." :
            "Couldn't find this driver automatically. Choose the right one.", needDriver: true});
        }
      }
      if (!/^users\/[A-Za-z0-9_-]+\/drivers\/[^/]+$/.test(path)) throw bad("Invalid driver.");
      const dref = db.doc(path);
      await db.runTransaction(async (tx) => {
        const d = await tx.get(dref);
        if (!d.exists) throw notFound("Driver not found.");
        const upd = applyPoints(d.data(), points, reason);
        tx.update(dref, {...upd, updatedAt: FieldValue.serverTimestamp()});
        applied = {target: path, ...upd, violations: upd.violations.length, _driver: {...d.data(), ...upd}};
      });
      await syncReputation(applied._driver);
      delete applied._driver;
    } else if (type === "consignor" && c.targetName) {
      const owner = c.targetId || "global";
      const pref = db.collection("partyTrust").doc(`${owner}_${String(c.targetName).replace(/[^a-zA-Z0-9]/g, "_")}`);
      await db.runTransaction(async (tx) => {
        const d = await tx.get(pref);
        const upd = applyPoints(d.exists ? d.data() : {}, points, reason);
        tx.set(pref, {uid: owner, partyName: c.targetName, ...upd,
          updatedAt: FieldValue.serverTimestamp()}, {merge: true});
        applied = {target: pref.path, ...upd, violations: upd.violations.length};
      });
    }
  }
  await ref.update({status, adminNote, resolvedAt: FieldValue.serverTimestamp(),
    resolvedBy: req.staff.email, appliedPoints: status === "approved" ? points : 0});
  await audit(req, "complaint_" + status, {complaintId: cid, note: adminNote, points, applied});
  res.json({ok: true, applied});
});

// ── KredX invoice finance ──
r.get("/kredx", allow("ops.view"), async (_req, res) => {
  const snap = await db.collection("kredxApplications").limit(500).get();
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id, uid: x.uid || "", partyName: x.partyName || "",
      invoiceAmount: x.invoiceAmount || 0, requestedAmount: x.requestedAmount || 0,
      approvedAmount: x.approvedAmount || 0, tenureDays: x.tenureDays || 0,
      appliedDate: x.appliedDate || "",
      status: Number.isInteger(x.status) ? x.status : 0,
      statusName: KREDX_STATUS[x.status] || KREDX_STATUS[0],
      updatedAt: iso(x.updatedAt), deletedAccount: x.deletedAccount === true,
    };
  });
  rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  res.json(rows);
});

r.put("/kredx/:id", allow("ops.edit"), async (req, res) => {
  const appId = id(req.params.id);
  const status = int(req.body && req.body.status, {min: 0, max: 5, def: -1});
  if (status < 0) throw bad("Choose a status.");
  const ref = db.collection("kredxApplications").doc(appId);
  if (!(await ref.get()).exists) throw notFound("Application not found.");
  const update = {status, updatedAt: FieldValue.serverTimestamp(),
    updatedBy: req.staff.email};
  if (req.body && req.body.approvedAmount !== undefined) {
    update.approvedAmount = Math.max(0, Number(req.body.approvedAmount) || 0);
  }
  await ref.update(update);
  await audit(req, "kredx_status_changed", {appId, status: KREDX_STATUS[status],
    approvedAmount: update.approvedAmount});
  res.json({ok: true});
});

// ── Party trust / blacklist (private per company) ──
r.get("/trust", allow("ops.view"), async (req, res) => {
  const onlyBlacklisted = req.query.blacklisted === "1";
  let q = db.collection("partyTrust");
  if (onlyBlacklisted) q = q.where("isBlacklisted", "==", true);
  const snap = await q.limit(500).get();
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id, uid: x.uid || "", partyName: x.partyName || "",
      trustPoints: x.trustPoints ?? 100, isBlacklisted: x.isBlacklisted === true,
      blacklistReason: x.blacklistReason || "", gstin: x.gstin || "",
      phone: last4(x.phone), isVerified: x.isVerified === true,
      updatedAt: iso(x.updatedAt),
    };
  }));
});

r.put("/trust/:id", allow("ops.edit"), async (req, res) => {
  const tid = id(req.params.id);
  const b = req.body || {};
  const data = {
    isVerified: b.isVerified === true,
    isBlacklisted: b.isBlacklisted === true,
    blacklistReason: str(b.blacklistReason, 300),
    reviewedBy: req.staff.email, reviewedAt: FieldValue.serverTimestamp(),
  };
  const ref = db.collection("partyTrust").doc(tid);
  if (!(await ref.get()).exists) throw notFound("Record not found.");
  await ref.update(data);
  await audit(req, "trust_reviewed", {id: tid, isBlacklisted: data.isBlacklisted,
    isVerified: data.isVerified});
  res.json({ok: true});
});

// Blacklist a party by name for everyone (same key the app uses).
r.post("/trust", allow("ops.edit"), async (req, res) => {
  const name = str(req.body && req.body.partyName, 120);
  const reason = str(req.body && req.body.reason, 300);
  if (!name) throw bad("Enter the party name exactly as it appears in the app.");
  if (!reason) throw bad("Please give a reason.");
  const ref = db.collection("partyTrust").doc("global_" + name.replace(/[^a-zA-Z0-9]/g, "_"));
  await ref.set({uid: "global", partyName: name, trustPoints: 0, isBlacklisted: true,
    blacklistReason: reason, reviewedBy: req.staff.email,
    updatedAt: FieldValue.serverTimestamp()}, {merge: true});
  await audit(req, "party_blacklisted", {partyName: name, reason});
  res.json({ok: true, id: ref.id});
});

// What's happening: dispatch events and newest market loads.
r.get("/activity", allow("ops.view"), async (_req, res) => {
  const [ev, loads] = await Promise.all([
    db.collection("loadEvents").orderBy("timestamp", "desc").limit(60).get()
        .catch(() => db.collection("loadEvents").limit(60).get()),
    db.collection("marketLoads").limit(300).get(),
  ]);
  const events = ev.docs.map((d) => {
    const x = d.data();
    return {id: d.id, status: x.status || "", vehicleNo: x.vehicleNo || "", route: x.route || "",
      driverName: x.driverName || "", material: x.materialName || "",
      freight: Number(x.freightAmount) || 0, at: iso(x.timestamp)};
  }).sort((a, b) => b.at.localeCompare(a.at));
  const newest = loads.docs.map((d) => {
    const x = d.data();
    return {id: d.id, route: x.route || `${x.originCity || ""} → ${x.destCity || ""}`,
      material: x.materialType || "", targetPrice: x.targetPrice || 0,
      bids: (x.bids || []).length, postedBy: x.postedByName || "",
      postedDate: x.postedDate || "", postedMs: postedMs(x.postedDate),
      statusName: LOAD_STATUS[x.status || 0]};
  }).sort((a, b) => b.postedMs - a.postedMs).slice(0, 40);
  res.json({events, loads: newest});
});

module.exports = r;
