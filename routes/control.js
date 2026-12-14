// App control: what the app reads live (see docs/APP_CONTROL_CONTRACT.md).
//   appConfig/features      feature switches for everyone
//   appConfig/android       update / force-update / maintenance
//   appConfig/announcement  banner at the top of the app
//   appConfig/legal         Grievance Officer shown in the app
//   appConfig/testing       test phone numbers allowed past the 6-9 check
//                           (testing phase only; empty = off)
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {str, bool, int, oneOf, iso, bad} = require("../lib/http");
const {FEATURES, FEATURE_KEYS} = require("../lib/catalog");

const r = express.Router();
const cfg = (id) => db.collection("appConfig").doc(id);

function stamp(req) {
  return {updatedAt: FieldValue.serverTimestamp(), updatedBy: req.staff.email};
}

r.get("/", allow("control.view"), async (_req, res) => {
  const [features, android, announcement, legal, testing] = await Promise.all(
      ["features", "android", "announcement", "legal", "testing"].map((id) => cfg(id).get()));
  const flags = (features.exists && features.get("flags")) || {};
  res.json({
    features: FEATURES.map((f) => ({...f, on: flags[f.key] !== false})),
    featuresUpdated: features.exists ?
      {at: iso(features.get("updatedAt")), by: features.get("updatedBy") || ""} : null,
    android: android.exists ? {...android.data(), updatedAt: iso(android.get("updatedAt"))} : {},
    announcement: announcement.exists ?
      {...announcement.data(), updatedAt: iso(announcement.get("updatedAt"))} : {},
    legal: legal.exists ? {...legal.data(), updatedAt: iso(legal.get("updatedAt"))} : {},
    testing: {phones: (testing.exists && testing.get("phones")) || [], updatedAt: iso(testing.exists && testing.get("updatedAt"))},
  });
});

r.put("/features", allow("control.edit"), async (req, res) => {
  const input = (req.body && req.body.flags) || {};
  const flags = {};
  for (const k of FEATURE_KEYS) {
    if (k in input) flags[k] = bool(input[k]);
  }
  if (!Object.keys(flags).length) throw bad("No feature switches were sent.");
  await cfg("features").set({flags, ...stamp(req)}, {merge: true});
  await audit(req, "control_features", {flags});
  res.json({ok: true});
});

r.put("/android", allow("control.edit"), async (req, res) => {
  const b = req.body || {};
  const data = {
    minBuild: int(b.minBuild, {min: 0, max: 100000}),
    latestBuild: int(b.latestBuild, {min: 0, max: 100000}),
    updateUrl: str(b.updateUrl, 500),
    message: str(b.message, 300),
    maintenance: bool(b.maintenance),
    maintenanceMessage: str(b.maintenanceMessage, 300),
  };
  if (data.updateUrl && !/^https:\/\//.test(data.updateUrl)) {
    throw bad("The update link must start with https://");
  }
  if (data.latestBuild && data.minBuild > data.latestBuild) {
    throw bad("Minimum build can't be higher than the latest build.");
  }
  await cfg("android").set({...data, ...stamp(req)}, {merge: true});
  await audit(req, "control_android", data);
  res.json({ok: true});
});

r.put("/announcement", allow("control.edit"), async (req, res) => {
  const b = req.body || {};
  const data = {
    active: bool(b.active),
    title: str(b.title, 80),
    body: str(b.body, 240),
    level: oneOf(b.level, ["info", "warning"], "info"),
  };
  if (data.active && !data.title && !data.body) {
    throw bad("Write a title or message before switching the banner on.");
  }
  await cfg("announcement").set({...data, ...stamp(req)});
  await audit(req, "control_announcement", data);
  res.json({ok: true});
});

r.put("/legal", allow("control.edit"), async (req, res) => {
  const b = req.body || {};
  const data = {
    grievanceName: str(b.grievanceName, 120),
    grievanceEmail: str(b.grievanceEmail, 160),
    grievanceAddress: str(b.grievanceAddress, 300),
  };
  if (data.grievanceEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.grievanceEmail)) {
    throw bad("Please enter a valid email address.");
  }
  await cfg("legal").set({...data, ...stamp(req)}, {merge: true});
  await audit(req, "control_legal", data);
  res.json({ok: true});
});

// Test phone numbers: the same numbers as Firebase › Authentication ›
// Phone › "Phone numbers for testing". The app lets these past its
// "must start with 6-9" check. Clear the list before launch.
r.put("/testing", allow("control.edit"), async (req, res) => {
  const raw = Array.isArray((req.body || {}).phones) ? req.body.phones : [];
  const phones = [...new Set(raw.map((p) => String(p).replace(/\D/g, "").slice(-10)))];
  if (phones.length > 20) throw bad("Up to 20 test numbers.");
  const badOne = phones.find((p) => !/^\d{10}$/.test(p));
  if (badOne !== undefined) throw bad("Each test number needs 10 digits.");
  await cfg("testing").set({phones, ...stamp(req)});
  await audit(req, "control_testing_phones", {count: phones.length});
  res.json({ok: true, phones});
});

module.exports = r;
