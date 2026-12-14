// App languages: Bhashini translate (mocked), hand edits, versions.
//   node test/i18n.test.js
const path = require("path");
const assert = require("assert");
const fake = require("./fake-firebase");
require.cache[path.join(__dirname, "..", "lib", "firebase.js")] = {id: "fake", filename: "fake", loaded: true, exports: fake};
process.env.BHASHINI_USER_ID = "test-user";
process.env.BHASHINI_ULCA_KEY = "test-key";
const realFetch = global.fetch;
let computeCalls = 0;
global.fetch = async (url, opt) => {
  const u = String(url);
  if (u.includes("ulcacontrib.org")) {
    assert.strictEqual(opt.headers.userID, "test-user");
    return {ok: true, status: 200, json: async () => ({pipelineResponseConfig: [{config: [{serviceId: "svc-1"}]}],
      pipelineInferenceAPIEndPoint: {callbackUrl: "https://dhruva.test/pipeline", inferenceApiKey: {name: "Authorization", value: "inf"}}})};
  }
  if (u.includes("dhruva.test")) {
    computeCalls++;
    const body = JSON.parse(opt.body);
    assert.strictEqual(opt.headers.Authorization, "inf");
    return {ok: true, status: 200, json: async () => ({pipelineResponse: [{output: body.inputData.input.map((x) => ({target: "HI:" + x.source}))}]})};
  }
  return realFetch(url, opt);
};
const app = require("../server");
const CATALOG = require("../lib/i18n_catalog.json");
const {_store: store, _users: users} = fake;

(async () => {
  users.set("boss", {uid: "boss", email: "boss@navgati.test"});
  store.set("staff/boss", {email: "boss@navgati.test", name: "Boss", role: "superadmin", active: true});
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body) => {
    const res = await realFetch(base + url, {method, headers: {Authorization: "Bearer tok-boss",
      ...(body ? {"Content-Type": "application/json"} : {})}, body: body ? JSON.stringify(body) : undefined});
    return {status: res.status, body: await res.json()};
  };
  let r = await call("GET", "/api/i18n");
  assert.strictEqual(r.status, 200); assert.strictEqual(r.body.connected, true);
  assert.strictEqual(r.body.langs.length, 8); assert.strictEqual(r.body.total, CATALOG.length);
  // Translate in batches until done.
  let left = 1, rounds = 0;
  while (left && rounds++ < 20) {
    r = await call("POST", "/api/i18n/hi/translate", {limit: 200});
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    left = r.body.left;
  }
  assert.strictEqual(left, 0);
  const meta = store.get("i18n/hi");
  assert.strictEqual(meta.count, CATALOG.length); assert(meta.version >= 1);
  const part0 = store.get("i18n/hi/parts/0");
  assert.strictEqual(part0.en.length, part0.tr.length);
  // Emoji/symbols at the ends are kept, text in between translated.
  const emo = CATALOG.find((s) => /^[^\p{L}]+\p{L}/u.test(s));
  if (emo) {
    r = await call("GET", "/api/i18n/hi/entries?q=" + encodeURIComponent(emo.slice(-6)));
    const row = r.body.find((x) => x.en === emo);
    assert(row && row.tr.startsWith(emo.match(/^[^\p{L}]+/u)[0]), JSON.stringify(row));
  }
  // Hand edit and clear.
  const first = CATALOG[0];
  r = await call("PUT", "/api/i18n/hi/entry", {en: first, tr: "हाथ से"}); assert.strictEqual(r.status, 200);
  r = await call("GET", "/api/i18n/hi/entries?q=" + encodeURIComponent("हाथ से"));
  assert.strictEqual(r.body[0].tr, "हाथ से");
  r = await call("PUT", "/api/i18n/hi/entry", {en: "not in the app", tr: "x"}); assert.strictEqual(r.status, 400);
  r = await call("GET", "/api/i18n/hi/entries?missing=1"); assert.strictEqual(r.body.length, 0);
  r = await call("POST", "/api/i18n/xx/translate"); assert.strictEqual(r.status, 400);
  assert(computeCalls > 0);
  server.close();
  console.log("All language tests passed.");
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
