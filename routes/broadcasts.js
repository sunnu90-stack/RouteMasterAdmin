// Push messages to every NavGati phone (FCM topic "all_users") and the
// in-app inbox (broadcasts collection the app already listens to).
const express = require("express");
const {admin, db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {str, iso, bad} = require("../lib/http");

const r = express.Router();

r.get("/", allow("broadcast.view"), async (_req, res) => {
  const snap = await db.collection("broadcasts")
      .orderBy("sentAt", "desc").limit(50).get();
  res.json(snap.docs.map((d) => ({
    id: d.id,
    title: d.get("title") || "",
    body: d.get("body") || "",
    target: d.get("target") || "all_users",
    sentAt: iso(d.get("sentAt")),
    sentByEmail: d.get("sentByEmail") || "",
    pushStatus: d.get("pushStatus") || "",
    pushError: d.get("pushError") || "",
  })));
});

r.post("/", allow("broadcast.send"), async (req, res) => {
  const title = str(req.body && req.body.title, 65);
  const body = str(req.body && req.body.body, 240);
  if (!title) throw bad("Please write a title.");
  const ref = db.collection("broadcasts").doc();
  const doc = {
    title, body, target: "all_users", data: {},
    sentAt: FieldValue.serverTimestamp(),
    sentBy: req.staff.uid, sentByEmail: req.staff.email,
    status: "sent", broadcastId: ref.id, isRead: false,
    // Marked first, so the app repo's sendBroadcastPush function skips it.
    pushStatus: "sending",
  };
  const batch = db.batch();
  batch.set(ref, doc);
  batch.set(db.collection("adminNotifications").doc(ref.id), doc);
  await batch.commit();

  let pushStatus = "sent";
  let pushError = "";
  let messageId = "";
  try {
    messageId = await admin.messaging().send({
      topic: "all_users",
      notification: {title, body},
      data: {broadcastId: ref.id},
      android: {
        priority: "high",
        notification: {channelId: "route_master_notifications",
          color: "#0F766E", icon: "ic_notification"},
      },
      apns: {payload: {aps: {sound: "default"}}},
    });
  } catch (e) {
    pushStatus = "failed";
    pushError = String(e.message || e).slice(0, 300);
  }
  await ref.update({pushStatus, pushError, messageId,
    pushedAt: FieldValue.serverTimestamp()});
  await audit(req, "broadcast_sent", {broadcastId: ref.id, title, pushStatus});
  res.json({ok: pushStatus === "sent", id: ref.id, pushStatus, pushError});
});

module.exports = r;
