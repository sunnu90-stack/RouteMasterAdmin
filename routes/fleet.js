// Fleet & tracking: vehicle status, live sharing, tracker alerts.
const express = require("express");
const {db, Timestamp} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {iso, int} = require("../lib/http");

const r = express.Router();

r.get("/", allow("fleet.view"), async (req, res) => {
  const days = int(req.query.days, {min: 1, max: 30, def: 7});
  const since = Timestamp.fromMillis(Date.now() - days * 864e5);
  const [status, live, alerts, trackers] = await Promise.all([
    db.collection("vehicleStatus").limit(500).get(),
    db.collection("live_locations").where("sharing", "==", true).limit(500).get(),
    db.collectionGroup("alerts").where("createdAt", ">=", since)
        .orderBy("createdAt").limitToLast(300).get().catch(() => null),
    db.collection("trackerIndex").limit(1000).get().catch(() => null),
  ]);
  res.json({
    vehicleStatus: status.docs.map((d) => ({id: d.id, ...pick(d.data(),
        ["vehicleNo", "status", "route", "driverName", "isLoaded"]),
    updatedAt: iso(d.get("lastUpdated") || d.get("updatedAt"))})),
    liveSharing: live.docs.map((d) => ({id: d.id, vehicleNo: d.get("vehicleNo") || "",
      route: d.get("route") || "", speed: d.get("speed") || 0,
      updatedAt: iso(d.get("updatedAt"))})),
    alerts: alerts ? alerts.docs.reverse().map((d) => ({
      id: d.id, owner: d.ref.parent.parent ? d.ref.parent.parent.id : "",
      type: d.get("type") || "", vehicleNo: d.get("vehicleNo") || d.get("deviceName") || "",
      message: d.get("message") || d.get("text") || "",
      createdAt: iso(d.get("createdAt"))})) : [],
    trackers: trackers ? trackers.size : 0,
  });
});

function pick(o, keys) {
  const out = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = typeof o[k] === "object" ? JSON.stringify(o[k]) : o[k];
  return out;
}

module.exports = r;
