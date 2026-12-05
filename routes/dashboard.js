// Overview numbers. Uses count() so it stays cheap as data grows.
const express = require("express");
const {db, Timestamp} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {iso} = require("../lib/http");

const r = express.Router();

async function count(q) {
  try {
    const s = await q.count().get();
    return s.data().count;
  } catch (e) {
    return null; // shown as "—"
  }
}

async function lastRetentionRun() {
  try {
    const snap = await db.collection("auditLog")
        .where("action", "==", "retention_cleanup").select("at", "details").get();
    let best = null;
    snap.forEach((d) => {
      const at = d.get("at");
      if (at && (!best || at.toMillis() > best.at.toMillis())) {
        best = {at, details: d.get("details") || {}};
      }
    });
    return best ? {at: iso(best.at), details: best.details} : null;
  } catch (e) {
    return null;
  }
}

r.get("/", allow("reports.view"), async (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = Timestamp.fromMillis(Date.now() - 30 * 864e5);
  const tiers = await Promise.all([0, 1, 2, 3].map((t) =>
    count(db.collection("users").where("subscription.tier", "==", t))));
  const [users, onHold, openLoads, pendingComplaints, kredxSubmitted,
    kredxReview, trips, vehicles, drivers, broadcasts30, openIncidents,
    openRequests, openGrievances, aiToday, liveSharing] = await Promise.all([
    count(db.collection("users")),
    count(db.collection("accountControl").where("status", "==", "suspended")),
    count(db.collection("marketLoads").where("status", "==", 0)),
    count(db.collection("complaints").where("status", "==", "pending")),
    count(db.collection("kredxApplications").where("status", "==", 1)),
    count(db.collection("kredxApplications").where("status", "==", 2)),
    count(db.collectionGroup("ledgers")),
    count(db.collectionGroup("fleet")),
    count(db.collectionGroup("drivers")),
    count(db.collection("broadcasts").where("sentAt", ">=", monthAgo)),
    count(db.collection("incidents").where("status", "in", ["open", "contained"])),
    count(db.collection("dataRequests").where("status", "in", ["received", "in_progress"])),
    count(db.collection("grievances").where("status", "in", ["received", "acknowledged"])),
    count(db.collection("aiUsage").where("day", "==", today)),
    count(db.collection("live_locations").where("sharing", "==", true)),
  ]);
  res.json({
    users, tiers, onHold, openLoads, pendingComplaints,
    kredxPending: (kredxSubmitted || 0) + (kredxReview || 0),
    trips, vehicles, drivers, broadcasts30, openIncidents, openRequests,
    openGrievances, aiUsersToday: aiToday, liveSharing,
    lastRetention: await lastRetentionRun(),
    generatedAt: new Date().toISOString(),
  });
});

module.exports = r;
