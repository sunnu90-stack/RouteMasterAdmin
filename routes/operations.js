// Day-to-day operations: load board, complaints, KredX, party trust.
const express = require("express");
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
      postedDate: x.postedDate || "", bids: (x.bids || []).length,
    };
  });
  rows.sort((a, b) => String(b.postedDate).localeCompare(String(a.postedDate)));
  res.json(rows);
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

r.put("/complaints/:id", allow("ops.edit"), async (req, res) => {
  const cid = id(req.params.id);
  const status = oneOf(req.body && req.body.status, ["approved", "rejected"], "");
  if (!status) throw bad("Choose approve or reject.");
  const adminNote = str(req.body && req.body.adminNote, 500);
  const ref = db.collection("complaints").doc(cid);
  if (!(await ref.get()).exists) throw notFound("Complaint not found.");
  await ref.update({status, adminNote, resolvedAt: FieldValue.serverTimestamp(),
    resolvedBy: req.staff.email});
  await audit(req, "complaint_" + status, {complaintId: cid, note: adminNote});
  res.json({ok: true});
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

module.exports = r;
