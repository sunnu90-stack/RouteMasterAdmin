// Tests for the broadcast designer: pictures, tap targets, launch pop-ups,
// tick-box audience, send now / schedule, edit, and the timer endpoint.
//   node test/broadcasts.test.js
const path = require("path");
const assert = require("assert");
const fake = require("./fake-firebase");
require.cache[path.join(__dirname, "..", "lib", "firebase.js")] = {id: "fake", filename: "fake", loaded: true, exports: fake};
// Stand-ins for Google services (no network in tests).
const tasks = [];
global.__testTasksHook = async (op, x) => { tasks.push({op, ...x}); return op === "create" ? `queues/q/tasks/${x.id}-v${x.version}` : null; };
let timerTrusted = false;
global.__testOidcHook = async () => timerTrusted;
const stored = [];
global.__testStorageHook = async (p, buf, type) => { stored.push({p, bytes: buf.length, type}); };
const app = require("../server");
const {_store: store, _users: users, _sent: sent} = fake;

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const GIF = (bytes) => Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(bytes - 6)]).toString("base64");
const JPG = (bytes) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(bytes - 4)]).toString("base64");

(async () => {
  const put = (p, d) => store.set(p, d);
  for (const [u, role] of [["boss", "superadmin"], ["pm1", "pm"], ["mgr", "management"]]) {
    users.set(u, {uid: u, email: u + "@navgati.test"});
    put("staff/" + u, {email: u + "@navgati.test", name: u, role, active: true});
  }
  put("users/ownerA1", {companyName: "Alpha Roadways", phone: "9876543210", gstin: "24ABCDE1234F1Z5", subscription: {tier: 1},
    fcmTokens: ["tokA_aaaaaaaaaaaaaaaaaaaaaaaaa"]});
  put("users/ownerB22", {companyName: "Beta Logistics", phone: "9000000002", gstin: "27AAAAA0000A1Z5", subscription: {tier: 0}});
  put("marketLoads/L1", {route: "Surat → Pune", materialType: "Cement", targetPrice: 42000, postedByName: "Alpha", status: 0});
  put("marketLoads/L2", {route: "Held", status: 0, moderation: "pending"});
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (who, method, url, body, headers = {}) => {
    const res = await fetch(base + url, {method, headers: {...(who ? {Authorization: "Bearer tok-" + who} : {}),
      ...(body ? {"Content-Type": "application/json"} : {}), ...headers}, body: body ? JSON.stringify(body) : undefined});
    const ct = res.headers.get("content-type") || "";
    return {status: res.status, body: ct.includes("json") ? await res.json() : await res.text()};
  };
  const ok = (r, msg) => assert.strictEqual(r.status, 200, `${msg}: ${r.status} ${JSON.stringify(r.body)}`);
  const no = async (p, msg) => { const r = await p; assert.strictEqual(r.status, 400, `${msg}: ${r.status} ${JSON.stringify(r.body)}`); return r; };
  let r;

  // ── form lists ──
  r = await call("pm1", "GET", "/api/broadcasts/meta"); ok(r, "meta");
  assert(r.body.icons.includes("local_offer")); assert(r.body.actions.some((a) => a.key === "url"));
  assert.deepStrictEqual(r.body.loads.map((l) => l.id), ["L1"], "held loads aren't offered");
  r = await call("pm1", "GET", "/api/broadcasts/companies"); ok(r, "companies");
  assert.deepStrictEqual(r.body.map((c) => c.name), ["Alpha Roadways", "Beta Logistics"]);
  assert.strictEqual(r.body[0].phone4, "3210"); assert.strictEqual(r.body[0].state, "Gujarat");
  assert.strictEqual((await call("mgr", "GET", "/api/broadcasts/companies")).status, 403, "view-only role can't pick");

  // ── notification gallery: every message type, no database reads ──
  r = await call("mgr", "GET", "/api/broadcasts/catalog"); ok(r, "catalog");
  const keys = r.body.items.map((n) => n.key);
  for (const k of ["bc_info", "bc_promo", "bc_warning", "bc_update", "upgrade_approved", "upgrade_rejected", "plan_renewal",
    "plan_expired", "referral_reward", "load_rejected", "trip_stage", "gps_sos", "daily_report", "announcement_info",
    "update_required", "update_available", "maintenance", "account_hold", "otp_arrived"]) assert(keys.includes(k), "catalog has " + k);
  assert.strictEqual(new Set(keys).size, keys.length, "catalog keys are unique");
  for (const n of r.body.items) {
    assert(r.body.groups.includes(n.group), "known group " + n.key);
    assert(n.name && n.from && n.when && n.who && Array.isArray(n.channels) && n.channels.length, "described " + n.key);
    if (n.kind === "notice") assert(/^#[0-9A-F]{6}$/i.test(n.design.bg) && n.design.icon, "has a look " + n.key);
  }
  assert.strictEqual(r.body.items.find((n) => n.key === "trip_stage").design.bg, "#FFFFFF", "system messages use the info look");
  assert.strictEqual(r.body.items.find((n) => n.key === "bc_promo").tapOpens, "Plans & offers");
  assert.strictEqual((await call(null, "GET", "/api/broadcasts/catalog")).status, 401, "staff only");

  // ── pictures ──
  r = await call("pm1", "POST", "/api/broadcasts/media", {b64: PNG}); ok(r, "png");
  const pic = r.body; assert(pic.url.includes("/o/promos%2F") && pic.kind === "image");
  r = await call("pm1", "POST", "/api/broadcasts/media", {b64: GIF(2 * 1024 * 1024)}); ok(r, "2 MB gif"); assert.strictEqual(r.body.kind, "gif");
  await no(call("pm1", "POST", "/api/broadcasts/media", {b64: JPG(1100 * 1024)}), "1.1 MB jpg");
  await no(call("pm1", "POST", "/api/broadcasts/media", {b64: GIF(3200 * 1024)}), "3.2 MB gif");
  await no(call("pm1", "POST", "/api/broadcasts/media", {b64: Buffer.from("<svg onload=x>").toString("base64")}), "not a picture");
  assert.strictEqual(stored.length, 2);

  // ── checks on the message ──
  const promo = {title: "Diwali offer", body: "20% off Business", type: "promo",
    design: {bg: "#112233", fg: "#FFFFFF", accent: "#FF8800", icon: "celebration", tb: true, bi: true, bu: true},
    media: {url: pic.url, kind: "image"}, action: {kind: "url", url: "https://navgati.in/offer", label: "See offer"},
    popup: {enabled: true, perDay: 3, endDate: ""}};
  await no(call("pm1", "POST", "/api/broadcasts", {...promo, type: "info"}), "picture on non-promo");
  await no(call("pm1", "POST", "/api/broadcasts", {...promo, media: {url: "https://evil.example/x.png"}}), "foreign picture");
  await no(call("pm1", "POST", "/api/broadcasts", {...promo, action: {kind: "url", url: "http://insecure.example"}}), "http link");
  await no(call("pm1", "POST", "/api/broadcasts", {...promo, action: {kind: "load", loadId: "NOPE"}}), "missing load");
  await no(call("pm1", "POST", "/api/broadcasts", {...promo, popup: {enabled: true, perDay: 0}}), "0 a day");
  await no(call("pm1", "POST", "/api/broadcasts", {...promo, popup: {enabled: true, perDay: 2, endDate: "2020-01-01"}}), "past end");
  await no(call("pm1", "POST", "/api/broadcasts", {...promo, target: "companies", uids: []}), "no companies ticked");

  // ── send now: everyone, designed promo with picture, link and pop-up ──
  r = await call("pm1", "POST", "/api/broadcasts", {...promo, target: "all_users"}); ok(r, "promo now");
  const pid = r.body.id;
  const b = store.get("broadcasts/" + pid);
  assert.strictEqual(b.design.bg, "#112233"); assert.strictEqual(b.design.bi, true); assert.strictEqual(b.action.url, "https://navgati.in/offer");
  const push = sent[sent.length - 1];
  assert.strictEqual(push.topic, "all_users"); assert.strictEqual(push.notification.imageUrl, pic.url);
  assert.strictEqual(push.data.action, "url"); assert.strictEqual(push.data.url, "https://navgati.in/offer"); assert.strictEqual(push.data.broadcastId, pid);
  const pop = store.get("appPopups/" + pid);
  assert.strictEqual(pop.active, true); assert.strictEqual(pop.audience, "all"); assert.strictEqual(pop.perDay, 3); assert.strictEqual(pop.endAtMs, null);

  // ── send now: ticked companies, opens a load, pop-up for them only ──
  r = await call("pm1", "POST", "/api/broadcasts", {title: "New load", body: "Surat → Pune", type: "promo",
    action: {kind: "load", loadId: "L1"}, popup: {enabled: true, perDay: 1, endDate: "2099-01-01"},
    target: "companies", uids: ["ownerA1"]}); ok(r, "targeted");
  const tid = r.body.id;
  const note = [...store.entries()].find(([k, v]) => k.startsWith("users/ownerA1/notifications/") && v.broadcastId === tid)[1];
  assert.strictEqual(note.action.kind, "load"); assert.strictEqual(note.action.loadId, "L1"); assert.ok(note.design);
  assert.strictEqual(sent[sent.length - 1].data.loadId, "L1");
  assert.ok(store.get(`users/ownerA1/popups/${tid}`)); assert.ok(!store.get(`users/ownerB22/popups/${tid}`));
  assert.strictEqual(store.get("appPopups/" + tid).audience, "uids");

  // ── schedule: future only ──
  const soon = (min) => new Date(Date.now() + min * 60e3).toISOString();
  await no(call("pm1", "POST", "/api/broadcasts", {title: "Late", when: "later", sendAt: soon(-5)}), "past time");
  await no(call("pm1", "POST", "/api/broadcasts", {title: "Late", when: "later", sendAt: soon(1)}), "under 2 minutes");
  await no(call("pm1", "POST", "/api/broadcasts", {title: "Late", when: "later", sendAt: soon(60 * 24 * 200)}), "over 180 days");
  r = await call("pm1", "POST", "/api/broadcasts", {title: "Tomorrow", body: "Maintenance", type: "warning", when: "later", sendAt: soon(60 * 24)});
  ok(r, "schedule"); const sid = r.body.id;
  assert.strictEqual(store.get("scheduledBroadcasts/" + sid).status, "scheduled");
  assert.deepStrictEqual(tasks.at(-1), {op: "create", id: sid, version: 1, whenMs: Date.parse(store.get("scheduledBroadcasts/" + sid).sendAtMs ? new Date(store.get("scheduledBroadcasts/" + sid).sendAtMs).toISOString() : 0)});
  assert(!store.get("broadcasts/" + sid), "not visible to phones before its time");
  r = await call("mgr", "GET", "/api/broadcasts"); ok(r, "list");
  assert.strictEqual(r.body.find((x) => x.id === sid).status, "scheduled");
  assert.strictEqual(r.body.find((x) => x.id === pid).popup.active, true);

  // ── edit: new time ──
  await no(call("pm1", "PUT", `/api/broadcasts/scheduled/${sid}`, {action: "reschedule", sendAt: soon(-1)}), "reschedule to past");
  r = await call("pm1", "PUT", `/api/broadcasts/scheduled/${sid}`, {action: "reschedule", sendAt: soon(120)}); ok(r, "reschedule");
  assert.strictEqual(store.get("scheduledBroadcasts/" + sid).version, 2);
  assert.strictEqual(tasks.at(-2).version, 2); assert.strictEqual(tasks.at(-1).op, "delete");

  // ── the timer ──
  assert.strictEqual((await call(null, "POST", "/api/tasks/fire-broadcast", {id: sid, version: 2})).status, 403, "unsigned call refused");
  timerTrusted = true;
  r = await call(null, "POST", "/api/tasks/fire-broadcast", {id: sid, version: 1}); ok(r, "old timer"); assert.strictEqual(r.body.skipped, true);
  r = await call(null, "POST", "/api/tasks/fire-broadcast", {id: sid, version: 2}); ok(r, "timer fires");
  assert.strictEqual(store.get("scheduledBroadcasts/" + sid).status, "sent"); assert.ok(store.get("broadcasts/" + sid));
  r = await call(null, "POST", "/api/tasks/fire-broadcast", {id: sid, version: 2}); assert.strictEqual(r.body.skipped, true, "runs once");
  timerTrusted = false;

  // ── edit: send now / cancel ──
  r = await call("pm1", "POST", "/api/broadcasts", {title: "Early", target: "companies", uids: ["ownerB22"], when: "later", sendAt: soon(300)});
  const eid = r.body.id;
  r = await call("pm1", "PUT", `/api/broadcasts/scheduled/${eid}`, {action: "send_now"}); ok(r, "send now");
  assert.strictEqual(store.get("scheduledBroadcasts/" + eid).status, "sent"); assert.ok(store.get("targetedBroadcasts/" + eid));
  await no(call("pm1", "PUT", `/api/broadcasts/scheduled/${eid}`, {action: "cancel"}), "already sent");
  r = await call("pm1", "POST", "/api/broadcasts", {title: "Never", when: "later", sendAt: soon(300)});
  const cid = r.body.id;
  ok(await call("pm1", "PUT", `/api/broadcasts/scheduled/${cid}`, {action: "cancel"}), "cancel");
  timerTrusted = true;
  r = await call(null, "POST", "/api/tasks/fire-broadcast", {id: cid, version: 1}); assert.strictEqual(r.body.skipped, true, "cancelled stays unsent");
  timerTrusted = false;
  assert(!store.get("broadcasts/" + cid));
  r = await call("mgr", "GET", "/api/broadcasts"); ok(r, "list 2");
  assert.strictEqual(r.body.find((x) => x.id === cid).status, "cancelled");
  assert.strictEqual(r.body.filter((x) => x.id === sid).length, 1, "a sent scheduled broadcast is listed once");

  // ── stop a pop-up ──
  assert.strictEqual((await call("mgr", "PUT", `/api/broadcasts/popups/${pid}`, {active: false})).status, 403);
  ok(await call("pm1", "PUT", `/api/broadcasts/popups/${pid}`, {active: false}), "stop pop-up");
  assert.strictEqual(store.get("appPopups/" + pid).active, false);

  server.close();
  console.log("All broadcast tests passed.");
})().catch((e) => { console.error(e); process.exit(1); });
