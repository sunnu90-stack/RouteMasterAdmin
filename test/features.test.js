// Tests for v4 features: email sign-in code, upgrade requests, payment
// settings, promo codes, notes, targeted broadcasts, safety, GPS hub,
// insights, team members, consolidated report.   node test/features.test.js
const path = require("path");
const assert = require("assert");
const fake = require("./fake-firebase");
require.cache[path.join(__dirname, "..", "lib", "firebase.js")] = {
  id: "fake", filename: "fake", loaded: true, exports: fake,
};
const mail = [];
global.__testMailHook = async (m) => { mail.push(m); };
const app = require("../server");
const {_store: store, _users: users, _sent: sent, Timestamp} = fake;

function seed() {
  const now = Date.now();
  const put = (p, d) => store.set(p, d);
  for (const [u, role] of [["boss", "superadmin"], ["pm1", "pm"], ["mgr", "management"], ["dev1", "developer"]]) {
    users.set(u, {uid: u, email: u + "@navgati.test"});
    put("staff/" + u, {email: u + "@navgati.test", name: u, role, active: true});
  }
  users.set("ownerA1", {uid: "ownerA1"});
  put("users/ownerA1", {companyName: "Alpha Roadways", phone: "9876543210", gstin: "24ABCDE1234F1Z5",
    address: "Ring Road, Surat, Gujarat", subscription: {tier: 1, expiryDate: "5/1/2027", addOns: []},
    fcmTokens: ["tokA_aaaaaaaaaaaaaaaaaaaaaaaa", "dead_bbbbbbbbbbbbbbbbbbbbbbbb"],
    appInfo: {version: "5.0.2", build: "7", patch: 3, platform: "android", lastSeenDay: new Date().toISOString().slice(0, 10)}});
  put("users/ownerB22", {companyName: "Beta Logistics", phone: "9000000002", gstin: "27AAAAA0000A1Z5",
    address: "Pune, Maharashtra", subscription: {tier: 0}, fcmTokens: ["tokB_cccccccccccccccccccccccc"]});
  put("users/ownerA1/drivers/d1", {name: "Ravi Kumar", phone: "9123456789", dlNum: "GJ0120190012345", trustPoints: 100});
  put("users/ownerA1/staff/9555512345", {phone10: "9555512345", name: "Clerk", role: "accounts", status: "active", memberUid: "clerk1"});
  users.set("clerk1", {uid: "clerk1", claims: {ownerUid: "ownerA1", navgatiRole: "accounts"}});
  put("staffInvites/9555512345", {ownerUid: "ownerA1", role: "accounts"});
  put("users/ownerA1/trackers/v1", {vehicleNo: "GJ01AB1234", trackingEnabled: true});
  put("users/ownerA1/fuelEvents/f1", {vehicleNo: "GJ01AB1234", kind: "refuel", litres: 120, at: Timestamp.fromMillis(now)});
  put("users/ownerA1/healthAlerts/h1", {vehicleNo: "GJ01AB1234", severity: "high", message: "Engine hot", open: true, at: Timestamp.fromMillis(now)});
  put("trackerIndex/861234567890123", {ownerUid: "ownerA1", vehicleNo: "GJ01AB1234", trackingEnabled: true});
  put("upgradeRequests/q1", {uid: "ownerA1", companyName: "Alpha Roadways", currentTier: 1, requestedTier: 2,
    addOns: ["live_gps"], months: 1, listPrice: 5298, discount: 0, amount: 5298, status: "pending", createdAt: Timestamp.fromMillis(now)});
  put("upgradeRequests/q2", {uid: "ownerB22", companyName: "Beta Logistics", currentTier: 0, requestedTier: 1,
    months: 1, amount: 799, status: "pending", createdAt: Timestamp.fromMillis(now)});
  put("fraudAlerts/a1", {kind: "duplicate_gstin", severity: "high", title: "Same GSTIN on 2 accounts",
    uids: ["ownerA1", "ownerB22"], status: "open", count: 1, createdAt: Timestamp.fromMillis(now)});
  put("marketLoads/m1", {route: "Surat → Delhi", postedByUid: "ownerB22", postedByName: "Beta", moderation: "pending",
    moderationReason: "New poster", status: 0, postedDate: "6/12/2026"});
  put("marketLoads/m2", {route: "Pune → Goa", postedByUid: "ownerB22", postedByName: "Beta", moderation: "pending", status: 0});
  const day = new Date(now + 5.5 * 3600e3).toISOString().slice(0, 10);
  put(`usageDaily/${day}_ownerA1`, {uid: "ownerA1", day, counts: {findLoad: 5, khata: 2}});
  put(`usageDaily/${day}_ownerB22`, {uid: "ownerB22", day, counts: {findLoad: 1}});
  put(`appErrors/${day}_abc`, {day, message: "Null check operator", where: "main_shell.dart:120", count: 4, version: "5.0.2+7"});
}

(async () => {
  seed();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (who, method, url, body, prefix = "tok-") => {
    const res = await fetch(base + url, {method, headers: {
      ...(who ? {Authorization: "Bearer " + prefix + who} : {}),
      ...(body ? {"Content-Type": "application/json"} : {})}, body: body ? JSON.stringify(body) : undefined});
    const ct = res.headers.get("content-type") || "";
    return {status: res.status, body: ct.includes("json") ? await res.json() : await res.text(), headers: res.headers};
  };
  const ok = (r, msg) => assert.strictEqual(r.status, 200, `${msg}: ${r.status} ${JSON.stringify(r.body)}`);
  let r;

  // ── sign-in: 6 hours, then the emailed code ──
  r = await call("boss", "GET", "/api/me", null, "old-");
  assert.strictEqual(r.status, 401); assert.strictEqual(r.body.relogin, true, "signed out after 6 h");
  r = await call("boss", "GET", "/api/me"); ok(r, "me without mail set up");
  assert.strictEqual(r.body.signinCodeOn, false);
  process.env.GMAIL_USER = "navgati.alerts@gmail.com";
  process.env.GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
  r = await call("boss", "GET", "/api/me");
  assert.strictEqual(r.status, 401); assert.strictEqual(r.body.needCode, true, "code required");
  r = await call("boss", "GET", "/api/signin/status"); ok(r, "status");
  assert.strictEqual(r.body.codeRequired, true); assert.strictEqual(r.body.verified, false);
  r = await call("boss", "POST", "/api/signin/send-code"); ok(r, "send code");
  assert.strictEqual(mail.length, 1); assert.strictEqual(mail[0].to, "boss@navgati.test");
  const code = mail[0].subject.match(/(\d{6})/)[1];
  assert.strictEqual((await call("boss", "POST", "/api/signin/send-code")).status, 400, "45 s wait between codes");
  r = await call("boss", "POST", "/api/signin/verify-code", {code: code === "000000" ? "111111" : "000000"});
  assert.strictEqual(r.status, 400, "wrong code");
  ok(await call("boss", "POST", "/api/signin/verify-code", {code}), "right code");
  r = await call("boss", "GET", "/api/me"); ok(r, "me after code"); assert.strictEqual(r.body.signinCodeOn, true);
  assert.strictEqual((await call("boss", "POST", "/api/signin/verify-code", {code})).status, 400, "code used once");
  // other staff still need their own code → verify them through the store
  for (const u of ["pm1", "mgr", "dev1"]) {
    ok(await call(u, "POST", "/api/signin/send-code"), "code " + u);
    const c = mail[mail.length - 1].subject.match(/(\d{6})/)[1];
    ok(await call(u, "POST", "/api/signin/verify-code", {code: c}), "verify " + u);
  }

  // ── upgrade requests ──
  r = await call("mgr", "GET", "/api/payments/requests"); ok(r, "requests"); assert.strictEqual(r.body.length, 2);
  assert.strictEqual((await call("mgr", "PUT", "/api/payments/requests/q1", {decision: "approve", method: "UPI"})).status, 403);
  assert.strictEqual((await call("pm1", "PUT", "/api/payments/requests/q1", {decision: "approve"})).status, 400, "method needed");
  ok(await call("pm1", "PUT", "/api/payments/requests/q1", {decision: "approve", method: "UPI", reference: "UTR9"}), "approve");
  let u = store.get("users/ownerA1");
  assert.strictEqual(u.subscription.tier, 2); assert.deepStrictEqual(u.subscription.addOns, ["live_gps"]);
  assert.match(u.subscription.expiryDate, /^\d{4}-\d{2}-\d{2}$/);
  assert(store.get("upgradeRequests/q1").status === "approved");
  assert([...store.keys()].some((k) => k.startsWith("adminPayments/")), "payment recorded");
  assert([...store.keys()].some((k) => k.startsWith("users/ownerA1/notifications/")), "customer told in app");
  assert(!store.get("users/ownerA1").fcmTokens.some((t) => t.startsWith("dead")), "dead phone forgotten");
  assert.strictEqual((await call("pm1", "PUT", "/api/payments/requests/q1", {decision: "reject", note: "x"})).status, 400, "decided once");
  assert.strictEqual((await call("pm1", "PUT", "/api/payments/requests/q2", {decision: "reject"})).status, 400, "reason needed");
  ok(await call("pm1", "PUT", "/api/payments/requests/q2", {decision: "reject", note: "Payment not received"}), "reject");
  assert.strictEqual(store.get("users/ownerB22").subscription.tier, 0);

  // ── payment settings, codes, expiring ──
  assert.strictEqual((await call("pm1", "PUT", "/api/payments/settings", {upiId: "x@y"})).status, 403);
  assert.strictEqual((await call("boss", "PUT", "/api/payments/settings", {upiId: "not a upi"})).status, 400);
  ok(await call("boss", "PUT", "/api/payments/settings", {upiId: "navgati@okhdfcbank", payeeName: "Watchaugs",
    razorpayKeyId: "rzp_test_x", referral: {enabled: true, rewardTier: 1, rewardDays: 30, newUserDays: 15}}), "settings");
  assert.strictEqual(store.get("appConfig/payments").razorpay.enabled, false, "Razorpay stays off");
  r = await call("mgr", "GET", "/api/payments/settings"); ok(r, "get settings"); assert.strictEqual(r.body.referral.newUserDays, 15);
  ok(await call("pm1", "POST", "/api/payments/codes", {code: "diwali-25", kind: "discount", percent: 25, maxUses: 100}), "code");
  assert.strictEqual((await call("pm1", "POST", "/api/payments/codes", {code: "DIWALI25", kind: "discount", percent: 10})).status, 400, "dup");
  assert.strictEqual((await call("pm1", "POST", "/api/payments/codes", {code: "NGABC123", kind: "trial", trialDays: 5})).status, 400, "reserved");
  ok(await call("pm1", "POST", "/api/payments/codes", {code: "TRY30", kind: "trial", trialTier: 2, trialDays: 30}), "trial code");
  ok(await call("pm1", "PUT", "/api/payments/codes/TRY30", {active: false}), "disable");
  r = await call("mgr", "GET", "/api/payments/codes"); ok(r, "codes"); assert.strictEqual(r.body.codes.length, 2);
  store.set("users/ownerB22", {...store.get("users/ownerB22"), subscription: {tier: 1, expiryDate: "2026-12-08"}});
  r = await call("mgr", "GET", "/api/payments/expiring"); ok(r, "expiring");
  assert(r.body.some((x) => x.uid === "ownerB22"));

  // ── notes & follow-ups ──
  ok(await call("dev1", "POST", "/api/notes", {uid: "ownerA1", text: "Call about Business plan", followUp: "2020-01-01"}), "note");
  assert.strictEqual((await call("mgr", "POST", "/api/notes", {uid: "ownerA1", text: "x"})).status, 403);
  r = await call("mgr", "GET", "/api/notes"); ok(r, "due"); assert.strictEqual(r.body.length, 1);
  ok(await call("pm1", "PUT", "/api/notes/" + r.body[0].id, {done: true}), "done");
  r = await call("mgr", "GET", "/api/notes?uid=ownerA1"); assert.strictEqual(r.body[0].done, true);

  // ── targeted broadcasts ──
  const before = sent.length;
  r = await call("pm1", "POST", "/api/broadcasts", {title: "GST update", body: "x", target: "state", state: "24", preview: true});
  ok(r, "preview"); assert.strictEqual(r.body.companies, 1); assert.strictEqual(sent.length, before);
  r = await call("pm1", "POST", "/api/broadcasts", {title: "GST update", body: "x", target: "state", state: "24"}); ok(r, "state send");
  assert.strictEqual(r.body.companies, 1); assert.strictEqual(r.body.pushed, 1);
  r = await call("pm1", "POST", "/api/broadcasts", {title: "Pune meet", target: "city", city: "pune"}); ok(r, "city");
  assert.strictEqual(r.body.companies, 1);
  r = await call("pm1", "POST", "/api/broadcasts", {title: "Hi", target: "companies", uids: "ownerA1, ownerB22"}); ok(r, "chosen");
  assert.strictEqual(r.body.companies, 2);
  r = await call("pm1", "POST", "/api/broadcasts", {title: "Hi", target: "plan", tier: 3});
  assert.strictEqual(r.status, 400, "nobody on Enterprise");
  r = await call("mgr", "GET", "/api/broadcasts"); ok(r, "list"); assert(r.body.some((b) => b.target === "city"));

  // ── safety ──
  r = await call("mgr", "GET", "/api/safety/alerts"); ok(r, "alerts"); assert.strictEqual(r.body.length, 1);
  assert.strictEqual((await call("mgr", "PUT", "/api/safety/alerts/a1", {status: "resolved"})).status, 403);
  ok(await call("pm1", "PUT", "/api/safety/alerts/a1", {status: "resolved", note: "Same owner, two branches"}), "resolve");
  r = await call("mgr", "GET", "/api/safety/alerts"); assert.strictEqual(r.body.length, 0);
  ok(await call("pm1", "PUT", "/api/safety/settings", {newPosterApproval: true, minApprovedLoads: 2, burstPerHour: 10}), "mod settings");
  r = await call("mgr", "GET", "/api/safety/settings"); assert.strictEqual(r.body.newPosterApproval, true);
  r = await call("mgr", "GET", "/api/safety/loads"); ok(r, "held loads"); assert.strictEqual(r.body.length, 2);
  ok(await call("pm1", "PUT", "/api/safety/loads/m1", {decision: "approve"}), "approve load");
  assert.strictEqual(store.get("posterStats/ownerB22").approved, 1);
  assert.strictEqual((await call("pm1", "PUT", "/api/safety/loads/m2", {decision: "reject"})).status, 400);
  ok(await call("pm1", "PUT", "/api/safety/loads/m2", {decision: "reject", reason: "Fake route"}), "reject load");
  assert.strictEqual(store.get("marketLoads/m2").status, 4);

  // ── driver reputation follows console edits ──
  ok(await call("pm1", "PUT", "/api/network/drivers/ownerA1/d1", {isBlacklisted: true, blacklistReason: "Theft"}), "bl");
  const {repKey} = require("../lib/reputation");
  assert.strictEqual(store.get("driverReputation/" + repKey("9123456789")).isBlacklisted, true);
  assert.strictEqual(store.get("driverReputation/" + repKey("GJ0120190012345")).isBlacklisted, true);

  // ── GPS hub ──
  r = await call("mgr", "GET", "/api/fleet/trackers"); ok(r, "trackers"); assert.strictEqual(r.body[0].company, "Alpha Roadways");
  assert.strictEqual(r.body[0].imei, "…890123");
  r = await call("mgr", "GET", "/api/fleet/company/ownerA1"); ok(r, "gps company");
  assert.strictEqual(r.body.fuelEvents[0].litres, 120); assert.strictEqual(r.body.healthAlerts.length, 1);

  // ── insights ──
  r = await call("mgr", "GET", "/api/insights?days=7"); ok(r, "insights");
  assert(r.body.versions.some((v) => v.version.startsWith("5.0.2+7")));
  assert.strictEqual(r.body.features[0].key, "findLoad"); assert.strictEqual(r.body.features[0].companies, 2);
  assert.strictEqual(r.body.errorTotal, 4); assert(r.body.unused.length > 0);

  // ── team members ──
  r = await call("mgr", "GET", "/api/users/ownerA1/team"); ok(r, "team"); assert.strictEqual(r.body[0].phone, "••••2345");
  assert.strictEqual((await call("mgr", "PUT", "/api/users/ownerA1/team/9555512345", {action: "remove"})).status, 403);
  ok(await call("pm1", "PUT", "/api/users/ownerA1/team/9555512345", {action: "remove"}), "remove member");
  assert.strictEqual(users.get("clerk1").claims, null); assert(!store.get("staffInvites/9555512345"));
  assert.strictEqual(store.get("users/ownerA1/staff/9555512345").status, "removed");

  // ── companies show plan dates in one format ──
  r = await call("mgr", "GET", "/api/users/ownerB22"); ok(r, "company"); assert.strictEqual(r.body.subscription.expiryDate, "2026-12-08");

  // ── overview & reports ──
  r = await call("mgr", "GET", "/api/dashboard"); ok(r, "dashboard");
  assert.strictEqual(r.body.upgradesPending, 0); assert.strictEqual(r.body.loadsHeld, 0);
  r = await call("mgr", "GET", "/api/reports/consolidated/xlsx"); ok(r, "consolidated");
  assert(String(r.headers.get("content-disposition")).includes("navgati-consolidated"));
  assert.strictEqual((await call("mgr", "GET", "/api/reports/consolidated/pptx")).status, 400, "slides later");
  ok(await call("mgr", "GET", "/api/reports/upgrades?format=csv"), "upgrades csv");

  // ── feature switches include the new ones ──
  r = await call("mgr", "GET", "/api/me");
  for (const k of ["driverMode", "gpsHub", "dispatch", "routeCalc"]) {
    assert(r.body.catalog.features.some((f) => f.key === k), "switch " + k);
  }

  // ── trip stages: loaded / in transit, photos, timing report ──
  const hAgo = (h) => new Date(Date.now() - h * 36e5).toISOString();
  store.set("users/ownerA1/ledgers/T1", {date: "7/12/2026", vehicleNo: "GJ01AB1234", driverName: "Ravi Kumar", route: "Surat → Pune",
    tripPhase: "loading_docs_uploaded", isInTransit: true, estimatedArrival: hAgo(-10), loadingDocPath: "cloud:tripPhotos/T1_loading_docs_uploaded",
    lastStageBy: "driver", phaseTimes: {dispatched: hAgo(6), loading_docs_uploaded: hAgo(2)}});
  store.set("users/ownerA1/ledgers/T2", {date: "1/12/2026", vehicleNo: "GJ01ZZ0001", route: "Old trip", isInTransit: true,
    dispatchedAt: hAgo(80), estimatedArrival: hAgo(20)});
  store.set("users/ownerB22/ledgers/T3", {date: "2/12/2026", vehicleNo: "MH12XY9999", route: "Pune → Nashik", tripPhase: "completed",
    isInTransit: false, phaseTimes: {dispatched: hAgo(30), loading_docs_uploaded: hAgo(28), en_route: hAgo(27),
      unloading_docs_uploaded: hAgo(20), completed: hAgo(19)}});
  store.set("users/ownerA1/tripPhotos/T1_loading_docs_uploaded", {b64: "QUJD", by: "driver", driverName: "Ravi Kumar"});
  r = await call("mgr", "GET", "/api/network/intransit"); ok(r, "in transit");
  assert.deepStrictEqual(r.body.rows.map((x) => x.id).sort(), ["T1", "T2"]);
  const t1 = r.body.rows.find((x) => x.id === "T1");
  const t2 = r.body.rows.find((x) => x.id === "T2");
  assert.strictEqual(t1.phaseName, "Loaded"); assert.strictEqual(t1.loadPhoto, true); assert.strictEqual(t1.byDriver, true);
  assert(t1.hoursInStage >= 1.9 && t1.hoursInStage <= 2.1);
  assert.strictEqual(t2.phase, "dispatched", "older trips count as dispatched"); assert.strictEqual(t2.overdue, true);
  assert.strictEqual(r.body.byStage.loading_docs_uploaded, 1); assert.strictEqual(r.body.overdue, 1);
  r = await call("mgr", "GET", "/api/network/intransit?uid=ownerB22"); ok(r, "one company"); assert.strictEqual(r.body.rows.length, 0);
  r = await call("mgr", "GET", "/api/network/trips/ownerA1/T1/photo/loading_docs_uploaded"); ok(r, "photo");
  assert.strictEqual(r.body.b64, "QUJD");
  assert.strictEqual((await call("mgr", "GET", "/api/network/trips/ownerA1/T1/photo/unloading_docs_uploaded")).status, 404);
  assert.strictEqual((await call("mgr", "GET", "/api/network/trips/ownerA1/T1/photo/bogus")).status, 400);
  r = await call("mgr", "GET", "/api/network/trips?uid=ownerA1"); ok(r, "trips");
  assert.strictEqual(r.body.rows.find((x) => x.id === "T2").phaseTimes.dispatched, store.get("users/ownerA1/ledgers/T2").dispatchedAt);
  // super admin moves a trip to "Unloaded": still in transit, stage time recorded
  ok(await call("boss", "PUT", "/api/network/trips/ownerA1/T1", {tripPhase: "unloading_docs_uploaded", reason: "Owner called: truck unloaded"}), "stage edit");
  let led = store.get("users/ownerA1/ledgers/T1");
  assert.strictEqual(led.isInTransit, true); assert.ok(led.phaseTimes.unloading_docs_uploaded);
  ok(await call("boss", "PUT", "/api/network/trips/ownerA1/T1", {tripPhase: "completed", reason: "Owner called: delivered today"}), "delivered");
  assert.strictEqual(store.get("users/ownerA1/ledgers/T1").isInTransit, false);
  r = await call("mgr", "GET", "/api/dashboard"); ok(r, "dashboard 2"); assert.strictEqual(r.body.inTransit, 1);
  r = await call("mgr", "GET", "/api/reports/trip_timing?format=csv"); ok(r, "trip timing");
  const csv = String(r.body);
  assert(csv.includes("MH12XY9999") && csv.includes("Hours: dispatch"), "timing rows");
  assert(/MH12XY9999.*,8,1,11(,|$|\r?\n)/.test(csv.replace(/"/g, "")), "hours: loaded→unloaded 8, unloaded→delivered 1, total 11");
  ok(await call("mgr", "GET", "/api/reports/intransit?format=csv"), "in transit csv");
  ok(await call("mgr", "GET", "/api/reports/consolidated/xlsx"), "consolidated with new sheets");

  server.close();
  console.log("All v4 feature tests passed.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
