// Smoke test: runs every API route against the in-memory stand-in.
//   node test/smoke.test.js
const path = require("path");
const assert = require("assert");
const fake = require("./fake-firebase");
require.cache[path.join(__dirname, "..", "lib", "firebase.js")] = {
  id: "fake", filename: "fake", loaded: true, exports: fake,
};
const app = require("../server");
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
  put("users/ownerA1/fleet/v1", {number: "GJ01AB1234"});
  put("users/ownerA1/drivers/d1", {name: "Ravi", phone10: "9000000000"});
  put("users/ownerA1/consents/v1", {policyVersion: "v1", purposes: {location: true, documents: true, notifications: false}});
  put("users/ownerA1/alerts/al1", {type: "overspeed", vehicleNo: "GJ01AB1234", createdAt: Timestamp.fromMillis(now - 3600e3)});
  put("marketLoads/l1", {route: "Ahmedabad → Pune", status: 0, postedByUid: "ownerA1", postedDate: "2026-12-04", bids: [{}]});
  put("complaints/c1", {reporterName: "Alpha", targetName: "Driver X", targetType: "driver", reason: "Late", status: "pending", submittedAt: Timestamp.fromMillis(now)});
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
  assert.strictEqual(r.body[0].pushStatus, "sent");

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
  r = await call("mgr", "GET", "/api/ops/complaints"); ok(r, "complaints"); assert.strictEqual(r.body.length, 1);
  ok(await call("boss", "PUT", "/api/ops/complaints/c1", {status: "approved", adminNote: "ok"}), "approve");
  r = await call("mgr", "GET", "/api/ops/kredx"); ok(r, "kredx"); assert.strictEqual(r.body[0].statusName, "Submitted");
  ok(await call("boss", "PUT", "/api/ops/kredx/k1", {status: 3, approvedAmount: 75000}), "kredx update");
  r = await call("mgr", "GET", "/api/ops/loads"); ok(r, "loads"); assert.strictEqual(r.body[0].bids, 1);
  r = await call("mgr", "GET", "/api/ops/trust"); ok(r, "trust"); assert.strictEqual(r.body[0].phone, "••••8888");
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
