// Trust & safety: fraud / duplicate alerts raised by the app's backend, and
// the approval queue for loads from new or unverified posters.
//   fraudAlerts/{id}       written by Cloud Functions (app repo)
//   appConfig/moderation   {newPosterApproval, minApprovedLoads, burstPerHour}
//   marketLoads.moderation "pending" | "approved" | "rejected"
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {notifyUsers} = require("../lib/notify");
const {str, int, oneOf, iso, bad, notFound} = require("../lib/http");

const r = express.Router();
const SAFE = /^[A-Za-z0-9_-]{1,160}$/;
const DEFAULTS = {newPosterApproval: false, minApprovedLoads: 3, burstPerHour: 15};

r.get("/settings", allow("safety.view"), async (_req, res) => {
  const s = await db.collection("appConfig").doc("moderation").get();
  res.json({...DEFAULTS, ...(s.exists ? s.data() : {})});
});

r.put("/settings", allow("safety.edit"), async (req, res) => {
  const b = req.body || {};
  const data = {newPosterApproval: b.newPosterApproval === true,
    minApprovedLoads: int(b.minApprovedLoads, {min: 1, max: 50, def: 3}),
    burstPerHour: int(b.burstPerHour, {min: 3, max: 500, def: 15}),
    updatedBy: req.staff.email, updatedAt: FieldValue.serverTimestamp()};
  await db.collection("appConfig").doc("moderation").set(data, {merge: true});
  await audit(req, "moderation_settings_changed", {...data, updatedAt: undefined});
  res.json({ok: true});
});

// ── Fraud & duplicate alerts ──
r.get("/alerts", allow("safety.view"), async (req, res) => {
  const status = oneOf(req.query.status, ["open", "resolved", "ignored", "all"], "open");
  let q = db.collection("fraudAlerts");
  if (status !== "all") q = q.where("status", "==", status);
  const snap = await q.limit(300).get();
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, kind: x.kind || "", severity: x.severity || "medium", title: x.title || "",
      detail: x.detail || "", uids: x.uids || [], companies: x.companies || [], status: x.status,
      count: x.count || 1, createdAt: iso(x.createdAt), lastAt: iso(x.lastAt || x.createdAt),
      resolution: x.resolution || null};
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt)));
});

r.put("/alerts/:id", allow("safety.edit"), async (req, res) => {
  const id = str(req.params.id, 160);
  if (!SAFE.test(id)) throw bad("Invalid alert.");
  const status = oneOf((req.body || {}).status, ["resolved", "ignored", "open"], "");
  if (!status) throw bad("Choose what to do.");
  const ref = db.collection("fraudAlerts").doc(id);
  if (!(await ref.get()).exists) throw notFound("Alert not found.");
  const note = str((req.body || {}).note, 300);
  await ref.update({status, resolution: status === "open" ? null :
    {by: req.staff.email, note, atMs: Date.now()}});
  await audit(req, "fraud_alert_" + status, {id, note});
  res.json({ok: true});
});

// ── Loads waiting for approval ──
r.get("/loads", allow("safety.view"), async (_req, res) => {
  const snap = await db.collection("marketLoads").where("moderation", "==", "pending").limit(300).get();
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, route: x.route || `${x.originCity || ""} → ${x.destCity || ""}`,
      material: x.materialType || "", weightTons: x.weightTons || 0, targetPrice: x.targetPrice || 0,
      postedBy: x.postedByName || "", postedByUid: x.postedByUid || "", postedDate: x.postedDate || "",
      reason: x.moderationReason || "", heldAt: iso(x.moderationAt)};
  }));
});

r.put("/loads/:id", allow("safety.edit"), async (req, res) => {
  const id = str(req.params.id, 160);
  if (!SAFE.test(id)) throw bad("Invalid load.");
  const decision = oneOf((req.body || {}).decision, ["approve", "reject"], "");
  if (!decision) throw bad("Choose approve or reject.");
  const reason = str((req.body || {}).reason, 200);
  if (decision === "reject" && !reason) throw bad("Please give a reason. The poster sees it.");
  const ref = db.collection("marketLoads").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Load not found.");
  const poster = snap.get("postedByUid") || "";
  if (decision === "approve") {
    await ref.update({moderation: "approved", moderatedBy: req.staff.email, moderatedAtMs: Date.now()});
    if (poster) {
      await db.collection("posterStats").doc(poster).set({approved: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp()}, {merge: true});
    }
  } else {
    // status 4 = Cancelled (BidStatus); the poster is told why.
    await ref.update({moderation: "rejected", status: 4, moderationReason: reason,
      moderatedBy: req.staff.email, moderatedAtMs: Date.now()});
    if (poster) {
      await notifyUsers([poster], {title: "Load not published", body: `${snap.get("route") || "Your load"}: ${reason}`,
        type: "load_rejected"});
    }
  }
  await audit(req, "load_" + decision + "d", {loadId: id, poster, reason});
  res.json({ok: true});
});

module.exports = r;
