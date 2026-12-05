// System health: can the server read every part of the database the app
// depends on? Reads at most 1 record per area (≈20 reads per run).
const express = require("express");
const {db} = require("../lib/firebase");
const {allow} = require("../lib/auth");

const r = express.Router();

const AREAS = [
  ["users", "Company accounts"], ["marketLoads", "Load market"],
  ["complaints", "Complaints"], ["partyTrust", "Party trust"],
  ["kredxApplications", "KredX"], ["loadEvents", "Dispatch events"],
  ["vehicleStatus", "Vehicle status"], ["live_locations", "Live sharing"],
  ["broadcasts", "Broadcasts"], ["adminPayments", "Payment records"],
  ["appConfig", "App control settings"], ["accountControl", "Account holds"],
  ["auditLog", "Audit log"], ["verifications", "Surepass results"],
  ["publicDrivers", "Public driver index"], ["aiUsage", "AI usage"],
];
const GROUPS = [["ledgers", "Trips (all companies)"], ["drivers", "Drivers (all companies)"],
  ["fleet", "Vehicles (all companies)"]];

r.get("/", allow("health.view"), async (_req, res) => {
  const out = [];
  const probe = async (label, name, q) => {
    const t = Date.now();
    try {
      const s = await q.limit(1).get();
      out.push({label, name, ok: true, sample: s.size, ms: Date.now() - t});
    } catch (e) {
      out.push({label, name, ok: false, error: String(e.code || e.message || e).slice(0, 120)});
    }
  };
  await Promise.all([
    ...AREAS.map(([n, l]) => probe(l, n, db.collection(n))),
    ...GROUPS.map(([n, l]) => probe(l, n + " (group)", db.collectionGroup(n))),
  ]);
  out.sort((a, b) => a.label.localeCompare(b.label));
  res.json({checkedAt: new Date().toISOString(), ok: out.every((x) => x.ok), areas: out,
    surepassKey: !!(process.env.SUREPASS_TOKEN && process.env.SUREPASS_TOKEN !== "NOT_SET")});
});

module.exports = r;
