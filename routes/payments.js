// Payments & revenue: payments recorded by staff (UPI, bank, cash…) and an
// estimate of monthly revenue from current plans and add-ons.
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {TIERS, TIER_PRICES, ADD_ONS, PAYMENT_METHODS} = require("../lib/catalog");
const {str, int, oneOf, iso, bad, notFound} = require("../lib/http");

const r = express.Router();

async function count(q) {
  try {
    return (await q.count().get()).data().count;
  } catch (e) {
    return 0;
  }
}

// Estimated monthly revenue = accounts per plan × price + add-ons sold.
// Uses count() queries only (cheap).
async function revenue() {
  const users = db.collection("users");
  const tiers = await Promise.all(TIERS.map((_, i) => count(users.where("subscription.tier", "==", i))));
  const addOns = await Promise.all(ADD_ONS.map((a) =>
    count(users.where("subscription.addOns", "array-contains", a.id))));
  const plans = tiers.reduce((sum, n, i) => sum + n * TIER_PRICES[i], 0);
  const extras = addOns.reduce((sum, n, i) => sum + n * ADD_ONS[i].price, 0);
  return {
    total: plans + extras, plans, addOns: extras,
    tiers: TIERS.map((name, i) => ({name, accounts: tiers[i], price: TIER_PRICES[i]})),
    addOnSales: ADD_ONS.map((a, i) => ({...a, accounts: addOns[i]})),
    paying: tiers.slice(1).reduce((a, b) => a + b, 0),
    note: "Estimate from current plans and add-ons; extra users/vehicles not included.",
  };
}

r.get("/", allow("payments.view"), async (_req, res) => {
  const snap = await db.collection("adminPayments").orderBy("at", "desc").limit(300).get()
      .catch(() => db.collection("adminPayments").limit(300).get());
  const rows = snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, uid: x.uid || "", companyName: x.companyName || x.userName || "",
      amount: Number(x.amount) || 0, plan: x.planName || x.plan || "", method: x.method || "",
      reference: x.reference || "", note: x.note || "", appliedPlan: x.appliedPlan === true,
      expiryDate: x.expiryDate || "", by: x.byEmail || "", at: iso(x.at)};
  }).sort((a, b) => b.at.localeCompare(a.at));
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const thisMonth = rows.filter((p) => p.at && new Date(p.at) >= monthStart);
  res.json({
    rows,
    lifetime: rows.reduce((a, p) => a + p.amount, 0),
    thisMonth: thisMonth.reduce((a, p) => a + p.amount, 0),
    thisMonthCount: thisMonth.length,
    revenue: await revenue(),
  });
});

r.post("/", allow("payments.edit"), async (req, res) => {
  const b = req.body || {};
  const uid = str(b.uid, 128);
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(uid)) throw bad("Find the account first.");
  const amount = Number(b.amount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e7) throw bad("Enter the amount received (₹).");
  const method = oneOf(b.method, PAYMENT_METHODS, "");
  if (!method) throw bad("Choose how it was paid.");
  const tier = int(b.tier, {min: -1, max: 3, def: -1});
  const applyPlan = b.applyPlan === true && tier >= 0;
  const expiryDate = str(b.expiryDate, 10);
  if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) throw bad("Valid-until date must look like 2027-03-31.");
  const userRef = db.collection("users").doc(uid);
  const u = await userRef.get();
  if (!u.exists) throw notFound("Account not found.");
  const doc = {
    uid, companyName: u.get("companyName") || "", amount, method,
    tier: tier >= 0 ? tier : null, planName: tier >= 0 ? TIERS[tier] : "Other",
    reference: str(b.reference, 60), note: str(b.note, 300), appliedPlan: applyPlan,
    expiryDate, byEmail: req.staff.email, at: FieldValue.serverTimestamp(),
  };
  const ref = await db.collection("adminPayments").add(doc);
  if (applyPlan) {
    await userRef.set({subscription: {tier, expiryDate}, updatedAt: FieldValue.serverTimestamp()},
        {merge: true});
  }
  await audit(req, "payment_recorded", {paymentId: ref.id, uid, amount, method,
    plan: doc.planName, appliedPlan: applyPlan});
  res.json({ok: true, id: ref.id});
});


// ════════════════════════════════════════════════════════════════
// Payment settings (shown in the app's plan screen)
// appConfig/payments: {upiId, payeeName, instructions, razorpay{enabled,keyId}}
// Razorpay stays OFF until the account, key and payment function exist.
// ════════════════════════════════════════════════════════════════
const {planDate, daysUntil, plusDays} = require("../lib/dates");
const {notifyUsers} = require("../lib/notify");
const {ADD_ON_IDS, monthlyValue} = require("../lib/catalog");

r.get("/settings", allow("payments.view"), async (_req, res) => {
  const [p, ref] = await Promise.all([db.collection("appConfig").doc("payments").get(),
    db.collection("promoSettings").doc("referral").get()]);
  res.json({payments: p.exists ? p.data() : {}, referral: ref.exists ? ref.data() :
    {enabled: false, rewardTier: 1, rewardDays: 30, newUserDays: 30}});
});

r.put("/settings", allow("payments.settings"), async (req, res) => {
  const b = req.body || {};
  const upiId = str(b.upiId, 60);
  if (upiId && !/^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/.test(upiId)) throw bad("UPI ID should look like navgati@okhdfcbank.");
  await db.collection("appConfig").doc("payments").set({
    upiId, payeeName: str(b.payeeName, 60), instructions: str(b.instructions, 300),
    // Placeholder: switched on only after the Razorpay integration is built.
    razorpay: {enabled: false, keyId: str(b.razorpayKeyId, 40)},
    updatedBy: req.staff.email, updatedAt: FieldValue.serverTimestamp(),
  }, {merge: true});
  const rf = b.referral || {};
  await db.collection("promoSettings").doc("referral").set({
    enabled: rf.enabled === true, rewardTier: int(rf.rewardTier, {min: 1, max: 3, def: 1}),
    rewardDays: int(rf.rewardDays, {min: 1, max: 365, def: 30}),
    newUserDays: int(rf.newUserDays, {min: 0, max: 365, def: 30}),
    updatedBy: req.staff.email, updatedAt: FieldValue.serverTimestamp(),
  }, {merge: true});
  await audit(req, "payment_settings_changed", {upiId, referral: rf});
  res.json({ok: true});
});

// ════════════════════════════════════════════════════════════════
// Upgrade requests: the app asks; staff approve once payment is in.
// ════════════════════════════════════════════════════════════════
r.get("/requests", allow("payments.view"), async (req, res) => {
  const status = oneOf(req.query.status, ["pending", "approved", "rejected", "all"], "pending");
  let q = db.collection("upgradeRequests");
  if (status !== "all") q = q.where("status", "==", status);
  const snap = await q.limit(300).get();
  res.json(snap.docs.map((d) => {
    const x = d.data();
    return {id: d.id, uid: x.uid, companyName: x.companyName || "", phone: x.phone || "",
      currentTier: x.currentTier ?? 0, requestedTier: x.requestedTier ?? 0,
      currentName: TIERS[x.currentTier] || "", requestedName: TIERS[x.requestedTier] || "",
      addOns: x.addOns || [], extraUsers: x.extraUsers || 0, extraVehicleBlocks: x.extraVehicleBlocks || 0,
      months: x.months || 1, listPrice: x.listPrice || 0, discount: x.discount || 0, amount: x.amount || 0,
      promoCode: x.promoCode || "", payerNote: x.payerNote || "", status: x.status,
      decision: x.decision || null, createdAt: iso(x.createdAt)};
  }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
});

r.put("/requests/:id", allow("upgrades.decide"), async (req, res) => {
  const id = str(req.params.id, 80);
  if (!/^[A-Za-z0-9_-]+$/.test(id)) throw bad("Invalid request.");
  const b = req.body || {};
  const decision = oneOf(b.decision, ["approve", "reject"], "");
  if (!decision) throw bad("Choose approve or reject.");
  const ref = db.collection("upgradeRequests").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw notFound("Request not found.");
  const x = snap.data();
  if (x.status !== "pending") throw bad("This request was already decided.");
  const note = str(b.note, 300);
  if (decision === "reject") {
    if (!note) throw bad("Please give a reason. The customer sees it.");
    await ref.update({status: "rejected", decision: {by: req.staff.email, note, atMs: Date.now()}});
    await notifyUsers([x.uid], {title: "Plan request not approved", body: note, type: "upgrade_rejected"});
    await audit(req, "upgrade_rejected", {requestId: id, uid: x.uid, note});
    return res.json({ok: true});
  }
  const method = oneOf(b.method, PAYMENT_METHODS, "");
  if (!method) throw bad("Choose how the payment was received.");
  const amount = Number(b.amount ?? x.amount);
  if (!Number.isFinite(amount) || amount < 0) throw bad("Enter the amount received.");
  const userRef = db.collection("users").doc(x.uid);
  const u = await userRef.get();
  if (!u.exists) throw notFound("The account no longer exists.");
  const cur = u.get("subscription") || {};
  // Renewing the same plan extends from the current end date.
  const curEnd = planDate(cur.expiryDate);
  const from = cur.tier === x.requestedTier && curEnd && daysUntil(curEnd) > 0 ? curEnd : undefined;
  const expiryDate = planDate(b.expiryDate) || plusDays(30 * (x.months || 1), from);
  const sub = {tier: x.requestedTier, expiryDate,
    addOns: (x.addOns || []).filter((a) => ADD_ON_IDS.includes(a)),
    extraUsers: x.extraUsers || 0, extraVehicleBlocks: x.extraVehicleBlocks || 0};
  await userRef.set({subscription: sub, updatedAt: FieldValue.serverTimestamp()}, {merge: true});
  const pay = await db.collection("adminPayments").add({uid: x.uid, companyName: x.companyName || "",
    amount, method, tier: x.requestedTier, planName: TIERS[x.requestedTier], reference: str(b.reference, 60),
    note: `Upgrade request ${id}${x.promoCode ? " · code " + x.promoCode : ""}`, appliedPlan: true, expiryDate,
    requestId: id, byEmail: req.staff.email, at: FieldValue.serverTimestamp()});
  await ref.update({status: "approved", decision: {by: req.staff.email, method, amount,
    reference: str(b.reference, 60), expiryDate, paymentId: pay.id, note, atMs: Date.now()}});
  if (x.promoCode) {
    await db.collection("promoCodes").doc(x.promoCode).update({used: FieldValue.increment(1)}).catch(() => {});
  }
  await notifyUsers([x.uid], {title: `${TIERS[x.requestedTier]} plan is active`,
    body: `Thank you! Valid until ${expiryDate}.`, type: "upgrade_approved"});
  await audit(req, "upgrade_approved", {requestId: id, uid: x.uid, tier: TIERS[x.requestedTier], amount, method, expiryDate});
  res.json({ok: true, expiryDate, monthly: monthlyValue(sub)});
});

// Plans ending in the next 7 days (renewal reminders go out automatically
// from the app's nightly job; this list is for follow-up calls).
r.get("/expiring", allow("payments.view"), async (_req, res) => {
  const snap = await db.collection("users").where("subscription.tier", ">", 0).limit(3000).get();
  const rows = [];
  snap.forEach((d) => {
    const sub = d.get("subscription") || {};
    const end = planDate(sub.expiryDate);
    const left = daysUntil(end);
    if (left !== null && left <= 7) {
      rows.push({uid: d.id, companyName: d.get("companyName") || "", tier: sub.tier, tierName: TIERS[sub.tier],
        expiryDate: end, daysLeft: left, monthly: monthlyValue(sub)});
    }
  });
  res.json(rows.sort((a, b) => a.daysLeft - b.daysLeft));
});

// ════════════════════════════════════════════════════════════════
// Promo & referral codes
// promoCodes/{CODE}: kind "discount" (percent off an upgrade request) or
// "trial" (free days of a plan, applied at once by the app's backend).
// ════════════════════════════════════════════════════════════════
r.get("/codes", allow("payments.view"), async (_req, res) => {
  const [codes, refs] = await Promise.all([db.collection("promoCodes").limit(500).get(),
    db.collection("referrals").limit(500).get()]);
  res.json({
    codes: codes.docs.map((d) => {
      const x = d.data();
      return {code: d.id, kind: x.kind, percent: x.percent || 0, trialTier: x.trialTier || 0,
        trialDays: x.trialDays || 0, maxUses: x.maxUses || 0, used: x.used || 0,
        expiresAt: x.expiresAt || "", active: x.active !== false, note: x.note || "",
        createdBy: x.createdBy || "", createdAt: iso(x.createdAt)};
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    referrals: refs.docs.map((d) => {
      const x = d.data();
      return {id: d.id, referrerUid: x.referrerUid, referrerName: x.referrerName || "",
        newUid: x.newUid, newName: x.newName || "", code: x.code || "", rewarded: x.rewarded === true,
        at: iso(x.at)};
    }).sort((a, b) => b.at.localeCompare(a.at)),
  });
});

r.post("/codes", allow("promo.manage"), async (req, res) => {
  const b = req.body || {};
  const code = str(b.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length < 4) throw bad("Codes need 4–20 letters or numbers.");
  if (/^NG[A-Z0-9]{6}$/.test(code)) throw bad("Codes starting with NG + 6 characters are reserved for referral codes.");
  const kind = oneOf(b.kind, ["discount", "trial"], "");
  if (!kind) throw bad("Choose discount or free trial.");
  const doc = {kind, maxUses: int(b.maxUses, {min: 0, max: 100000, def: 0}), used: 0,
    expiresAt: planDate(b.expiresAt), active: true, note: str(b.note, 200),
    createdBy: req.staff.email, createdAt: FieldValue.serverTimestamp()};
  if (kind === "discount") {
    doc.percent = int(b.percent, {min: 1, max: 100, def: 0});
    if (!doc.percent) throw bad("Enter the discount percent (1–100).");
  } else {
    doc.trialTier = int(b.trialTier, {min: 1, max: 3, def: 1});
    doc.trialDays = int(b.trialDays, {min: 1, max: 365, def: 0});
    if (!doc.trialDays) throw bad("Enter the number of free days.");
  }
  const ref = db.collection("promoCodes").doc(code);
  if ((await ref.get()).exists) throw bad("That code already exists.");
  await ref.set(doc);
  await audit(req, "promo_created", {code, ...doc, createdAt: undefined});
  res.json({ok: true, code});
});

r.put("/codes/:code", allow("promo.manage"), async (req, res) => {
  const code = str(req.params.code, 20).toUpperCase();
  const ref = db.collection("promoCodes").doc(code);
  if (!(await ref.get()).exists) throw notFound("Code not found.");
  const active = (req.body || {}).active === true;
  await ref.update({active});
  await audit(req, active ? "promo_enabled" : "promo_disabled", {code});
  res.json({ok: true});
});

module.exports = r;
module.exports.revenue = revenue;
