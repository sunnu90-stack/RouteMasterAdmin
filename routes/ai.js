// AI assistant usage per account per day (written by the aiProxy function).
const express = require("express");
const {db} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {int} = require("../lib/http");

const r = express.Router();

r.get("/", allow("ai.view"), async (req, res) => {
  const days = int(req.query.days, {min: 1, max: 60, def: 14});
  const from = new Date(Date.now() - (days - 1) * 864e5).toISOString().slice(0, 10);
  const snap = await db.collection("aiUsage").where("day", ">=", from).get();
  const byDay = {};
  const byUser = {};
  snap.forEach((d) => {
    const day = d.get("day");
    const uid = d.get("uid") || "";
    const n = d.get("count") || 0;
    byDay[day] = (byDay[day] || 0) + n;
    byUser[uid] = (byUser[uid] || 0) + n;
  });
  const top = Object.entries(byUser).sort((a, b) => b[1] - a[1]).slice(0, 25);
  const names = {};
  await Promise.all(top.map(async ([uid]) => {
    if (!uid) return;
    const u = await db.collection("users").doc(uid).get();
    names[uid] = u.exists ? u.get("companyName") || "" : "";
  }));
  res.json({
    days,
    perDay: Object.entries(byDay).sort().map(([day, count]) => ({day, count})),
    topUsers: top.map(([uid, count]) => ({uid, companyName: names[uid] || "", count})),
    total: Object.values(byDay).reduce((a, b) => a + b, 0),
    dailyCapPerUser: 300,
  });
});

module.exports = r;
