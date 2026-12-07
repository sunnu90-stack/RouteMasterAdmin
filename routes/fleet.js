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

// Every GPS tracker linked in the app's Operations hub.
r.get("/trackers", allow("fleet.view"), async (_req, res) => {
  const snap = await db.collection("trackerIndex").limit(2000).get();
  const owners = [...new Set(snap.docs.map((d) => d.get("ownerUid")).filter(Boolean))];
  const names = {};
  for (let i = 0; i < owners.length; i += 300) {
    const us = await db.getAll(...owners.slice(i, i + 300).map((u) => db.collection("users").doc(u)));
    us.forEach((u) => (names[u.id] = u.exists ? u.get("companyName") || "" : "(deleted)"));
  }
  res.json(snap.docs.map((d) => ({imei: "…" + d.id.slice(-6), ownerUid: d.get("ownerUid") || "",
    company: names[d.get("ownerUid")] || "", vehicleNo: d.get("vehicleNo") || "",
    trackingEnabled: d.get("trackingEnabled") !== false, intervalSec: d.get("intervalSec") || 0,
    linkedAt: iso(d.get("linkedAt"))})));
});

// One company's GPS hub: trackers, live positions, geofence and fuel
// events, engine-health alerts, driver scores and daily reports.
r.get("/company/:uid", allow("fleet.view"), async (req, res) => {
  const uid = String(req.params.uid || "");
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(uid)) return res.status(400).json({error: "Invalid account id."});
  const base = db.collection("users").doc(uid);
  const recent = (c, field = "at", n = 50) => base.collection(c).orderBy(field, "desc").limit(n).get()
      .catch(() => base.collection(c).limit(n).get());
  const [trackers, live, geo, fuel, health, scores, reports, alerts] = await Promise.all([
    base.collection("trackers").limit(500).get(), base.collection("vehicleLive").limit(500).get(),
    recent("geofenceEvents"), recent("fuelEvents"), recent("healthAlerts"),
    base.collection("driverScores").limit(200).get(), recent("reports", "date", 14),
    recent("alerts", "createdAt", 100),
  ]);
  const rows = (snap, keys) => snap.docs.map((d) => {
    const x = d.data();
    const o = {id: d.id};
    for (const k of keys) o[k] = x[k] && typeof x[k].toDate === "function" ? iso(x[k]) : (x[k] ?? "");
    return o;
  });
  res.json({
    trackers: rows(trackers, ["vehicleNo", "trackingEnabled", "intervalSec", "linkedAt"]),
    live: rows(live, ["vehicleNo", "lat", "lng", "speed", "ignition", "at", "updatedAt"]),
    geofenceEvents: rows(geo, ["vehicleNo", "name", "event", "kind", "at"]),
    fuelEvents: rows(fuel, ["vehicleNo", "kind", "litres", "at"]),
    healthAlerts: rows(health, ["vehicleNo", "source", "severity", "message", "open", "at"]),
    driverScores: rows(scores, ["vehicleNo", "month", "km", "overspeed", "harshBrake", "nightMin", "idleMin"]),
    reports: rows(reports, ["date", "total", "high", "unacked"]),
    alerts: rows(alerts, ["type", "severity", "vehicleNo", "message", "acknowledged", "createdAt"]),
  });
});

function pick(o, keys) {
  const out = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = typeof o[k] === "object" ? JSON.stringify(o[k]) : o[k];
  return out;
}

module.exports = r;
