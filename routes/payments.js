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

module.exports = r;
module.exports.revenue = revenue;
