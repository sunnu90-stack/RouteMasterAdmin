// Overview numbers. Uses count() so it stays cheap as data grows.
const express = require("express");
const {admin, db, Timestamp} = require("../lib/firebase");
const {revenue} = require("./payments");
const {plusDays} = require("../lib/dates");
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

// Sign-ups per day (last 14 days) and the newest accounts, from Firebase
// Auth (free to read; no database reads).
async function signups() {
  // Staff logins are Firebase users too; leave them out.
  const staff = new Set((await db.collection("staff").select().get()).docs.map((d) => d.id));
  const created = [];
  let pageToken;
  for (let i = 0; i < 10; i++) {
    const page = await admin.auth().listUsers(1000, pageToken);
    page.users.filter((u) => !staff.has(u.uid)).forEach((u) => created.push({uid: u.uid, at: Date.parse(u.metadata.creationTime),
      phone: !!u.phoneNumber, email: !!u.email}));
    pageToken = page.pageToken;
    if (!pageToken) break;
  }
  const days = [];
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  for (let i = 13; i >= 0; i--) {
    const from = start.getTime() - i * 864e5;
    days.push({day: new Date(from).toISOString().slice(0, 10),
      count: created.filter((c) => c.at >= from && c.at < from + 864e5).length});
  }
  const newest = created.sort((a, b) => b.at - a.at).slice(0, 8);
  const snaps = newest.length ? await db.getAll(...newest.map((n) => db.collection("users").doc(n.uid))) : [];
  return {days, total: created.length, newest: newest.map((n, i) => ({uid: n.uid,
    companyName: snaps[i] && snaps[i].exists ? snaps[i].get("companyName") || "" : "(no profile yet)",
    tier: snaps[i] && snaps[i].exists ? ((snaps[i].get("subscription") || {}).tier || 0) : 0,
    at: new Date(n.at).toISOString()}))};
}

r.get("/", allow("reports.view"), async (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = Timestamp.fromMillis(Date.now() - 30 * 864e5);
  const tiers = await Promise.all([0, 1, 2, 3].map((t) =>
    count(db.collection("users").where("subscription.tier", "==", t))));
  const [users, onHold, openLoads, pendingComplaints, kredxSubmitted,
    kredxReview, trips, vehicles, drivers, broadcasts30, openIncidents,
    openRequests, openGrievances, aiToday, liveSharing, verifyReview,
    upgradesPending, fraudOpen, loadsHeld, inTransit] = await Promise.all([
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
    count(db.collection("verifications").where("needsReview", "==", true)),
    count(db.collection("upgradeRequests").where("status", "==", "pending")),
    count(db.collection("fraudAlerts").where("status", "==", "open")),
    count(db.collection("marketLoads").where("moderation", "==", "pending")),
    count(db.collectionGroup("ledgers").where("isInTransit", "==", true)),
  ]);
  const followUps = (await db.collection("companyNotes").where("done", "==", false).limit(500).get()
      .catch(() => ({docs: []}))).docs.filter((d) => d.get("followUp") && d.get("followUp") <= plusDays(0)).length;
  const [rev, signup] = await Promise.all([revenue().catch(() => null),
    signups().catch(() => null)]);
  res.json({
    users, tiers, onHold, openLoads, pendingComplaints,
    kredxPending: (kredxSubmitted || 0) + (kredxReview || 0),
    trips, vehicles, drivers, broadcasts30, openIncidents, openRequests,
    openGrievances, aiUsersToday: aiToday, liveSharing, verifyReview,
    upgradesPending, fraudOpen, loadsHeld, followUps, inTransit,
    paid: tiers.slice(1).reduce((a, b) => a + (b || 0), 0),
    revenue: rev, signups: signup,
    lastRetention: await lastRetentionRun(),
    generatedAt: new Date().toISOString(),
  });
});

module.exports = r;
