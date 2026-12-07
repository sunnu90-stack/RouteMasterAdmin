// In-memory stand-in for Firestore/Auth/FCM so the API can be tested
// without touching the real project. Used only by test/smoke.test.js.
class Timestamp {
  constructor(ms) { this.ms = ms; }
  static fromMillis(ms) { return new Timestamp(ms); }
  static fromDate(d) { return new Timestamp(d.getTime()); }
  static now() { return new Timestamp(Date.now()); }
  toMillis() { return this.ms; }
  toDate() { return new Date(this.ms); }
}
const SERVER_TS = {__ts: true};
const FieldValue = {serverTimestamp: () => SERVER_TS,
  increment: (n) => ({__inc: n}), arrayRemove: (...v) => ({__rm: v}), arrayUnion: (...v) => ({__add: v})};
const store = new Map(); // path -> data
const fakeAuthTimes = {};
let autoId = 0;

// cur = the value already stored (for increment / array changes).
function resolve(v, cur) {
  if (v === SERVER_TS) return Timestamp.now();
  if (v && v.__inc !== undefined) return (Number(cur) || 0) + v.__inc;
  if (v && v.__rm) return (Array.isArray(cur) ? cur : []).filter((x) => !v.__rm.includes(x));
  if (v && v.__add) return [...new Set([...(Array.isArray(cur) ? cur : []), ...v.__add])];
  if (v && typeof v === "object" && !(v instanceof Timestamp) && !Array.isArray(v)) {
    const o = {};
    for (const [k, x] of Object.entries(v)) {
      if (x !== undefined) o[k] = resolve(x, cur && typeof cur === "object" ? cur[k] : undefined);
    }
    return o;
  }
  return v;
}
// Dotted keys ("subscription.tier") in update() become nested objects.
function undot(d) {
  const o = {};
  for (const [k, v] of Object.entries(d)) {
    const parts = k.split(".");
    let t = o;
    parts.slice(0, -1).forEach((p) => (t = t[p] = t[p] && typeof t[p] === "object" ? t[p] : {}));
    t[parts[parts.length - 1]] = v;
  }
  return o;
}
function deepMerge(a, b) {
  const o = {...a};
  for (const [k, v] of Object.entries(b)) {
    o[k] = v && typeof v === "object" && !(v instanceof Timestamp) && !Array.isArray(v) &&
      o[k] && typeof o[k] === "object" ? deepMerge(o[k], v) : v;
  }
  return o;
}
function getPath(obj, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function cmp(a, b) {
  const x = a instanceof Timestamp ? a.ms : a;
  const y = b instanceof Timestamp ? b.ms : b;
  return x < y ? -1 : x > y ? 1 : 0;
}

class DocSnap {
  constructor(ref, data) { this.ref = ref; this.id = ref.id; this._d = data; this.exists = data !== undefined; }
  data() { return this._d === undefined ? undefined : {...this._d}; }
  get(p) { return this._d === undefined ? undefined : getPath(this._d, p); }
}
class DocRef {
  constructor(path) { this.path = path; this.id = path.split("/").pop(); }
  get parent() {
    const parts = this.path.split("/");
    const coll = new CollRef(parts.slice(0, -1).join("/"));
    return coll;
  }
  collection(n) { return new CollRef(this.path + "/" + n); }
  async get() { return new DocSnap(this, store.get(this.path)); }
  async set(d, opt = {}) {
    const cur = store.get(this.path);
    store.set(this.path, opt.merge && cur ? deepMerge(cur, resolve(d, cur)) : resolve(d, opt.merge ? cur : undefined));
  }
  async update(d) {
    if (!store.has(this.path)) throw new Error("NOT_FOUND " + this.path);
    const cur = store.get(this.path);
    store.set(this.path, deepMerge(cur, resolve(undot(d), cur)));
  }
  async delete() { store.delete(this.path); }
}
class Query {
  constructor(base, group = false, filters = [], order = null, lim = null, last = false, after = null) {
    Object.assign(this, {base, group, filters, order, lim, last, after});
  }
  _clone(p) { return Object.assign(new Query(this.base, this.group, [...this.filters], this.order, this.lim, this.last, this.after), p); }
  startAfter(snap) { return this._clone({after: snap.ref.path}); }
  where(f, op, v) { return this._clone({filters: [...this.filters, [f, op, v]]}); }
  orderBy(f, dir = "asc") { return this._clone({order: [f, dir]}); }
  limit(n) { return this._clone({lim: n, last: false}); }
  limitToLast(n) { return this._clone({lim: n, last: true}); }
  select() { return this; }
  _docs() {
    let docs = [];
    for (const [p, d] of store) {
      const parts = p.split("/");
      const ok = this.group ? parts.length % 2 === 0 && parts[parts.length - 2] === this.base :
        parts.slice(0, -1).join("/") === this.base;
      if (ok) docs.push(new DocSnap(new DocRef(p), d));
    }
    for (const [f, op, v] of this.filters) {
      docs = docs.filter((s) => {
        const x = getPath(s._d, f);
        if (op === "==") return cmp(x, v) === 0 && x !== undefined;
        if (op === "in") return v.some((y) => cmp(x, y) === 0);
        if (op === "array-contains") return Array.isArray(x) && x.includes(v);
        if (x === undefined) return false;
        if (op === ">=") return cmp(x, v) >= 0;
        if (op === ">") return cmp(x, v) > 0;
        if (op === "<") return cmp(x, v) < 0;
        if (op === "<=") return cmp(x, v) <= 0;
        throw new Error("op " + op);
      });
    }
    docs.sort((a, b) => (a.ref.path < b.ref.path ? -1 : a.ref.path > b.ref.path ? 1 : 0));
    if (this.after) docs = docs.filter((d) => d.ref.path > this.after);
    if (this.order) {
      const [f, dir] = this.order;
      docs = docs.filter((s) => getPath(s._d, f) !== undefined);
      docs.sort((a, b) => cmp(getPath(a._d, f), getPath(b._d, f)) * (dir === "desc" ? -1 : 1));
    }
    if (this.lim !== null) docs = this.last ? docs.slice(-this.lim) : docs.slice(0, this.lim);
    return docs;
  }
  async get() {
    const docs = this._docs();
    return {docs, size: docs.length, empty: !docs.length, forEach: (fn) => docs.forEach(fn)};
  }
  count() { return {get: async () => ({data: () => ({count: this._docs().length})})}; }
}
class CollRef extends Query {
  constructor(path) { super(path); this.path = path; this.id = path.split("/").pop(); }
  get parent() {
    const parts = this.path.split("/");
    return parts.length > 1 ? new DocRef(parts.slice(0, -1).join("/")) : null;
  }
  doc(id) { return new DocRef(this.path + "/" + (id || "auto" + (++autoId))); }
  async add(d) { const r = this.doc(); await r.set(d); return r; }
}
const db = {
  collection: (n) => new CollRef(n),
  collectionGroup: (n) => new Query(n, true),
  doc: (p) => new DocRef(p),
  getAll: async (...refs) => Promise.all(refs.map((r) => r.get())),
  settings() {},
  batch() {
    const ops = [];
    return {set: (r, d, o) => ops.push(() => r.set(d, o)), update: (r, d) => ops.push(() => r.update(d)),
      delete: (r) => ops.push(() => r.delete()), commit: async () => { for (const f of ops) await f(); }};
  },
  async runTransaction(fn) {
    const ops = [];
    const tx = {get: (r) => r.get(), set: (r, d, o) => ops.push(() => r.set(d, o)),
      update: (r, d) => ops.push(() => r.update(d)), delete: (r) => ops.push(() => r.delete())};
    const out = await fn(tx);
    for (const f of ops) await f();
    return out;
  },
};
const users = new Map(); // uid -> {uid,email}
const sent = [];
const admin = {
  auth: () => ({
    // "tok-<uid>" = signed in 1 minute ago; "old-<uid>" = signed in 7 hours ago.
    verifyIdToken: async (t) => {
      const m = t.match(/^(tok|old)-(.+)$/);
      if (!m) throw new Error("bad");
      // A real token keeps the same sign-in time until the next sign-in.
      fakeAuthTimes[t] = fakeAuthTimes[t] || Math.floor(Date.now() / 1000) - (m[1] === "old" ? 7 * 3600 : 60);
      return {uid: m[2], email: (users.get(m[2]) || {}).email, auth_time: fakeAuthTimes[t]};
    },
    getUser: async (uid) => { const u = users.get(uid); if (!u) { const e = new Error("nf"); e.code = "auth/user-not-found"; throw e; }
      return {...u, metadata: {creationTime: "2026-01-01", lastSignInTime: "2026-12-01"}, providerData: [{providerId: "phone"}], disabled: false}; },
    getUserByEmail: async (email) => { for (const u of users.values()) if (u.email === email) return u; const e = new Error("nf"); e.code = "auth/user-not-found"; throw e; },
    createUser: async ({email}) => { const u = {uid: "u" + (++autoId), email}; users.set(u.uid, u); return u; },
    generatePasswordResetLink: async (email) => "https://example.test/reset?e=" + email,
    deleteUser: async (uid) => { users.delete(uid); },
    revokeRefreshTokens: async () => {},
    setCustomUserClaims: async (uid, c) => { const u = users.get(uid); if (u) u.claims = c; },
    listUsers: async () => ({users: [...users.values()].map((u) => ({uid: u.uid, email: u.email,
      metadata: {creationTime: new Date(Date.now() - 864e5).toUTCString()}})), pageToken: undefined}),
  }),
  messaging: () => ({send: async (m) => { sent.push(m); return "msg-" + sent.length; },
    sendEachForMulticast: async (m) => {
      sent.push(m);
      const responses = m.tokens.map((t) => (t.startsWith("dead") ?
        {success: false, error: {code: "messaging/registration-token-not-registered"}} : {success: true}));
      return {successCount: responses.filter((x) => x.success).length,
        failureCount: responses.filter((x) => !x.success).length, responses};
    }}),
};
module.exports = {admin, db, FieldValue, Timestamp, _store: store, _users: users, _sent: sent};
