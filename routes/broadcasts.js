// Broadcasts: designed messages (colours, icon, bold / italic / underline,
// a picture for promos), where a tap opens in the app, launch pop-ups for
// promos, and "send now" or "schedule for later".
//
// Sent now   → "Everyone" / "Paid plans" go to the app's announcement inbox
//              (broadcasts) + an FCM topic push; any other audience goes to
//              each company's Notifications (users/{uid}/notifications) +
//              a push to their phones (targetedBroadcasts keeps the record).
// Scheduled  → kept in scheduledBroadcasts (the app never reads it) with ONE
//              Google Cloud Tasks timer that calls /api/tasks/fire-broadcast
//              at the chosen minute. The audience is worked out at that time.
// Pop-ups    → appPopups/{id} (+ users/{uid}/popups/{id} for chosen
//              audiences). The app shows them at launch, N times a day.
const express = require("express");
const {admin, db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {str, iso, bad, notFound, oneOf} = require("../lib/http");
const {BROADCAST_AUDIENCES, BROADCAST_TYPES, BROADCAST_ICONS, BROADCAST_ACTIONS, BROADCAST_ACTION_KEYS,
  GST_STATES, TIERS} = require("../lib/catalog");
const {notifyUsers, pushData} = require("../lib/notify");
const tasks = require("../lib/tasks");
const media = require("../lib/media");
const {NOTICE_CATALOG, NOTICE_GROUPS} = require("../lib/notices");

const TOPICS = ["all_users", "paid_tier"];
const SAFE = /^[A-Za-z0-9_-]{1,128}$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const MIN_LEAD_MS = 2 * 60e3; // a scheduled time must be at least 2 minutes ahead
const MAX_AHEAD_MS = 180 * 864e5; // and at most 180 days ahead
const TYPE_LOOK = {
  info: {bg: "#FFFFFF", fg: "#0F172A", accent: "#16A34A", icon: "notifications_active"},
  promo: {bg: "#FFF7ED", fg: "#7C2D12", accent: "#F59E0B", icon: "local_offer"},
  warning: {bg: "#FEF2F2", fg: "#7F1D1D", accent: "#EF4444", icon: "warning"},
  update: {bg: "#EFF6FF", fg: "#0C4A6E", accent: "#0EA5E9", icon: "system_update"},
};
const todayIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

const r = express.Router();

// ── What a message looks like and does ────────────────────────────
async function parseMessage(b) {
  const title = str(b.title, 65);
  const body = str(b.body, 240);
  if (!title) throw bad("Please write a title.");
  const type = oneOf(b.type, BROADCAST_TYPES, "info");
  const look = TYPE_LOOK[type];
  const d = b.design && typeof b.design === "object" ? b.design : {};
  const flag = (k) => d[k] === true;
  const design = {
    bg: HEX.test(d.bg) ? d.bg.toUpperCase() : look.bg,
    fg: HEX.test(d.fg) ? d.fg.toUpperCase() : look.fg,
    accent: HEX.test(d.accent) ? d.accent.toUpperCase() : look.accent,
    icon: BROADCAST_ICONS.includes(d.icon) ? d.icon : look.icon,
    tb: d.tb === undefined ? true : flag("tb"), ti: flag("ti"), tu: flag("tu"),
    bb: flag("bb"), bi: flag("bi"), bu: flag("bu"),
  };
  let pic = null;
  if (b.media && b.media.url) {
    if (type !== "promo") throw bad("Pictures can be added to promo broadcasts only.");
    if (!media.isOurUrl(b.media.url)) throw bad("Upload the picture again.");
    pic = {url: b.media.url, kind: b.media.kind === "gif" ? "gif" : "image"};
  }
  const a = b.action && typeof b.action === "object" ? b.action : {};
  const kind = oneOf(a.kind || "", BROADCAST_ACTION_KEYS, null);
  if (kind === null) throw bad("Choose where a tap should open.");
  let action = null;
  if (kind) {
    action = {kind, label: str(a.label, 24) || (kind === "url" ? "Open link" : "Open")};
    if (kind === "load") {
      const id = str(a.loadId, 128);
      if (!SAFE.test(id)) throw bad("Choose the load to open.");
      const l = await db.collection("marketLoads").doc(id).get();
      if (!l.exists) throw bad("That load no longer exists.");
      action.loadId = id;
      action.loadLabel = str(a.loadLabel, 120);
    }
    if (kind === "url") {
      const u = str(a.url, 500);
      let ok = false;
      try {
        const p = new URL(u);
        ok = p.protocol === "https:" && !!p.hostname && p.hostname.includes(".");
      } catch (e) { /* not a URL */ }
      if (!ok) throw bad("The web link must be a full https:// address.");
      action.url = u;
    }
  }
  let popup = null;
  if (b.popup && b.popup.enabled) {
    if (type !== "promo") throw bad("Launch pop-ups are for promo broadcasts only.");
    const perDay = Number(b.popup.perDay);
    if (!Number.isInteger(perDay) || perDay < 1 || perDay > 100) {
      throw bad("Times a day must be a whole number from 1 to 100.");
    }
    const endDate = str(b.popup.endDate, 10);
    if (endDate && (!/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < todayIst())) {
      throw bad("The pop-up's last day must be today or later.");
    }
    popup = {perDay, endDate: endDate || ""};
  }
  return {title, body, type, design, media: pic, action, popup};
}

// Who gets it. Topics for everyone / paid; a list of companies otherwise.
function audienceSpec(b) {
  const target = oneOf(b.target || "all_users", BROADCAST_AUDIENCES.map((a) => a.key), null);
  if (!target) throw bad("Choose who should get it.");
  const spec = {target};
  if (target === "plan") spec.tier = Number.parseInt(b.tier, 10);
  if (target === "state") spec.state = str(b.state, 2);
  if (target === "city") spec.city = str(b.city, 60);
  if (target === "companies") {
    spec.uids = [...new Set((Array.isArray(b.uids) ? b.uids : String(b.uids || "").split(/[\s,]+/))
        .map((x) => String(x).trim()).filter((x) => /^[A-Za-z0-9_-]{6,128}$/.test(x)))].slice(0, 2000);
  }
  return spec;
}

async function resolveAudience(spec) {
  const users = db.collection("users");
  const {target} = spec;
  if (target === "all_users") return {topic: "all_users", label: "Everyone"};
  if (target === "paid_tier") return {topic: "paid_tier", label: "Paid plans only"};
  if (target === "plan") {
    const tier = spec.tier;
    if (!(tier >= 0 && tier <= 3)) throw bad("Choose a plan.");
    const s = await users.where("subscription.tier", "==", tier).select().limit(5000).get();
    return {uids: s.docs.map((d) => d.id), label: `Plan ${TIERS[tier]}`};
  }
  if (target === "state") {
    const code = String(spec.state || "");
    if (!GST_STATES[code]) throw bad("Choose a state.");
    const s = await users.where("gstin", ">=", code).where("gstin", "<", code + "").select().limit(5000).get();
    return {uids: s.docs.map((d) => d.id), label: `State ${GST_STATES[code]} (GSTIN)`};
  }
  if (target === "city") {
    const city = String(spec.city || "").toLowerCase();
    if (city.length < 3) throw bad("Type at least 3 letters of the city or area.");
    // Address is free text, so this reads up to 3,000 accounts once.
    const s = await users.select("address").limit(3000).get();
    return {uids: s.docs.filter((d) => String(d.get("address") || "").toLowerCase().includes(city)).map((d) => d.id),
      label: `Address contains "${city}"`};
  }
  if (target === "companies") {
    if (!spec.uids || !spec.uids.length) throw bad("Tick at least one company.");
    return {uids: spec.uids, label: `${spec.uids.length} chosen compan${spec.uids.length === 1 ? "y" : "ies"}`};
  }
  throw bad("Choose who should get it.");
}

// The end of a pop-up's last day (India time), or null for "until stopped".
const popupEndMs = (endDate) => endDate ? Date.parse(endDate + "T23:59:59+05:30") : null;

// Sends a message now. Used by "Send now", by the timer and by "Send now"
// on a scheduled one. Returns what happened.
async function deliver(id, msg, spec, by) {
  const aud = await resolveAudience(spec);
  const rich = {design: msg.design, media: msg.media, action: msg.action, broadcastId: id};
  const common = {title: msg.title, body: msg.body, type: msg.type, design: msg.design, media: msg.media,
    action: msg.action, sentBy: by.uid, sentByEmail: by.email, sentAt: FieldValue.serverTimestamp()};
  let result;
  let uids = [];
  if (aud.topic) {
    const ref = db.collection("broadcasts").doc(id);
    const doc = {...common, target: aud.topic, data: {type: msg.type}, status: "sent", broadcastId: id,
      isRead: false, pushStatus: "sending"}; // marked first, so sendBroadcastPush skips it
    const batch = db.batch();
    batch.set(ref, doc);
    batch.set(db.collection("adminNotifications").doc(id), doc);
    await batch.commit();
    let pushStatus = "sent";
    let pushError = "";
    let messageId = "";
    try {
      messageId = await admin.messaging().send({
        topic: aud.topic,
        notification: {title: msg.title, body: msg.body, ...(msg.media ? {imageUrl: msg.media.url} : {})},
        data: pushData(msg.type, {}, rich),
        android: {priority: "high", notification: {channelId: "route_master_notifications",
          color: msg.design.accent, icon: "ic_notification"}},
        apns: {payload: {aps: {sound: "default"}}},
      });
    } catch (e) {
      pushStatus = "failed";
      pushError = String(e.message || e).slice(0, 300);
    }
    await ref.update({pushStatus, pushError, messageId, pushedAt: FieldValue.serverTimestamp()});
    result = {kind: "topic", label: aud.label, pushStatus, pushError};
  } else {
    if (!aud.uids.length) throw bad("No companies match. Nothing was sent.");
    uids = aud.uids;
    const out = await notifyUsers(uids, {title: msg.title, body: msg.body, type: "admin_" + msg.type,
      data: {broadcastType: msg.type}, rich});
    await db.collection("targetedBroadcasts").doc(id).set({...common, target: spec.target, targetLabel: aud.label, ...out});
    result = {kind: "targeted", label: aud.label, ...out, pushStatus: out.failed && !out.pushed ? "failed" : "sent"};
  }
  if (msg.popup) {
    const audience = aud.topic === "all_users" ? "all" : aud.topic === "paid_tier" ? "paid" : "uids";
    await db.collection("appPopups").doc(id).set({active: true, title: msg.title, body: msg.body, type: msg.type,
      design: msg.design, media: msg.media, action: msg.action, audience, perDay: msg.popup.perDay,
      endDate: msg.popup.endDate, startAtMs: Date.now(), endAtMs: popupEndMs(msg.popup.endDate),
      companies: audience === "uids" ? uids.length : null, createdBy: by.email, createdAt: FieldValue.serverTimestamp()});
    for (let i = 0; audience === "uids" && i < uids.length; i += 400) {
      const batch = db.batch();
      uids.slice(i, i + 400).forEach((u) => batch.set(db.collection("users").doc(u).collection("popups").doc(id),
          {popupId: id, at: FieldValue.serverTimestamp()}));
      await batch.commit();
    }
    result.popup = true;
  }
  return result;
}

// ── Lists for the form ────────────────────────────────────────────
r.get("/meta", allow("broadcast.view"), async (_req, res) => {
  const snap = await db.collection("marketLoads").where("status", "==", 0).limit(200).get();
  const loads = snap.docs.filter((d) => d.get("moderation") !== "pending" && d.get("moderation") !== "rejected")
      .map((d) => {
        const x = d.data();
        const route = x.route || [x.originCity, x.destCity].filter(Boolean).join(" → ");
        return {id: d.id, label: [route, x.materialType || x.material, x.targetPrice ? `₹${x.targetPrice}` : "",
          x.postedByName || ""].filter(Boolean).join(" · "), postedDate: x.postedDate || ""};
      });
  res.json({icons: BROADCAST_ICONS, actions: BROADCAST_ACTIONS, looks: TYPE_LOOK, loads,
    limits: {imageBytes: 1024 * 1024, gifBytes: 3 * 1024 * 1024, minLeadMinutes: MIN_LEAD_MS / 60e3, maxDaysAhead: 180}});
});

// Every kind of message NavGati sends, for the Notification gallery.
// Built from fixed texts: no database reads.
r.get("/catalog", allow("broadcast.view"), (_req, res) => {
  const extra = {postLoad: "Post a load (the rejected load)"};
  const actionName = (k) => (BROADCAST_ACTIONS.find((a) => a.key === k) || {name: extra[k] || k || "Nothing"}).name;
  res.json({groups: NOTICE_GROUPS, items: NOTICE_CATALOG.map((n) => ({...n,
    // The app styles every non-broadcast message with the "info" look.
    design: n.kind === "notice" ? {...(TYPE_LOOK[n.type] || TYPE_LOOK.info), tb: true} : null,
    tapOpens: n.action ? actionName(n.action.kind) : ""}))});
});

// Every company, for the tick-box list (one read per company; ≤ 5,000).
r.get("/companies", allow("broadcast.send"), async (_req, res) => {
  const snap = await db.collection("users").select("companyName", "phone", "gstin", "subscription", "role").limit(5000).get();
  res.json(snap.docs.map((d) => {
    const x = d.data();
    const g = String(x.gstin || "").toUpperCase();
    return {uid: d.id, name: String(x.companyName || "").trim() || "(no company name)",
      phone4: String(x.phone || "").replace(/\D/g, "").slice(-4), tier: (x.subscription || {}).tier || 0,
      state: GST_STATES[g.slice(0, 2)] || ""};
  }).sort((a, b) => a.name.localeCompare(b.name)));
});

// A promo picture (JSON body {b64}); up to 1 MB (image) / 3 MB (GIF).
r.post("/media", allow("broadcast.send"), async (req, res) => {
  const out = await media.savePromo((req.body || {}).b64);
  await audit(req, "broadcast_media_uploaded", {path: out.path, kind: out.kind, bytes: out.bytes});
  res.json({url: out.url, kind: out.kind, bytes: out.bytes});
});

// ── Send now / schedule / preview ─────────────────────────────────
r.post("/", allow("broadcast.send"), async (req, res) => {
  const b = req.body || {};
  const msg = await parseMessage(b);
  const spec = audienceSpec(b);
  if (b.preview === true) {
    const aud = await resolveAudience(spec);
    return res.json({preview: true, companies: aud.topic ? null : aud.uids.length, label: aud.label,
      everyone: !!aud.topic});
  }
  const by = {uid: req.staff.uid, email: req.staff.email};
  if (b.when === "later") {
    const whenMs = Date.parse(b.sendAt);
    if (Number.isNaN(whenMs)) throw bad("Choose the date and time to send.");
    if (whenMs < Date.now() + MIN_LEAD_MS) throw bad("Pick a time at least 2 minutes from now.");
    if (whenMs > Date.now() + MAX_AHEAD_MS) throw bad("You can schedule up to 180 days ahead.");
    if (msg.popup && msg.popup.endDate && popupEndMs(msg.popup.endDate) < whenMs) {
      throw bad("The pop-up's last day is before the send time.");
    }
    await resolveAudience(spec); // checks the audience now, works it out again at send time
    const ref = db.collection("scheduledBroadcasts").doc();
    await ref.set({msg, spec, status: "scheduled", version: 1, sendAtMs: whenMs, createdBy: by,
      createdAt: FieldValue.serverTimestamp()});
    let taskName = "";
    try {
      taskName = await tasks.schedule(ref.id, 1, whenMs);
    } catch (e) {
      await ref.delete();
      throw bad("Couldn't set the timer: " + String(e.message || e).slice(0, 160) +
        ". Check README \"Scheduled broadcasts\" setup.");
    }
    await ref.update({taskName});
    await audit(req, "broadcast_scheduled", {id: ref.id, title: msg.title, target: spec.target,
      sendAt: new Date(whenMs).toISOString()});
    return res.json({ok: true, scheduled: true, id: ref.id, sendAt: new Date(whenMs).toISOString()});
  }
  const id = db.collection("broadcasts").doc().id;
  const out = await deliver(id, msg, spec, by);
  await audit(req, "broadcast_sent", {broadcastId: id, title: msg.title, target: spec.target, type: msg.type,
    label: out.label, pushStatus: out.pushStatus, popup: !!out.popup});
  res.json({ok: out.pushStatus !== "failed", id, ...out});
});

// ── Pushed + scheduled list ───────────────────────────────────────
r.get("/", allow("broadcast.view"), async (_req, res) => {
  const [topic, targeted, sched, pops] = await Promise.all([
    db.collection("broadcasts").orderBy("sentAt", "desc").limit(100).get(),
    db.collection("targetedBroadcasts").orderBy("sentAt", "desc").limit(100).get(),
    db.collection("scheduledBroadcasts").orderBy("createdAt", "desc").limit(150).get(),
    db.collection("appPopups").orderBy("createdAt", "desc").limit(100).get(),
  ]);
  const popups = Object.fromEntries(pops.docs.map((d) => [d.id, {active: d.get("active") === true &&
    (!d.get("endAtMs") || d.get("endAtMs") > Date.now()), perDay: d.get("perDay"), endDate: d.get("endDate") || ""}]));
  const schedIds = new Set(sched.docs.map((d) => d.id));
  const look = (x) => ({title: x.title || "", body: x.body || "", design: x.design || null, media: x.media || null,
    action: x.action || null});
  const rows = [];
  for (const d of sched.docs) {
    const x = d.data();
    const m = x.msg || {};
    rows.push({id: d.id, scheduled: true, status: x.status, ...look(m), type: m.type || "info",
      target: (x.spec || {}).target, audience: x.result ? x.result.label :
        (BROADCAST_AUDIENCES.find((a) => a.key === (x.spec || {}).target) || {}).name || "",
      at: x.status === "sent" ? iso(x.sentAt) : new Date(x.sendAtMs).toISOString(), sendAt: new Date(x.sendAtMs).toISOString(),
      by: (x.createdBy || {}).email || "", push: x.result ? pushText(x.result) : "", error: x.error || "",
      popup: popups[d.id] || (m.popup ? {active: false, perDay: m.popup.perDay, endDate: m.popup.endDate} : null)});
  }
  for (const d of topic.docs) {
    if (schedIds.has(d.id)) continue;
    const x = d.data();
    rows.push({id: d.id, scheduled: false, status: x.pushStatus === "failed" || x.pushStatus === "rejected" ? "failed" : "sent",
      ...look(x), type: (x.data || {}).type || x.type || "info", target: x.target || "all_users",
      audience: x.target === "paid_tier" ? "Paid plans only" : "Everyone", at: iso(x.sentAt), by: x.sentByEmail || "",
      push: x.pushStatus || "", error: x.pushError || "", popup: popups[d.id] || null});
  }
  for (const d of targeted.docs) {
    if (schedIds.has(d.id)) continue;
    const x = d.data();
    rows.push({id: d.id, scheduled: false, status: "sent", ...look(x), type: x.type || "info", target: x.target,
      audience: x.targetLabel || "", at: iso(x.sentAt), by: x.sentByEmail || "", push: pushText(x), error: "",
      popup: popups[d.id] || null});
  }
  rows.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  res.json(rows.slice(0, 300));
});

function pushText(x) {
  if (x.kind === "topic" || x.pushStatus) return x.pushStatus === "failed" ? "push failed" : "pushed";
  return `${x.pushed || 0} phones · ${x.companies || 0} companies`;
}

// ── Change a scheduled one: new time, send now, or cancel ─────────
r.put("/scheduled/:id", allow("broadcast.send"), async (req, res) => {
  const {id} = req.params;
  if (!SAFE.test(id)) throw bad("Unknown broadcast.");
  const ref = db.collection("scheduledBroadcasts").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Broadcast not found.");
  const x = snap.data();
  if (x.status !== "scheduled") throw bad("This broadcast is no longer scheduled.");
  const act = oneOf((req.body || {}).action, ["reschedule", "send_now", "cancel"], null);
  if (!act) throw bad("Choose what to change.");
  const version = (x.version || 1) + 1;
  if (act === "reschedule") {
    const whenMs = Date.parse((req.body || {}).sendAt);
    if (Number.isNaN(whenMs)) throw bad("Choose the date and time to send.");
    if (whenMs < Date.now() + MIN_LEAD_MS) throw bad("Pick a time at least 2 minutes from now.");
    if (whenMs > Date.now() + MAX_AHEAD_MS) throw bad("You can schedule up to 180 days ahead.");
    const pop = (x.msg || {}).popup;
    if (pop && pop.endDate && popupEndMs(pop.endDate) < whenMs) throw bad("The pop-up's last day is before the new time.");
    const taskName = await tasks.schedule(id, version, whenMs);
    await ref.update({version, sendAtMs: whenMs, taskName, updatedAt: FieldValue.serverTimestamp()});
    await tasks.cancel(x.taskName).catch(() => {});
    await audit(req, "broadcast_rescheduled", {id, title: (x.msg || {}).title, from: new Date(x.sendAtMs).toISOString(),
      to: new Date(whenMs).toISOString()});
    return res.json({ok: true, sendAt: new Date(whenMs).toISOString()});
  }
  if (act === "cancel") {
    await ref.update({version, status: "cancelled", cancelledBy: req.staff.email, cancelledAt: FieldValue.serverTimestamp()});
    await tasks.cancel(x.taskName).catch(() => {});
    await audit(req, "broadcast_cancelled", {id, title: (x.msg || {}).title});
    return res.json({ok: true});
  }
  // Send now: the old timer becomes a no-op (version changes).
  await ref.update({version});
  await tasks.cancel(x.taskName).catch(() => {});
  const out = await fire(id, version, {uid: req.staff.uid, email: req.staff.email});
  await audit(req, "broadcast_sent_early", {id, title: (x.msg || {}).title, result: out});
  res.json({ok: true, ...out});
});

// Stop a launch pop-up.
r.put("/popups/:id", allow("broadcast.send"), async (req, res) => {
  const {id} = req.params;
  if (!SAFE.test(id)) throw bad("Unknown pop-up.");
  const ref = db.collection("appPopups").doc(id);
  if (!(await ref.get()).exists) throw notFound("Pop-up not found.");
  await ref.update({active: false, stoppedBy: req.staff.email, stoppedAt: FieldValue.serverTimestamp()});
  await audit(req, "popup_stopped", {id});
  res.json({ok: true});
});

// Runs a scheduled broadcast (timer or "send now"). Only the matching
// version runs, once.
async function fire(id, version, by) {
  const ref = db.collection("scheduledBroadcasts").doc(id);
  const x = await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) return null;
    const d = s.data();
    if (d.status !== "scheduled" || d.version !== version) return null;
    tx.update(ref, {status: "sending"});
    return d;
  });
  if (!x) return {skipped: true};
  try {
    const out = await deliver(id, x.msg, x.spec, by || x.createdBy || {uid: "system", email: "scheduled"});
    await ref.update({status: "sent", sentAt: FieldValue.serverTimestamp(), result: out});
    return out;
  } catch (e) {
    await ref.update({status: "failed", error: String(e.message || e).slice(0, 300), failedAt: FieldValue.serverTimestamp()});
    return {failed: true, error: String(e.message || e)};
  }
}

// Called by the Cloud Tasks timer (no staff sign-in; signed by our own
// service account instead). Mounted outside the staff-only API.
const timer = express.Router();
timer.post("/fire-broadcast", async (req, res) => {
  if (!(await tasks.verifyCaller(req))) return res.status(403).json({error: "Not allowed."});
  const id = String((req.body || {}).id || "");
  const version = Number((req.body || {}).version);
  if (!SAFE.test(id) || !Number.isInteger(version)) return res.status(400).json({error: "Bad task."});
  const out = await fire(id, version, null);
  await audit({get: () => "", ip: "cloud-tasks"}, "broadcast_sent_scheduled", {id, version, result: out});
  // 200 even on a failed send: the error is shown in the console; no blind retries.
  res.json({ok: !out.failed, ...out});
});

module.exports = r;
module.exports.timer = timer;
module.exports._fire = fire;
