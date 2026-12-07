// App insights: which app version each company runs, which features are
// used, and errors the app reported. Written by the app (Shorebird patch):
//   users/{uid}.appInfo        {version, build, platform, os, lastSeenDay}
//   usageDaily/{day}_{uid}     {uid, day, counts: {feature: n}}
//   appErrors/{day}_{hash}     {day, message, where, stack, count, version}
const express = require("express");
const {db} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {plusDays} = require("../lib/dates");
const {FEATURES} = require("../lib/catalog");
const {int, iso} = require("../lib/http");

const r = express.Router();

r.get("/", allow("insights.view"), async (req, res) => {
  const days = int(req.query.days, {min: 1, max: 90, def: 30});
  const since = plusDays(-days + 1);
  const [users, usage, errors] = await Promise.all([
    db.collection("users").select("companyName", "appInfo", "subscription").limit(5000).get(),
    db.collection("usageDaily").where("day", ">=", since).limit(20000).get(),
    db.collection("appErrors").where("day", ">=", since).limit(1000).get(),
  ]);
  // Versions in use
  const versions = {};
  const companies = [];
  const staleSince = plusDays(-30);
  users.forEach((d) => {
    const a = d.get("appInfo") || {};
    const v = a.version ? `${a.version}+${a.build || "?"}${a.patch ? " (patch " + a.patch + ")" : ""}` : "Unknown (older app)";
    versions[v] = (versions[v] || 0) + 1;
    companies.push({uid: d.id, companyName: d.get("companyName") || "", version: v,
      platform: a.platform || "", os: a.os || "", lastSeenDay: a.lastSeenDay || "",
      inactive: !a.lastSeenDay || a.lastSeenDay < staleSince, tier: (d.get("subscription") || {}).tier || 0});
  });
  // Feature usage
  const byFeature = {};
  const daily = {};
  usage.forEach((d) => {
    const x = d.data();
    daily[x.day] = daily[x.day] || new Set();
    daily[x.day].add(x.uid);
    for (const [k, n] of Object.entries(x.counts || {})) {
      byFeature[k] = byFeature[k] || {opens: 0, companies: new Set()};
      byFeature[k].opens += Number(n) || 0;
      byFeature[k].companies.add(x.uid);
    }
  });
  const names = Object.fromEntries(FEATURES.map((f) => [f.key, f.name]));
  const features = Object.entries(byFeature).map(([k, v]) => ({key: k, name: names[k] || k,
    opens: v.opens, companies: v.companies.size})).sort((a, b) => b.companies - a.companies || b.opens - a.opens);
  const unused = FEATURES.filter((f) => !byFeature[f.key]).map((f) => f.name);
  const activeByDay = [];
  for (let i = days - 1; i >= 0; i--) {
    const day = plusDays(-i);
    activeByDay.push({day, companies: daily[day] ? daily[day].size : 0});
  }
  // Errors
  const errs = errors.docs.map((d) => {
    const x = d.data();
    return {id: d.id, day: x.day, message: x.message || "", where: x.where || "", stack: x.stack || "",
      count: x.count || 1, version: x.version || "", platform: x.platform || "", lastAt: iso(x.lastAt)};
  }).sort((a, b) => b.count - a.count);
  res.json({days, since,
    versions: Object.entries(versions).map(([version, count]) => ({version, count})).sort((a, b) => b.count - a.count),
    companies: companies.sort((a, b) => (b.lastSeenDay || "").localeCompare(a.lastSeenDay || "")),
    inactive30: companies.filter((c) => c.inactive).length,
    features, unused, activeByDay, errors: errs,
    errorTotal: errs.reduce((a, e) => a + e.count, 0)});
});

module.exports = r;
