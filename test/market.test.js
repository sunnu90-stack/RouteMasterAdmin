// Tests for Fleet Market: demo seed, review, tokens, requests, wanted,
// demo chats and settings.   node test/market.test.js
const path = require("path");
const assert = require("assert");
const fake = require("./fake-firebase");
require.cache[path.join(__dirname, "..", "lib", "firebase.js")] = {id: "fake", filename: "fake", loaded: true, exports: fake};
const app = require("../server");
const {_store: store, _users: users} = fake;

(async () => {
  const put = (p, d) => store.set(p, d);
  for (const [u, role] of [["boss", "superadmin"], ["pm1", "pm"], ["mgr", "management"]]) {
    users.set(u, {uid: u, email: u + "@navgati.test"});
    put("staff/" + u, {email: u + "@navgati.test", name: u, role, active: true});
  }
  put("users/buyer0001", {companyName: "Buyer Roadways", phone: "9876543210"});
  put("users/seller001", {companyName: "Seller Fleet", phone: "9000000002"});
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (who, method, url, body) => {
    const res = await fetch(base + url, {method, headers: {Authorization: "Bearer tok-" + who,
      ...(body ? {"Content-Type": "application/json"} : {})}, body: body ? JSON.stringify(body) : undefined});
    return {status: res.status, body: await res.json()};
  };
  const ok = (r, msg) => assert.strictEqual(r.status, 200, `${msg}: ${r.status} ${JSON.stringify(r.body)}`);
  let r;

  // Settings come back with defaults before anything is saved.
  r = await call("mgr", "GET", "/api/market/settings"); ok(r, "settings");
  assert.strictEqual(r.body.config.tokenAmount, 10000);
  assert.strictEqual(r.body.states.length, 31);
  assert.strictEqual((await call("mgr", "POST", "/api/market/demo/seed")).status, 403, "view-only can't seed");

  // Demo seed: 32 ads with Commons photos and credit, demo switched on.
  r = await call("pm1", "POST", "/api/market/demo/seed"); ok(r, "seed");
  assert.strictEqual(r.body.ads, 32);
  assert.strictEqual(store.get("appConfig/market").demo, true);
  const states = new Set([...store.entries()].filter(([p]) => p.startsWith("marketAds/")).map(([, d]) => d.state));
  assert(states.size >= 18, "ads across many states: " + states.size);
  const a1 = store.get("marketAds/demo-01");
  assert(a1.photos[0].url.startsWith("https://commons.wikimedia.org/wiki/Special:FilePath/"));
  assert(a1.photos[0].credit.includes("Wikimedia Commons"));
  r = await call("mgr", "GET", "/api/market/summary"); ok(r, "summary");
  assert.strictEqual(r.body.demoAds, 32); assert(r.body.review >= 1, "some demo ads wait for review");

  // Review: approve, ask fix (needs a note), take down, restore.
  r = await call("pm1", "GET", "/api/market/ads?view=review"); ok(r, "review list");
  const rid = r.body[0].id;
  assert.strictEqual((await call("pm1", "PUT", "/api/market/ads/" + rid, {action: "fix"})).status, 400, "fix needs a note");
  ok(await call("pm1", "PUT", "/api/market/ads/" + rid, {action: "approve"}), "approve");
  assert.strictEqual(store.get("marketAds/" + rid).review, "approved");
  ok(await call("pm1", "PUT", "/api/market/ads/" + rid, {action: "down", note: "Fake photos"}), "down");
  r = await call("pm1", "GET", "/api/market/ads?view=removed"); assert(r.body.some((a) => a.id === rid));
  ok(await call("pm1", "PUT", "/api/market/ads/" + rid, {action: "restore"}), "restore");
  ok(await call("pm1", "PUT", "/api/market/ads/" + rid, {action: "edit", priceL: 19.75,
    photos: [{url: "https://example.com/a.jpg", credit: "Own photo"}, {url: "http://bad"}]}), "edit");
  assert.strictEqual(store.get("marketAds/" + rid).priceL, 19.75);
  assert.strictEqual(store.get("marketAds/" + rid).photos.length, 1, "non-https photo dropped");

  // A real seller's ad + chat + token claim (as the app would write them).
  put("marketAds/real1", {make: "Tata", model: "Signa 4825", title: "Tata Signa 4825", priceL: 28, state: "KA",
    sellerUid: "seller001", sellerName: "Seller Fleet", status: "live", review: "pending", createdAt: fake.Timestamp.now()});
  put("marketChats/real1_buyer0001", {adId: "real1", sellerUid: "seller001", buyerUid: "buyer0001", parts: ["seller001", "buyer0001"],
    tokenStatus: "pending"});
  put("marketTokens/real1_buyer0001", {chatId: "real1_buyer0001", adId: "real1", adTitle: "Tata Signa 4825", buyerUid: "buyer0001",
    sellerUid: "seller001", buyerName: "Buyer Roadways", sellerName: "Seller Fleet", amount: 10000, utr: "412345678901",
    status: "pending", createdAt: fake.Timestamp.now()});
  r = await call("pm1", "GET", "/api/market/tokens"); ok(r, "tokens");
  assert.deepStrictEqual(r.body.map((t) => t.id), ["real1_buyer0001"]);
  assert.strictEqual((await call("pm1", "PUT", "/api/market/tokens/real1_buyer0001", {status: "released"})).status, 400,
    "pending can't be released");
  ok(await call("pm1", "PUT", "/api/market/tokens/real1_buyer0001", {status: "held"}), "held");
  const chat = store.get("marketChats/real1_buyer0001");
  assert.strictEqual(chat.tokenStatus, "held");
  assert.deepStrictEqual(chat.phones, {buyer: "9876543210", seller: "9000000002"}, "numbers unlocked");
  assert.strictEqual(store.get("marketAds/real1").status, "reserved");
  assert([...store.keys()].some((p) => p.startsWith("marketChats/real1_buyer0001/msgs/")), "system message in chat");
  assert([...store.keys()].some((p) => p.startsWith("users/buyer0001/notifications/")), "buyer told");
  assert.strictEqual((await call("pm1", "PUT", "/api/market/tokens/real1_buyer0001", {status: "refunded"})).status, 400,
    "refund needs a reason");
  ok(await call("pm1", "PUT", "/api/market/tokens/real1_buyer0001", {status: "refunded", note: "Seller backed out"}), "refund");
  assert.strictEqual(store.get("marketAds/real1").status, "live", "ad back on the market");

  // Requests: an inspection moves to done; a valid report takes the ad down.
  put("marketRequests/q1", {kind: "inspection", adId: "real1", adTitle: "Tata Signa 4825", uid: "buyer0001", status: "open", createdAt: fake.Timestamp.now()});
  put("marketRequests/q2", {kind: "report", adId: "real1", uid: "buyer0001", reason: "Already sold", status: "open", createdAt: fake.Timestamp.now()});
  r = await call("mgr", "GET", "/api/market/requests?kind=inspection"); ok(r, "requests");
  assert.deepStrictEqual(r.body.map((x) => x.id), ["q1"]);
  ok(await call("pm1", "PUT", "/api/market/requests/q1", {status: "done", note: "All checks passed"}), "inspection done");
  ok(await call("pm1", "PUT", "/api/market/requests/q2", {status: "done", note: "Confirmed sold"}), "report done");
  assert.strictEqual(store.get("marketAds/real1").review, "down");

  // Wanted posts (3 demo ones) can be closed.
  r = await call("mgr", "GET", "/api/market/wanted"); ok(r, "wanted");
  assert.strictEqual(r.body.length, 3);
  ok(await call("pm1", "PUT", "/api/market/wanted/demo-w1", {status: "closed"}), "close wanted");

  // Demo chats: the team answers as the demo seller and can accept an offer.
  put("marketChats/demo-01_buyer0001", {adId: "demo-01", demo: true, sellerUid: "navgati-demo", buyerUid: "buyer0001",
    sellerName: "Shree Ram Roadlines", buyerName: "Buyer Roadways", offerL: 27, offerStatus: "sent", lastAt: fake.Timestamp.now()});
  r = await call("mgr", "GET", "/api/market/chats"); ok(r, "demo chats");
  assert.strictEqual(r.body.length, 1);
  ok(await call("pm1", "POST", "/api/market/chats/demo-01_buyer0001/msgs", {kind: "accept"}), "accept offer");
  assert.strictEqual(store.get("marketChats/demo-01_buyer0001").offerStatus, "accepted");
  r = await call("pm1", "GET", "/api/market/chats/demo-01_buyer0001/msgs"); ok(r, "msgs");
  assert.strictEqual(r.body[0].from, "seller");
  assert.strictEqual((await call("pm1", "GET", "/api/market/chats/real1_buyer0001/msgs")).status, 404, "real chats stay private");

  // Settings: validation and save.
  r = await call("pm1", "GET", "/api/market/settings");
  const cfg = r.body.config;
  assert.strictEqual((await call("pm1", "PUT", "/api/market/settings", {...cfg, bookingFee: 20000, tokenAmount: 10000})).status, 400);
  ok(await call("pm1", "PUT", "/api/market/settings", {...cfg, tokenAmount: 15000, stateRates: {...cfg.stateRates, MH: 7.5}}), "save");
  assert.strictEqual(store.get("appConfig/market").tokenAmount, 15000);
  assert.strictEqual(store.get("appConfig/market").stateRates.MH, 7.5);

  // Clearing the demo removes demo ads, wanted and chats.
  r = await call("pm1", "DELETE", "/api/market/demo"); ok(r, "clear demo");
  assert.strictEqual(r.body.ads, 32);
  assert(![...store.keys()].some((p) => p.startsWith("marketAds/demo-")));
  assert(store.get("marketAds/real1"), "real ads stay");
  assert.strictEqual(store.get("appConfig/market").demo, false);

  // Test phone numbers (App control): cleaned to 10 digits, bad ones refused.
  ok(await call("boss", "PUT", "/api/control/testing", {phones: ["+91 12345 67890", "1212121212", "1212121212"]}), "test phones");
  assert.deepStrictEqual(store.get("appConfig/testing").phones, ["1234567890", "1212121212"]);
  assert.strictEqual((await call("boss", "PUT", "/api/control/testing", {phones: ["12345"]})).status, 400);
  r = await call("boss", "GET", "/api/control"); ok(r, "control");
  assert.deepStrictEqual(r.body.testing.phones, ["1234567890", "1212121212"]);
  ok(await call("boss", "PUT", "/api/control/testing", {phones: []}), "clear test phones");

  // Challans: the summary reads common provider shapes; the vehicle
  // route answers with a clear message while Surepass isn't connected.
  const {VERIFY_TYPES} = require("../lib/surepass");
  const sum = VERIFY_TYPES.challan.summarize({challan_details: [
    {challan_number: "GJ123456789", challan_date: "12/11/2026", amount: "1,500", challan_status: "Pending", offense_details: "Overloading", state: "Gujarat"},
    {challan_number: "GJ987654321", challan_date: "2026-08-01", fine: 500, status: "Paid"}]});
  assert.strictEqual(sum.count, 2); assert.strictEqual(sum.pendingCount, 1); assert.strictEqual(sum.pendingAmount, 1500);
  assert.strictEqual(sum.items[0].date, "2026-11-12"); assert(sum.items[0].no.endsWith("6789"));
  put("users/seller001/fleet/v1", {number: "GJ01AB1234", docs: [{name: "Insurance", isUploaded: true, expiryDate: "01/01/2027"}]});
  r = await call("boss", "POST", "/api/network/vehicles/seller001/v1/challan");
  assert.strictEqual(r.status, 400); assert(/Surepass|switched off/i.test(r.body.error), JSON.stringify(r.body));
  r = await call("boss", "GET", "/api/network/vehicles?uid=seller001"); ok(r, "vehicles");
  assert.deepStrictEqual(r.body.rows[0].docs, [{name: "Insurance", uploaded: true, expiry: "01/01/2027"}]);

  server.close();
  console.log("All market tests passed.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
