// Fleet Market (used commercial vehicles) — the NavGati team's controls.
//   marketAds        listings (app writes its own; review fields are ours)
//   marketChats      buyer ↔ seller chats (+ msgs); token status and
//                    unlocked phone numbers are set here, never by the app
//   marketTokens     UPI token claims from buyers, confirmed here
//   marketRequests   inspection / RC transfer bookings, reports, sales
//   marketWanted     "Wanted" posts from buyers
//   appConfig/market settings the app reads (fees, limits, tax rates, demo)
// Lists are read when a page opens (no live listeners) and capped.
const express = require("express");
const {db, FieldValue, Timestamp} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {notifyUsers} = require("../lib/notify");
const {str, int, bool, oneOf, iso, bad, notFound} = require("../lib/http");
const M = require("../lib/market");

const r = express.Router();
const cfgRef = () => db.collection("appConfig").doc("market");
const ads = () => db.collection("marketAds");
const chats = () => db.collection("marketChats");
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const id = (v) => {
  if (!ID.test(String(v || ""))) throw bad("Unknown item.");
  return String(v);
};

async function config() {
  const s = await cfgRef().get();
  const saved = s.exists ? s.data() : {};
  return {...M.DEFAULT_CONFIG, ...saved,
    fixedFees: {...M.DEFAULT_CONFIG.fixedFees, ...(saved.fixedFees || {})},
    stateRates: {...M.DEFAULT_CONFIG.stateRates, ...(saved.stateRates || {})}};
}

function adRow(d) {
  const x = d.data();
  return {id: d.id, title: x.title || `${x.make || ""} ${x.model || ""}`.trim(), make: x.make || "", model: x.model || "",
    body: x.body || "", year: x.year || 0, gvwT: x.gvwT || 0, km: x.km || 0, priceL: Number(x.priceL) || 0,
    city: x.city || "", state: x.state || "", stateName: M.STATE_NAMES[x.state] || x.state || "",
    permit: x.permit || "", sellerUid: x.sellerUid || "", sellerName: x.sellerName || "", sellerKind: x.sellerKind || "owner",
    description: x.description || "", photos: Array.isArray(x.photos) ? x.photos : [], photoMatch: x.photoMatch || "",
    status: x.status || "live", review: x.review || "pending", reviewNote: x.reviewNote || "", featured: x.featured === true,
    demo: x.demo === true, leads: x.leads || 0, reports: x.reports || 0, soldTo: x.soldToName || "",
    createdAt: iso(x.createdAt), updatedAt: iso(x.updatedAt)};
}

async function recentAds(limit = 500) {
  const snap = await ads().orderBy("createdAt", "desc").limit(limit).get()
      .catch(() => ads().limit(limit).get());
  return snap.docs.map(adRow);
}

// ── Summary (numbers for the page header) ───────────────────────
r.get("/summary", allow("market.view"), async (_req, res) => {
  const [list, tokens, requests, wanted, cfg] = await Promise.all([
    recentAds(),
    db.collection("marketTokens").where("status", "==", "pending").limit(200).get(),
    db.collection("marketRequests").where("status", "==", "open").limit(300).get(),
    db.collection("marketWanted").where("status", "==", "open").limit(300).get(),
    config(),
  ]);
  const live = list.filter((a) => ["live", "reserved"].includes(a.status) && a.review !== "down");
  res.json({
    live: live.length, liveReal: live.filter((a) => !a.demo).length, demoAds: list.filter((a) => a.demo).length,
    review: list.filter((a) => a.review === "pending" && a.status !== "removed").length,
    reported: list.filter((a) => a.reports > 0 && a.review !== "down").length,
    reserved: list.filter((a) => a.status === "reserved").length,
    sold: list.filter((a) => a.status === "sold").length,
    tokensPending: tokens.size, requestsOpen: requests.size, wantedOpen: wanted.size,
    demo: cfg.demo === true, enabled: cfg.enabled !== false,
  });
});

// ── Listings ────────────────────────────────────────────────────
r.get("/ads", allow("market.view"), async (req, res) => {
  const view = oneOf(req.query.view, ["review", "live", "reported", "sold", "demo", "removed", "all"], "review");
  const list = await recentAds();
  const pick = {
    review: (a) => a.review === "pending" && a.status !== "removed",
    live: (a) => ["live", "reserved"].includes(a.status) && a.review !== "down",
    reported: (a) => a.reports > 0 && a.review !== "down",
    sold: (a) => a.status === "sold",
    demo: (a) => a.demo,
    removed: (a) => a.review === "down" || a.status === "removed",
    all: () => true,
  }[view];
  res.json(list.filter(pick));
});

function cleanPhotos(list) {
  if (!Array.isArray(list)) return null;
  return list.slice(0, 8).map((p) => ({url: str(p && p.url, 600), credit: str(p && p.credit, 160),
    source: str(p && p.source, 600)})).filter((p) => /^https:\/\//.test(p.url));
}

r.put("/ads/:id", allow("market.edit"), async (req, res) => {
  const ref = ads().doc(id(req.params.id));
  const snap = await ref.get();
  if (!snap.exists) throw notFound("This listing no longer exists.");
  const b = req.body || {};
  const action = oneOf(b.action, ["approve", "fix", "down", "restore", "feature", "unfeature", "edit"], "");
  if (!action) throw bad("Pick an action.");
  const note = str(b.note, 300);
  const upd = {updatedAt: FieldValue.serverTimestamp(), reviewedBy: req.staff.email, reviewedAt: FieldValue.serverTimestamp()};
  let tell = null;
  if (action === "approve") Object.assign(upd, {review: "approved", reviewNote: ""});
  if (action === "fix") {
    if (!note) throw bad("Write what the seller should fix.");
    Object.assign(upd, {review: "fix", reviewNote: note});
    tell = {title: "Please fix your Fleet Market ad", body: note};
  }
  if (action === "down") {
    if (!note) throw bad("Write why the ad is taken down (the seller sees it).");
    Object.assign(upd, {review: "down", reviewNote: note});
    tell = {title: "Your Fleet Market ad was taken down", body: note};
  }
  if (action === "restore") Object.assign(upd, {review: "approved", reviewNote: "", reports: 0});
  if (action === "feature") upd.featured = true;
  if (action === "unfeature") upd.featured = false;
  if (action === "edit") {
    const photos = cleanPhotos(b.photos);
    if (photos) upd.photos = photos;
    if (b.priceL !== undefined) {
      const p = Number(b.priceL);
      if (!(p > 0 && p < 1000)) throw bad("Price should be in lakh, between 0 and 1000.");
      upd.priceL = Math.round(p * 100) / 100;
    }
    if (b.photoMatch !== undefined) upd.photoMatch = oneOf(b.photoMatch, ["exact", "series", "similar", "own"], "similar");
  }
  await ref.update(upd);
  const seller = snap.get("sellerUid");
  if (tell && seller && snap.get("demo") !== true) {
    await notifyUsers([seller], {...tell, type: "market_review", data: {adId: snap.id}, rich: {action: {kind: "market"}}}).catch(() => {});
  }
  await audit(req, "market_ad_" + action, {adId: snap.id, note});
  res.json({ok: true});
});

// ── Tokens (UPI claims) ─────────────────────────────────────────
r.get("/tokens", allow("market.view"), async (req, res) => {
  const view = oneOf(req.query.view, ["pending", "held", "done", "all"], "pending");
  const snap = await db.collection("marketTokens").orderBy("createdAt", "desc").limit(300).get()
      .catch(() => db.collection("marketTokens").limit(300).get());
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, adId: x.adId || "", adTitle: x.adTitle || "", buyerName: x.buyerName || "", sellerName: x.sellerName || "",
      buyerUid: x.buyerUid || "", sellerUid: x.sellerUid || "", amount: Number(x.amount) || 0, utr: x.utr || "",
      status: x.status || "pending", note: x.note || "", demo: x.demo === true, createdAt: iso(x.createdAt),
      decidedAt: iso(x.decidedAt), decidedBy: x.decidedBy || "", holdUntil: iso(x.holdUntil)};
  });
  const pick = {pending: (t) => t.status === "pending", held: (t) => t.status === "held",
    done: (t) => ["released", "refunded", "rejected"].includes(t.status), all: () => true}[view];
  res.json(rows.filter(pick));
});

async function phoneOf(uid) {
  if (!uid || uid === "navgati-demo") return "";
  const s = await db.collection("users").doc(uid).get();
  return s.exists ? String(s.get("phone") || "") : "";
}

r.put("/tokens/:id", allow("market.edit"), async (req, res) => {
  const ref = db.collection("marketTokens").doc(id(req.params.id));
  const snap = await ref.get();
  if (!snap.exists) throw notFound("This token no longer exists.");
  const t = snap.data();
  const status = oneOf((req.body || {}).status, ["held", "released", "refunded", "rejected"], "");
  if (!status) throw bad("Pick what happened to the token.");
  const allowed = {pending: ["held", "rejected"], held: ["released", "refunded"]}[t.status] || [];
  if (!allowed.includes(status)) throw bad(`A ${t.status} token can't be marked ${status}.`);
  const note = str((req.body || {}).note, 300);
  if (["rejected", "refunded"].includes(status) && !note) throw bad("Write a short reason (both sides see it).");
  const cfg = await config();
  const now = Date.now();
  const upd = {status, note, decidedAt: FieldValue.serverTimestamp(), decidedBy: req.staff.email};
  const chatRef = chats().doc(t.chatId || snap.id);
  const chatUpd = {tokenStatus: status, lastAt: FieldValue.serverTimestamp()};
  const adRef = ads().doc(id(t.adId));
  let adUpd = null;
  let text = "";
  if (status === "held") {
    upd.holdUntil = Timestamp.fromMillis(now + cfg.holdHours * 3600e3);
    chatUpd.phones = {buyer: await phoneOf(t.buyerUid), seller: await phoneOf(t.sellerUid)};
    adUpd = {status: "reserved", reservedChat: chatRef.id, reservedUntil: upd.holdUntil};
    text = `NavGati received the ₹${Number(t.amount).toLocaleString("en-IN")} token. The truck is reserved for ${cfg.holdHours} hours and phone numbers are now visible to both of you.`;
  }
  if (status === "rejected") text = `The token payment could not be confirmed: ${note}`;
  if (status === "refunded") {
    adUpd = {status: "live", reservedChat: "", reservedUntil: null};
    text = `The token was refunded to the buyer: ${note}`;
  }
  if (status === "released") {
    text = "The token was released to the seller (less NavGati's fees). Deal closed — thank you!";
  }
  await ref.update(upd);
  const chatSnap = await chatRef.get();
  if (chatSnap.exists) {
    await chatRef.update({...chatUpd, lastText: text, lastBy: "system"});
    await chatRef.collection("msgs").add({from: "system", kind: "system", text, at: FieldValue.serverTimestamp()});
  }
  const adSnap = await adRef.get();
  if (adUpd && adSnap.exists) {
    if (status !== "refunded" || adSnap.get("reservedChat") === chatRef.id) await adRef.update({...adUpd, updatedAt: FieldValue.serverTimestamp()});
  }
  const who = [t.buyerUid, t.sellerUid].filter((u) => u && u !== "navgati-demo");
  if (who.length) {
    await notifyUsers(who, {title: "Fleet Market: token " + status, body: text, type: "market_token",
      data: {adId: t.adId || ""}, rich: {action: {kind: "market"}}}).catch(() => {});
  }
  await audit(req, "market_token_" + status, {tokenId: snap.id, adId: t.adId, amount: t.amount, note});
  res.json({ok: true});
});

// ── Requests: inspection, RC transfer, reports, sales ───────────
r.get("/requests", allow("market.view"), async (req, res) => {
  const kind = oneOf(req.query.kind, ["inspection", "transfer", "report", "sold", "all"], "all");
  const view = oneOf(req.query.view, ["open", "done", "all"], "open");
  const snap = await db.collection("marketRequests").orderBy("createdAt", "desc").limit(400).get()
      .catch(() => db.collection("marketRequests").limit(400).get());
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, kind: x.kind || "", adId: x.adId || "", adTitle: x.adTitle || "", uid: x.uid || "", name: x.name || "",
      fromState: x.fromState || "", toState: x.toState || "", estimate: Number(x.estimate) || 0, fee: Number(x.fee) || 0,
      reason: x.reason || "", note: x.note || "", soldToName: x.soldToName || "", soldPriceL: Number(x.soldPriceL) || 0,
      successFee: Number(x.successFee) || 0, status: x.status || "open", staffNote: x.staffNote || "",
      createdAt: iso(x.createdAt)};
  });
  res.json(rows.filter((x) => (kind === "all" || x.kind === kind) &&
    (view === "all" || (view === "open" ? ["open", "in_progress"].includes(x.status) : ["done", "closed"].includes(x.status)))));
});

r.put("/requests/:id", allow("market.edit"), async (req, res) => {
  const ref = db.collection("marketRequests").doc(id(req.params.id));
  const snap = await ref.get();
  if (!snap.exists) throw notFound();
  const status = oneOf((req.body || {}).status, ["open", "in_progress", "done", "closed"], "");
  if (!status) throw bad("Pick a status.");
  const staffNote = str((req.body || {}).note, 300);
  await ref.update({status, staffNote, updatedAt: FieldValue.serverTimestamp(), updatedBy: req.staff.email});
  const k = snap.get("kind");
  const uid = snap.get("uid");
  if (uid && uid !== "navgati-demo" && ["inspection", "transfer"].includes(k) && ["in_progress", "done"].includes(status)) {
    const what = k === "inspection" ? "NavGati Assured inspection" : "RC transfer service";
    await notifyUsers([uid], {title: `${what}: ${status === "done" ? "done" : "in progress"}`,
      body: staffNote || snap.get("adTitle") || "", type: "market_service", rich: {action: {kind: "market"}}}).catch(() => {});
  }
  // A report closed as valid takes the ad down; "closed" = no action.
  if (k === "report" && status === "done" && snap.get("adId")) {
    await ads().doc(id(snap.get("adId"))).update({review: "down", reviewNote: staffNote || "Removed after a report.",
      updatedAt: FieldValue.serverTimestamp()}).catch(() => {});
  }
  await audit(req, "market_request_" + status, {requestId: snap.id, kind: k});
  res.json({ok: true});
});

// ── Wanted posts ────────────────────────────────────────────────
r.get("/wanted", allow("market.view"), async (_req, res) => {
  const snap = await db.collection("marketWanted").orderBy("createdAt", "desc").limit(300).get()
      .catch(() => db.collection("marketWanted").limit(300).get());
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, name: x.name || "", need: x.need || "", body: x.body || "", budgetL: Number(x.budgetL) || 0,
      state: x.state || "", stateName: M.STATE_NAMES[x.state] || "", area: x.area || "", needBy: x.needBy || "",
      notes: x.notes || "", status: x.status || "open", demo: x.demo === true, createdAt: iso(x.createdAt)};
  }));
});

r.put("/wanted/:id", allow("market.edit"), async (req, res) => {
  const ref = db.collection("marketWanted").doc(id(req.params.id));
  if (!(await ref.get()).exists) throw notFound();
  const status = oneOf((req.body || {}).status, ["open", "closed", "removed"], "");
  if (!status) throw bad("Pick a status.");
  await ref.update({status, updatedAt: FieldValue.serverTimestamp()});
  await audit(req, "market_wanted_" + status, {wantedId: ref.id});
  res.json({ok: true});
});

// ── Chats on demo ads: the team answers as the demo seller ──────
r.get("/chats", allow("market.view"), async (_req, res) => {
  const snap = await chats().where("demo", "==", true).limit(200).get();
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, adTitle: x.adTitle || "", sellerName: x.sellerName || "", buyerName: x.buyerName || "",
      lastText: x.lastText || "", lastBy: x.lastBy || "", lastAt: iso(x.lastAt), offerL: Number(x.offerL) || 0,
      offerStatus: x.offerStatus || "", tokenStatus: x.tokenStatus || ""};
  }).sort((a, b) => b.lastAt.localeCompare(a.lastAt)));
});

r.get("/chats/:id/msgs", allow("market.view"), async (req, res) => {
  const ref = chats().doc(id(req.params.id));
  const c = await ref.get();
  if (!c.exists || c.get("demo") !== true) throw notFound("Only chats on demo ads are shown here.");
  const snap = await ref.collection("msgs").orderBy("at", "desc").limit(60).get();
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {from: x.from === c.get("buyerUid") ? "buyer" : x.from === "system" ? "system" : "seller",
      kind: x.kind || "text", text: x.text || "", amountL: Number(x.amountL) || 0, at: iso(x.at)};
  }).reverse());
});

r.post("/chats/:id/msgs", allow("market.edit"), async (req, res) => {
  const ref = chats().doc(id(req.params.id));
  const c = await ref.get();
  if (!c.exists || c.get("demo") !== true) throw notFound("Only chats on demo ads can be answered here.");
  const b = req.body || {};
  const kind = oneOf(b.kind, ["text", "accept", "decline"], "text");
  const text = kind === "accept" ? `Offer of ₹${c.get("offerL")} L accepted. Pay the token to reserve the truck.` :
    kind === "decline" ? "Sorry, I can't accept that offer." : str(b.text, 500);
  if (!text) throw bad("Write a message.");
  await ref.collection("msgs").add({from: "navgati-demo", kind: kind === "text" ? "text" : "system", text, at: FieldValue.serverTimestamp()});
  await ref.update({lastText: text, lastBy: "navgati-demo", lastAt: FieldValue.serverTimestamp(),
    ...(kind === "accept" ? {offerStatus: "accepted"} : kind === "decline" ? {offerStatus: "declined"} : {})});
  const buyer = c.get("buyerUid");
  if (buyer) {
    await notifyUsers([buyer], {title: c.get("sellerName") || "Seller", body: text, type: "market_chat",
      rich: {action: {kind: "market"}}}).catch(() => {});
  }
  res.json({ok: true});
});

// ── Settings (appConfig/market) ─────────────────────────────────
r.get("/settings", allow("market.view"), async (_req, res) => {
  res.json({config: await config(), states: M.STATES.map(([code, name]) => ({code, name}))});
});

r.put("/settings", allow("market.settings"), async (req, res) => {
  const b = req.body || {};
  const money = (v, max) => int(v, {min: 0, max, def: 0});
  const fixed = b.fixedFees || {};
  const rates = {};
  for (const c of M.STATE_CODES) {
    const v = Number((b.stateRates || {})[c]);
    if (!(v >= 0 && v <= 30)) throw bad(`Tax rate for ${M.STATE_NAMES[c]} should be 0–30 %.`);
    rates[c] = Math.round(v * 100) / 100;
  }
  const arr = (v, n, min, max) => {
    const a = Array.isArray(v) ? v.slice(0, n).map(Number) : [];
    if (a.length !== n || a.some((x) => !(x >= min && x <= max))) return null;
    return a;
  };
  const data = {
    enabled: bool(b.enabled), demo: bool(b.demo),
    tokenAmount: money(b.tokenAmount, 500000), bookingFee: money(b.bookingFee, 50000), holdHours: int(b.holdHours, {min: 1, max: 720, def: 72}),
    inspectionFee: money(b.inspectionFee, 100000), transferFeeSame: money(b.transferFeeSame, 100000),
    transferFeeInter: money(b.transferFeeInter, 200000),
    successFeePct: arr(b.successFeePct, 4, 0, 10), adLimits: arr(b.adLimits, 4, 0, 10000),
    maxPhotos: int(b.maxPhotos, {min: 1, max: 10, def: 6}), reviewHours: int(b.reviewHours, {min: 1, max: 240, def: 24}),
    hideAfterReports: int(b.hideAfterReports, {min: 1, max: 50, def: 3}),
    refundShare: Math.min(1, Math.max(0, Number(b.refundShare) || 0)),
    fixedFees: {noc: money(fixed.noc, 100000), rereg: money(fixed.rereg, 100000), fitness: money(fixed.fitness, 100000),
      hsrp: money(fixed.hsrp, 100000), permit: money(fixed.permit, 500000)},
    stateRates: rates,
  };
  if (!data.successFeePct || !data.adLimits) throw bad("Fill all four plan columns for success fee and ad limits.");
  if (data.bookingFee > data.tokenAmount) throw bad("The booking fee can't be more than the token.");
  await cfgRef().set({...data, updatedAt: FieldValue.serverTimestamp(), updatedBy: req.staff.email});
  await audit(req, "market_settings", {demo: data.demo, enabled: data.enabled, tokenAmount: data.tokenAmount});
  res.json({ok: true});
});

// ── Demo listings ───────────────────────────────────────────────
r.post("/demo/seed", allow("market.settings"), async (req, res) => {
  const list = M.demoAds();
  const now = Date.now();
  const batch = db.batch();
  list.forEach((a, i) => {
    batch.set(ads().doc(a.id), {...a.data, createdAt: Timestamp.fromMillis(now - i * 5.5 * 3600e3),
      updatedAt: FieldValue.serverTimestamp()});
  });
  const wanted = [
    ["Mining contractor", "2 × 14-wheel tippers", "tipper", 24, "GJ", "Bhavnagar", "Within 15 days", "Loan needed."],
    ["Fleet owner", "20 kL diesel tanker", "tanker", 16, "GJ", "Jamnagar", "Within 30 days", "PESO licence needed."],
    ["Dealer", "32 ft container", "container", 21, "GJ", "Vapi", "This month", "BS-VI preferred."],
  ];
  wanted.forEach((w, i) => batch.set(db.collection("marketWanted").doc("demo-w" + (i + 1)), {uid: "navgati-demo",
    name: w[0], need: w[1], body: w[2], budgetL: w[3], state: w[4], area: w[5], needBy: w[6], notes: w[7],
    alerts: false, status: "open", demo: true, createdAt: Timestamp.fromMillis(now - i * 9 * 3600e3)}));
  await batch.commit();
  await cfgRef().set({demo: true, updatedAt: FieldValue.serverTimestamp(), updatedBy: req.staff.email}, {merge: true});
  await audit(req, "market_demo_seed", {ads: list.length});
  res.json({ok: true, ads: list.length, wanted: wanted.length});
});

r.delete("/demo", allow("market.settings"), async (req, res) => {
  const [a, w, c] = await Promise.all([ads().where("demo", "==", true).limit(400).get(),
    db.collection("marketWanted").where("demo", "==", true).limit(100).get(),
    chats().where("demo", "==", true).limit(400).get()]);
  const batch = db.batch();
  [...a.docs, ...w.docs, ...c.docs].forEach((d) => batch.delete(d.ref));
  await batch.commit();
  await cfgRef().set({demo: false, updatedAt: FieldValue.serverTimestamp(), updatedBy: req.staff.email}, {merge: true});
  await audit(req, "market_demo_clear", {ads: a.size, wanted: w.size, chats: c.size});
  res.json({ok: true, ads: a.size, wanted: w.size, chats: c.size});
});

module.exports = r;
module.exports._config = config;
