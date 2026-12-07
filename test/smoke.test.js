// Smoke test: runs every API route against the in-memory stand-in.
//   node test/smoke.test.js
const path = require("path");
const assert = require("assert");
const fake = require("./fake-firebase");
require.cache[path.join(__dirname, "..", "lib", "firebase.js")] = {
  id: "fake", filename: "fake", loaded: true, exports: fake,
};
const app = require("../server");
// Pretend Surepass: answers only *.surepass.app; everything else is real.
const surepassCalls = [];
const realFetch = global.fetch;
global.fetch = async (url, opt) => {
  if (!String(url).includes("surepass.app")) return realFetch(url, opt);
  surepassCalls.push({url: String(url), body: JSON.parse(opt.body)});
  const json = (o) => ({ok: true, status: 200, json: async () => o});
  if (String(url).includes("/rc/")) {
    return json({success: true, data: {owner_name: "ALPHA ROADWAYS", rc_status: "ACTIVE",
      insurance_upto: "2025-01-01", fit_up_to: "2028-01-01"}});
  }
  if (String(url).includes("/driving-license/")) return json({success: true, data: {name: "DRIVER X", doe: "2035-01-01"}});
  if (String(url).includes("/pan/")) return json({success: true, data: {full_name: "SOME BODY"}});
  return json({success: true, data: {legal_name: "ALPHA ROADWAYS", gstin_status: "Active", account_exists: true, full_name: "ALPHA ROADWAYS"}});
};
const {Timestamp, _store: store, _users: users, _sent: sent} = fake;

function seed() {
  const now = Date.now();
  const put = (p, d) => store.set(p, d);
  users.set("boss", {uid: "boss", email: "boss@navgati.test"});
  users.set("mgr", {uid: "mgr", email: "mgr@navgati.test"});
  users.set("ownerA1", {uid: "ownerA1", email: "a@x.test"});
  put("staff/boss", {email: "boss@navgati.test", name: "Boss", role: "superadmin", active: true});
  put("staff/mgr", {email: "mgr@navgati.test", name: "Mgr", role: "management", active: true});
  put("staff/off", {email: "off@navgati.test", role: "pm", active: false});
  put("users/ownerA1", {companyName: "Alpha Roadways", phone: "9876543210", email: "alpha@x.test",
    gstin: "24ABCDE1234F1Z5", bankAccount: "123456789012", panNumber: "ABCDE1234F",
    subscription: {tier: 1}, updatedAt: Timestamp.fromMillis(now)});
  put("users/ownerB22", {companyName: "Beta Logistics", phone: "9123456780", subscription: {tier: 0}});
  put("users/ownerA1/ledgers/t1", {date: "2026-12-01", freightBilled: 50000});
  put("users/ownerA1/fleet/v1", {number: "GJ01AB1234", ownerName: "Alpha Roadways", docs: [{name: "Insurance", expiryDate: "2027-01-31"}]});
  put("users/ownerA1/drivers/d1", {name: "Ravi", phone10: "9000000000"});
  put("users/ownerA1/consents/v1", {policyVersion: "v1", purposes: {location: true, documents: true, notifications: false}});
  put("users/ownerA1/alerts/al1", {type: "overspeed", vehicleNo: "GJ01AB1234", createdAt: Timestamp.fromMillis(now - 3600e3)});
  put("marketLoads/l1", {route: "Ahmedabad → Pune", status: 0, postedByUid: "ownerA1", postedDate: "2026-12-04", bids: [{}]});
  put("complaints/c1", {reporterName: "Alpha", targetName: "Driver X", targetType: "driver", targetId: "poster9", tripId: "l2", reason: "Late", status: "pending", submittedAt: Timestamp.fromMillis(now)});
  put("complaints/c2", {reporterName: "Alpha", targetName: "Shady Traders", targetType: "consignor", targetId: "ownerA1", reason: "Didn't pay", suggestedPoints: -40, status: "pending", submittedAt: Timestamp.fromMillis(now)});
  put("complaints/c3", {reporterName: "Beta", targetName: "Nobody Known", targetType: "driver", targetId: "ownerB22", reason: "Rude", status: "pending", submittedAt: Timestamp.fromMillis(now)});
  put("users/ownerA1/drivers/d2", {name: "Driver X", dlNum: "GJ0120190012345", dob: "1990-05-01", trustPoints: 100, violations: [{}, {}]});
  put("marketLoads/l2", {route: "Surat → Delhi", status: 1, bookedByUid: "ownerA1", postedDate: "1/1/2026"});
  put("loadEvents/e1", {status: "dispatched", vehicleNo: "GJ01AB1234", route: "Surat → Delhi", timestamp: Timestamp.fromMillis(now)});
  put("kredxApplications/k1", {uid: "ownerA1", partyName: "Tata", invoiceAmount: 100000, requestedAmount: 80000, status: 1, updatedAt: Timestamp.fromMillis(now)});
  put("partyTrust/ownerA1_Tata", {uid: "ownerA1", partyName: "Tata", trustPoints: 90, isBlacklisted: false, phone: "9999988888"});
  put("live_locations/v1", {vehicleNo: "GJ01AB1234", sharing: true, updatedAt: Timestamp.fromMillis(now)});
  put("aiUsage/ownerA1_" + new Date().toISOString().slice(0, 10), {uid: "ownerA1", day: new Date().toISOString().slice(0, 10), count: 12});
  put("auditLog/r1", {action: "retention_cleanup", byUid: "system", details: {liveLocations: 3}, at: Timestamp.fromMillis(now - 3600e3)});
  put("appConfig/android", {minBuild: 6, latestBuild: 7});
}

(async () => {
  seed();
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (who, method, url, body) => {
    const res = await fetch(base + url, {method, headers: {
      ...(who ? {Authorization: "Bearer tok-" + who} : {}),
      ...(body ? {"Content-Type": "application/json"} : {})}, body: body ? JSON.stringify(body) : undefined});
    const ct = res.headers.get("content-type") || "";
    return {status: res.status, body: ct.includes("json") ? await res.json() : await res.text(), headers: res.headers};
  };
  const ok = (r, msg) => assert.strictEqual(r.status, 200, `${msg}: ${r.status} ${JSON.stringify(r.body)}`);
  let r;

  // auth
  assert.strictEqual((await call(null, "GET", "/api/me")).status, 401);
  assert.strictEqual((await call("off", "GET", "/api/me")).status, 403);
  r = await call("boss", "GET", "/api/me"); ok(r, "me");
  assert(r.body.permissions.includes("staff.manage"));

  // dashboard
  r = await call("mgr", "GET", "/api/dashboard"); ok(r, "dashboard");
  assert.strictEqual(r.body.users, 2); assert.strictEqual(r.body.trips, 1);
  assert.deepStrictEqual(r.body.tiers, [1, 1, 0, 0]); assert(r.body.lastRetention);

  // control
  r = await call("mgr", "PUT", "/api/control/features", {flags: {kredx: false}});
  assert.strictEqual(r.status, 403, "management can't edit control");
  ok(await call("boss", "PUT", "/api/control/features", {flags: {kredx: false, bogus: false}}), "flags");
  assert.deepStrictEqual(store.get("appConfig/features").flags, {kredx: false});
  r = await call("boss", "PUT", "/api/control/android", {minBuild: 9, latestBuild: 7});
  assert.strictEqual(r.status, 400);
  ok(await call("boss", "PUT", "/api/control/android", {minBuild: 7, latestBuild: 7, maintenance: true,
    maintenanceMessage: "Back at 5 PM", updateUrl: "https://play.google.com/x"}), "android");
  assert.strictEqual(store.get("appConfig/android").maintenance, true);
  ok(await call("boss", "PUT", "/api/control/announcement", {active: true, title: "Diwali offer", level: "info"}), "banner");
  ok(await call("boss", "PUT", "/api/control/legal", {grievanceName: "S S", grievanceEmail: "g@navgati.in"}), "legal");
  r = await call("mgr", "GET", "/api/control"); ok(r, "control get");
  assert.strictEqual(r.body.features.find((f) => f.key === "kredx").on, false);

  // broadcasts
  ok(await call("boss", "POST", "/api/broadcasts", {title: "Hello", body: "Test"}), "broadcast");
  assert.strictEqual(sent.length, 1);
  r = await call("mgr", "GET", "/api/broadcasts"); ok(r, "broadcast list");
  assert.strictEqual(r.body[0].status, "sent"); assert.strictEqual(r.body[0].push, "sent");

  // users
  r = await call("mgr", "GET", "/api/users?q=alpha"); ok(r, "users");
  assert.strictEqual(r.body.total, 1); assert.strictEqual(r.body.rows[0].phone, "••••3210");
  r = await call("boss", "GET", "/api/users"); assert.strictEqual(r.body.rows.find((x) => x.uid === "ownerA1").phone, "9876543210");
  r = await call("mgr", "GET", "/api/users/ownerA1"); ok(r, "user detail");
  assert.strictEqual(r.body.profile.bankAccount, "••••9012"); assert.strictEqual(r.body.counts.trips, 1);
  assert.strictEqual(r.body.consents.length, 1);
  ok(await call("boss", "PUT", "/api/users/ownerA1/plan", {tier: 2, expiryDate: "2027-03-31"}), "plan");
  assert.strictEqual(store.get("users/ownerA1").subscription.tier, 2);
  assert.strictEqual(store.get("users/ownerA1").companyName, "Alpha Roadways");
  assert.strictEqual((await call("boss", "PUT", "/api/users/ownerA1/control", {status: "suspended"})).status, 400);
  ok(await call("boss", "PUT", "/api/users/ownerA1/control", {status: "suspended", reason: "Unpaid", features: {kredx: false, fleet: true}}), "control");
  assert.deepStrictEqual(store.get("accountControl/ownerA1").features, {kredx: false});
  assert.strictEqual((await call("mgr", "POST", "/api/users/ownerA1/delete", {confirm: "ownerA1"})).status, 403);
  assert.strictEqual((await call("boss", "POST", "/api/users/ownerA1/delete", {confirm: "nope"})).status, 400);

  // operations
  r = await call("mgr", "GET", "/api/ops/complaints"); ok(r, "complaints"); assert.strictEqual(r.body.length, 3);
  r = await call("boss", "PUT", "/api/ops/complaints/c1", {status: "approved", adminNote: "ok"}); ok(r, "approve");
  // driver found through the booked load; 3rd demerit → auto-blacklist
  let drv = store.get("users/ownerA1/drivers/d2");
  assert.strictEqual(drv.trustPoints, 90); assert.strictEqual(drv.violations.length, 3); assert.strictEqual(drv.isBlacklisted, true);
  assert.strictEqual((await call("boss", "PUT", "/api/ops/complaints/c1", {status: "approved"})).status, 400, "no double decision");
  ok(await call("boss", "PUT", "/api/ops/complaints/c2", {status: "approved"}), "consignor approve");
  assert.strictEqual(store.get("partyTrust/ownerA1_Shady_Traders").trustPoints, 60);
  r = await call("boss", "PUT", "/api/ops/complaints/c3", {status: "approved"});
  assert.strictEqual(r.status, 409); assert(r.body.needDriver);
  ok(await call("boss", "PUT", "/api/ops/complaints/c3", {status: "approved", driverPath: "users/ownerA1/drivers/d1", points: -5}), "picked driver");
  assert.strictEqual(store.get("users/ownerA1/drivers/d1").trustPoints, 95);
  r = await call("mgr", "GET", "/api/ops/kredx"); ok(r, "kredx"); assert.strictEqual(r.body[0].statusName, "Submitted");
  ok(await call("boss", "PUT", "/api/ops/kredx/k1", {status: 3, approvedAmount: 75000}), "kredx update");
  r = await call("mgr", "GET", "/api/ops/loads"); ok(r, "loads"); assert.strictEqual(r.body[0].bids, 1);
  r = await call("mgr", "GET", "/api/ops/trust"); ok(r, "trust"); assert.strictEqual(r.body.find((x) => x.partyName === "Tata").phone, "••••8888");
  ok(await call("boss", "PUT", "/api/ops/trust/ownerA1_Tata", {isBlacklisted: true, blacklistReason: "Fraud"}), "trust");
  ok(await call("boss", "DELETE", "/api/ops/loads/l1", {reason: "spam"}), "remove load");

  // fleet + ai
  r = await call("mgr", "GET", "/api/fleet"); ok(r, "fleet");
  assert.strictEqual(r.body.liveSharing.length, 1); assert.strictEqual(r.body.alerts[0].owner, "ownerA1");
  r = await call("mgr", "GET", "/api/ai"); ok(r, "ai"); assert.strictEqual(r.body.total, 12);
  assert.strictEqual(r.body.topUsers[0].companyName, "Alpha Roadways");

  // compliance
  r = await call("boss", "POST", "/api/compliance/incidents", {title: "Lost laptop", severity: "high",
    personalData: true, detectedAt: new Date().toISOString()}); ok(r, "incident");
  const incId = r.body.id;
  r = await call("mgr", "GET", "/api/compliance/incidents"); ok(r, "incidents");
  assert(r.body[0].certInDue);
  ok(await call("boss", "PUT", "/api/compliance/incidents/" + incId, {status: "contained",
    certInReportedAt: new Date().toISOString()}), "incident update");
  assert.strictEqual(store.get("incidents/" + incId).title, "Lost laptop");
  assert(store.get("incidents/" + incId).detectedAt, "detected date kept");
  r = await call("boss", "POST", "/api/compliance/requests", {type: "deletion", requesterContact: "a@x.test",
    receivedAt: new Date().toISOString()}); ok(r, "request");
  const reqId = r.body.id;
  assert(store.get("dataRequests/" + reqId).dueAt);
  ok(await call("boss", "POST", "/api/compliance/grievances", {subject: "Data use", contact: "b@x.test",
    receivedAt: new Date(Date.now() - 2 * 864e5).toISOString()}), "grievance");
  r = await call("mgr", "GET", "/api/compliance/summary"); ok(r, "summary");
  assert.strictEqual(r.body.grievanceOfficerSet, true); assert.strictEqual(r.body.grievancesUnacknowledged24h, 1);
  r = await call("mgr", "GET", "/api/compliance/retention"); ok(r, "retention"); assert.strictEqual(r.body.healthy, true);
  r = await call("mgr", "GET", "/api/compliance/consents"); ok(r, "consents"); assert.strictEqual(r.body.purposes.location, 1);
  r = await call("mgr", "GET", "/api/compliance/audit?action=control"); ok(r, "audit");
  assert(r.body.length >= 4);

  // ── old-dashboard features ──
  r = await call("mgr", "GET", "/api/dashboard"); ok(r, "dashboard 2");
  assert(r.body.revenue && r.body.revenue.total >= 0); assert.strictEqual(r.body.signups.days.length, 14);
  r = await call("mgr", "GET", "/api/ops/activity"); ok(r, "activity");
  assert.strictEqual(r.body.events.length, 1); assert(r.body.loads.length >= 1);
  assert.strictEqual((await call("mgr", "PUT", "/api/ops/loads/l2", {targetPrice: 5})).status, 403);
  ok(await call("boss", "PUT", "/api/ops/loads/l2", {targetPrice: 42000, status: 2, materialType: "Steel", weightTons: 20}), "edit load");
  assert.strictEqual(store.get("marketLoads/l2").targetPrice, 42000);
  r = await call("boss", "POST", "/api/ops/loads/purge", {days: 7}); ok(r, "purge dry"); assert.strictEqual(r.body.wouldRemove, 1);
  assert(store.get("marketLoads/l2"), "dry run deletes nothing");
  r = await call("boss", "POST", "/api/ops/loads/purge", {days: 7, confirm: true}); assert.strictEqual(r.body.removed, 1);
  assert(!store.get("marketLoads/l2"));
  ok(await call("boss", "POST", "/api/ops/trust", {partyName: "Fake Co", reason: "Fraud"}), "manual blacklist");
  assert.strictEqual(store.get("partyTrust/global_Fake_Co").isBlacklisted, true);

  r = await call("mgr", "GET", "/api/network/trips"); ok(r, "trips"); assert.strictEqual(r.body.rows[0].company, "Alpha Roadways");
  r = await call("mgr", "GET", "/api/network/trips?uid=ownerA1&size=10"); ok(r, "trips uid");
  assert.strictEqual((await call("mgr", "PUT", "/api/network/trips/ownerA1/t1", {freightBilled: 1, reason: "testing a change"})).status, 403);
  assert.strictEqual((await call("boss", "PUT", "/api/network/trips/ownerA1/t1", {freightBilled: 1})).status, 400, "reason needed");
  ok(await call("boss", "PUT", "/api/network/trips/ownerA1/t1", {freightBilled: 52000, tripPhase: "completed", reason: "Customer sent corrected bill"}), "trip edit");
  assert.strictEqual(store.get("users/ownerA1/ledgers/t1").freightBilled, 52000);
  const tripAudit = [...store.values()].find((x) => x.action === "trip_edited");
  assert.strictEqual(tripAudit.details.before.freightBilled, 50000);
  r = await call("mgr", "GET", "/api/network/drivers"); ok(r, "drivers");
  assert.strictEqual(r.body.rows.find((x) => x.id === "d2").dlNum, "••••2345");
  assert.strictEqual((await call("boss", "PUT", "/api/network/drivers/ownerA1/d1", {isBlacklisted: true})).status, 400);
  ok(await call("boss", "PUT", "/api/network/drivers/ownerA1/d1", {isBlacklisted: true, blacklistReason: "Drunk driving"}), "driver bl");
  r = await call("mgr", "GET", "/api/network/vehicles"); ok(r, "vehicles"); assert.strictEqual(r.body.rows[0].app.insurance, "2027-01-31");

  r = await call("boss", "POST", "/api/broadcasts", {title: "Pro tip", body: "x", target: "paid_tier", type: "promo"}); ok(r, "paid broadcast");
  assert.strictEqual(sent[sent.length - 1].topic, "paid_tier");
  ok(await call("boss", "PUT", "/api/users/ownerA1/plan", {tier: 1, addOns: ["live_gps", "bogus"], extraUsers: 2}), "addons");
  assert.deepStrictEqual(store.get("users/ownerA1").subscription.addOns, ["live_gps"]);
  assert.strictEqual(store.get("users/ownerA1").subscription.tier, 1);

  r = await call("mgr", "GET", "/api/users/lookup/one?q=9876543210"); ok(r, "lookup"); assert.strictEqual(r.body.uid, "ownerA1");
  assert.strictEqual((await call("mgr", "POST", "/api/payments", {uid: "ownerA1", amount: 799, method: "UPI"})).status, 403);
  ok(await call("boss", "POST", "/api/payments", {uid: "ownerA1", amount: 4999, method: "UPI", tier: 2, applyPlan: true,
    expiryDate: "2027-12-31", reference: "UTR123"}), "payment");
  assert.strictEqual(store.get("users/ownerA1").subscription.tier, 2);
  r = await call("mgr", "GET", "/api/payments"); ok(r, "payments");
  assert.strictEqual(r.body.thisMonth, 4999); assert(r.body.revenue.total >= 4999 + 299);

  r = await call("boss", "GET", "/api/health"); ok(r, "health"); assert(r.body.areas.length > 10);
  assert.strictEqual((await call("mgr", "GET", "/api/health")).status, 403);

  // ── Surepass ──
  delete process.env.SUREPASS_TOKEN;
  r = await call("boss", "POST", "/api/verify/run", {type: "rc", uid: "ownerA1", subjectId: "fleet_v1"}); ok(r, "run offline");
  assert.strictEqual(r.body.status, "not_connected"); assert.strictEqual(surepassCalls.length, 0);
  process.env.SUREPASS_TOKEN = "test-token";
  ok(await call("boss", "PUT", "/api/verify/settings", {monthlyCap: 2, mode: "sandbox"}), "settings");
  assert.strictEqual((await call("mgr", "PUT", "/api/verify/settings", {monthlyCap: 9})).status, 403);
  r = await call("boss", "POST", "/api/verify/run", {type: "rc", uid: "ownerA1", subjectId: "fleet_v1"}); ok(r, "run rc");
  assert.strictEqual(r.body.status, "attention", "insurance expired → attention"); assert.strictEqual(surepassCalls.length, 1);
  assert(surepassCalls[0].url.startsWith("https://sandbox.surepass.app/api/v1/rc/rc-full"));
  const vr = store.get("verifications/rc__ownerA1__fleet_v1");
  assert.strictEqual(vr.summary.ownerName, "ALPHA ROADWAYS"); assert.strictEqual(vr.needsReview, true);
  r = await call("boss", "POST", "/api/verify/lookup", {type: "pan", number: "abcde1234x"}); ok(r, "pan");
  assert.strictEqual(surepassCalls.length, 2);
  r = await call("boss", "POST", "/api/verify/lookup", {type: "pan", number: "ABCDE1234X"}); ok(r, "pan cached");
  assert.strictEqual(r.body.fromCache, true); assert.strictEqual(surepassCalls.length, 2);
  r = await call("boss", "POST", "/api/verify/lookup", {type: "gstin", number: "24ABCDE1234F1Z5"});
  assert.strictEqual(r.status, 400); assert(/limit/i.test(r.body.error)); assert.strictEqual(surepassCalls.length, 2);
  r = await call("boss", "POST", "/api/verify/lookup", {type: "gstin", number: "bad"});
  assert.strictEqual(r.status, 400); assert(/doesn't look right/.test(r.body.error));
  r = await call("boss", "POST", "/api/verify/run", {type: "dl", uid: "ownerA1", subjectId: "driver_d1"});
  assert.strictEqual(r.status, 400, "d1 has no licence number");
  r = await call("mgr", "GET", "/api/verify/status"); ok(r, "status");
  assert.strictEqual(r.body.used, 2); assert.strictEqual(r.body.cap, 2); assert.strictEqual(r.body.connected, true);
  r = await call("mgr", "GET", "/api/verify/results"); ok(r, "review list"); assert.strictEqual(r.body.length, 1);
  assert.strictEqual((await call("boss", "PUT", "/api/verify/results/rc__ownerA1__fleet_v1/review", {decision: "rejected"})).status, 400);
  ok(await call("boss", "PUT", "/api/verify/results/rc__ownerA1__fleet_v1/review", {decision: "accepted", note: "Renewal seen"}), "review");
  r = await call("mgr", "GET", "/api/verify/results"); assert.strictEqual(r.body.length, 0);
  ok(await call("boss", "PUT", "/api/verify/settings", {monthlyCap: 10}), "raise cap");
  r = await call("boss", "POST", "/api/verify/company/ownerA1", {max: 10}); ok(r, "company scan");
  assert(r.body.checked.some((x) => x.type === "dl")); assert(r.body.checked.some((x) => x.type === "gstin"));
  r = await call("mgr", "GET", "/api/network/drivers?uid=ownerA1"); assert(r.body.rows.find((x) => x.id === "d2").dlCheck);
  r = await call("mgr", "GET", "/api/reports/verifications?format=csv"); ok(r, "verify csv");

  // account deletion (super admin, verified request)
  ok(await call("boss", "POST", "/api/users/ownerA1/delete", {confirm: "ownerA1", requestId: reqId}), "delete");
  assert(!users.has("ownerA1")); assert.strictEqual(store.get("dataRequests/" + reqId).status, "completed");

  // reports
  r = await call("mgr", "GET", "/api/reports"); ok(r, "reports list");
  r = await call("mgr", "GET", "/api/reports/users?format=csv"); ok(r, "csv");
  assert(r.body.includes("Beta Logistics")); assert(!r.body.includes("9123456780"));
  r = await call("mgr", "GET", "/api/reports/incidents?format=xlsx"); ok(r, "xlsx");
  r = await call("mgr", "GET", "/api/reports/audit?format=csv"); ok(r, "audit csv");

  // staff
  assert.strictEqual((await call("mgr", "GET", "/api/staff")).status, 403);
  r = await call("boss", "POST", "/api/staff", {email: "dev@navgati.test", name: "Dev", role: "developer"}); ok(r, "staff add");
  assert(r.body.setPasswordLink);
  const devUid = r.body.uid;
  assert.strictEqual((await call("boss", "PUT", "/api/staff/boss", {role: "pm"})).status, 400);
  ok(await call("boss", "PUT", "/api/staff/" + devUid, {role: "pm", active: false}), "staff update");
  r = await call("boss", "GET", "/api/staff"); ok(r, "staff list"); assert.strictEqual(r.body.length, 4);

  assert.strictEqual((await call("boss", "GET", "/api/nope")).status, 404);
  server.close();
  console.log("All API smoke tests passed.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
