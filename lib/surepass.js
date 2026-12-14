// Surepass document checks — shared by the RouteMaster Admin server and the
// app's Cloud Functions (an identical copy lives at functions/surepass.js in
// the app repo; keep both files the same).
//
// Safety and cost rules built in:
//  • The Surepass key is read only from the SUREPASS_TOKEN secret
//    (Secret Manager). "NOT_SET" or empty = not connected, nothing is called.
//  • A monthly cap (verifySettings/main.monthlyCap, default 100) is enforced
//    with a transaction on verifyUsage/{YYYY-MM} BEFORE every paid call.
//  • Numbers are format-checked first; a bad number never costs a call.
//  • A result is reused for 180 days (verifyCache), so the same vehicle,
//    licence, GSTIN, PAN or bank account is never paid for twice.
//  • Challans (pending traffic fines) are re-used for 1 day only and are
//    off until switched on in the dashboard (verifySettings/main.challan),
//    because the endpoint must be activated by Surepass sales first.
//  • Only a few result fields are kept (DPDP data minimisation). Aadhaar:
//    name, year of birth and last 4 digits only — never the number,
//    address or photo.
"use strict";
const crypto = require("crypto");

const BASE = {
  sandbox: "https://sandbox.surepass.app",
  live: "https://kyc-api.surepass.app",
};
const CACHE_DAYS = 180;
const DEFAULT_SETTINGS = {
  mode: "sandbox",
  monthlyCap: 100,
  paused: false,
  auto: {rc: true, dl: true, gstin: true, pan: true, bank: true},
  // Challan check: Surepass gives the exact path when they activate it.
  challan: {enabled: false, path: "/api/v1/rc/rc-related/challan-details"},
};
// Statuses that a person should look at.
const REVIEW_STATUSES = ["mismatch", "attention", "not_found", "error",
  "needs_info", "cap_reached", "invalid"];

// ── small helpers ───────────────────────────────────────────────
const digits = (v) => String(v || "").replace(/\D/g, "");
const upperAlnum = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
function last4(v) {
  const s = String(v || "");
  return s.length <= 4 ? "••••" : "••••" + s.slice(-4);
}
function pick(o, ...keys) {
  for (const k of keys) {
    const v = k.split(".").reduce((x, p) => (x == null ? undefined : x[p]), o);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return "";
}
// "2027-03-31", "31/03/2027", "31-03-2027" → "2027-03-31" (or "")
function isoDate(v) {
  const s = String(v || "").trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}
function daysLeft(iso) {
  if (!iso) return null;
  const t = Date.parse(iso + "T23:59:59+05:30");
  return Number.isNaN(t) ? null : Math.floor((t - Date.now()) / 864e5);
}
function expiryAlert(label, iso) {
  const d = daysLeft(iso);
  if (d === null) return null;
  if (d < 0) return `${label} expired on ${iso}`;
  if (d <= 30) return `${label} expires in ${d} days (${iso})`;
  return null;
}

// Aadhaar numbers carry a Verhoeff check digit: catches typos for free.
const VD = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const VP = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];
function verhoeffOk(num) {
  let c = 0;
  const a = num.split("").reverse().map(Number);
  for (let i = 0; i < a.length; i++) c = VD[c][VP[i % 8][a[i]]];
  return c === 0;
}

// ── name matching (owner name on RC vs app, etc.) ───────────────
const NOISE = new Set(["MR", "MRS", "MS", "M", "S", "MESSRS", "SHRI", "SMT",
  "KUMARI", "DR", "PVT", "PRIVATE", "LTD", "LIMITED", "LLP", "CO", "COMPANY",
  "AND", "THE", "OF", "SO", "DO", "WO", "SON", "DAUGHTER", "WIFE"]);
function tokens(name) {
  return String(name || "").toUpperCase().replace(/[^A-Z ]/g, " ")
      .split(/\s+/).filter((t) => t && !NOISE.has(t));
}
function nameScore(a, b) {
  const x = tokens(a);
  const y = tokens(b);
  if (!x.length || !y.length) return null;
  const used = new Set();
  let hit = 0;
  for (const t of x) {
    const j = y.findIndex((u, i) => !used.has(i) && (u === t ||
      (t.length === 1 && u.startsWith(t)) || (u.length === 1 && t.startsWith(u)) ||
      (t.length >= 4 && u.length >= 4 && (u.startsWith(t) || t.startsWith(u)))));
    if (j >= 0) {
      used.add(j);
      hit++;
    }
  }
  return Math.round((hit / Math.min(x.length, y.length)) * 100) / 100;
}

// ── what each check needs, costs and keeps ──────────────────────
const VERIFY_TYPES = {
  rc: {
    name: "Vehicle RC", auto: true, cache: true,
    path: "/api/v1/rc/rc-full",
    validate(i) {
      const n = upperAlnum(i.number);
      if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(n) && !/^\d{2}BH\d{4}[A-Z]{1,2}$/.test(n)) {
        return {error: "Vehicle number doesn't look right (e.g. GJ01AB1234)."};
      }
      return {key: n, body: {id_number: n}, shown: n};
    },
    summarize(d) {
      return {
        ownerName: pick(d, "owner_name"),
        model: pick(d, "maker_model", "maker_description"),
        category: pick(d, "vehicle_category_description", "vehicle_category", "body_type"),
        registered: isoDate(pick(d, "registration_date")),
        rcStatus: pick(d, "rc_status", "status"),
        insuranceUpto: isoDate(pick(d, "insurance_upto")),
        fitnessUpto: isoDate(pick(d, "fit_up_to", "fitness_upto")),
        permitUpto: isoDate(pick(d, "permit_valid_upto", "national_permit_upto")),
        taxUpto: isoDate(pick(d, "tax_upto", "tax_paid_upto")),
        puccUpto: isoDate(pick(d, "pucc_upto")),
        blacklisted: String(pick(d, "blacklist_status") || "").toLowerCase()
            .includes("black"),
      };
    },
    alerts(s) {
      const a = [expiryAlert("Insurance", s.insuranceUpto),
        expiryAlert("Fitness", s.fitnessUpto), expiryAlert("Permit", s.permitUpto),
        expiryAlert("PUC", s.puccUpto)];
      if (s.rcStatus && !/active/i.test(s.rcStatus)) a.push(`RC status: ${s.rcStatus}`);
      if (s.blacklisted) a.push("Vehicle is blacklisted at the RTO");
      return a.filter(Boolean);
    },
    foundName: (s) => s.ownerName,
  },
  challan: {
    name: "Vehicle challans", auto: false, cache: true, cacheDays: 1,
    path: (s) => (s.challan && s.challan.path) || DEFAULT_SETTINGS.challan.path,
    validate(i) {
      const n = upperAlnum(i.number);
      if (!/^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{1,4}$/.test(n) && !/^\d{2}BH\d{4}[A-Z]{1,2}$/.test(n)) {
        return {error: "Vehicle number doesn't look right (e.g. GJ01AB1234)."};
      }
      return {key: n, body: {id_number: n, rc_number: n}, shown: n};
    },
    // Providers name things differently; read the common shapes.
    summarize(d) {
      const raw = [d.challan_details, d.challans, d.challan_list, d.pending_challans, d.Pending_data,
        d.pending, d.disposed, d.Disposed_data, Array.isArray(d) ? d : null]
          .filter(Array.isArray).flat();
      const items = raw.slice(0, 40).map((c) => {
        const status = String(pick(c, "challan_status", "status", "payment_status") || "").trim();
        const amount = Number(String(pick(c, "amount", "fine", "fine_amount", "penalty", "total_amount") || 0)
            .replace(/[^0-9.]/g, "")) || 0;
        return {
          no: last4(pick(c, "challan_number", "challan_no", "challanNo")),
          date: isoDate(pick(c, "challan_date", "offence_date", "date", "challan_date_time")),
          amount,
          status: status || "Pending",
          offence: String(pick(c, "offense_details", "offence_details", "offence", "offense", "violation",
              "offences.0.offence_name") || "").slice(0, 140),
          place: String(pick(c, "state", "challan_place", "location", "place") || "").slice(0, 80),
        };
      });
      const pending = items.filter((c) => !/paid|disposed|closed|settled/i.test(c.status));
      return {count: items.length, pendingCount: pending.length,
        pendingAmount: pending.reduce((a, c) => a + c.amount, 0), items};
    },
    alerts(s) {
      return s.pendingCount ? [`${s.pendingCount} pending challan(s), Rs ${s.pendingAmount}`] : [];
    },
    foundName: () => "",
  },
  dl: {
    name: "Driving licence", auto: true, cache: true,
    path: "/api/v1/driving-license/driving-license",
    validate(i) {
      const n = upperAlnum(i.number);
      if (n.length < 10 || n.length > 20) {
        return {error: "Licence number doesn't look right."};
      }
      const dob = isoDate(i.dob);
      if (!dob) return {needs: "Add the driver's date of birth to check the licence."};
      return {key: n + "|" + dob, body: {id_number: n, dob}, shown: last4(n)};
    },
    summarize(d) {
      const classes = pick(d, "vehicle_classes");
      return {
        name: pick(d, "name"),
        validUpto: isoDate(pick(d, "transport_doe", "doe")),
        nonTransportUpto: isoDate(pick(d, "doe")),
        issued: isoDate(pick(d, "doi")),
        classes: Array.isArray(classes) ? classes.slice(0, 12).join(", ") : String(classes || ""),
        state: pick(d, "state"),
      };
    },
    alerts: (s) => [expiryAlert("Licence", s.validUpto)].filter(Boolean),
    foundName: (s) => s.name,
  },
  gstin: {
    name: "GSTIN", auto: true, cache: true,
    path: "/api/v1/corporate/gstin",
    validate(i) {
      const n = upperAlnum(i.number);
      if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(n)) {
        return {error: "GSTIN doesn't look right (15 characters, e.g. 24ABCDE1234F1Z5)."};
      }
      return {key: n, body: {id_number: n}, shown: n};
    },
    summarize(d) {
      return {
        legalName: pick(d, "legal_name"),
        tradeName: pick(d, "business_name", "trade_name"),
        gstStatus: pick(d, "gstin_status", "status"),
        registered: isoDate(pick(d, "date_of_registration")),
        constitution: pick(d, "constitution_of_business"),
        state: pick(d, "state_jurisdiction", "state"),
      };
    },
    alerts(s) {
      return s.gstStatus && !/active/i.test(s.gstStatus) ? [`GST status: ${s.gstStatus}`] : [];
    },
    foundName: (s) => [s.legalName, s.tradeName].filter(Boolean).join(" / "),
  },
  pan: {
    name: "PAN", auto: true, cache: true,
    path: "/api/v1/pan/pan",
    validate(i) {
      const n = upperAlnum(i.number);
      if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(n)) return {error: "PAN doesn't look right (e.g. ABCDE1234F)."};
      return {key: n, body: {id_number: n}, shown: last4(n)};
    },
    summarize: (d) => ({name: pick(d, "full_name", "name"), category: pick(d, "category")}),
    alerts: () => [],
    foundName: (s) => s.name,
  },
  bank: {
    name: "Bank account", auto: true, cache: true,
    path: "/api/v1/bank-verification/",
    validate(i) {
      const n = digits(i.number);
      const ifsc = upperAlnum(i.ifsc);
      if (n.length < 6 || n.length > 20) return {error: "Account number doesn't look right."};
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
        return ifsc ? {error: "IFSC doesn't look right (e.g. HDFC0001234)."} :
          {needs: "Add the IFSC code to check the bank account."};
      }
      return {key: n + "|" + ifsc, body: {id_number: n, ifsc, ifsc_details: true},
        shown: last4(n) + " · " + ifsc};
    },
    summarize(d) {
      return {
        accountExists: d.account_exists === true || d.account_exists === "true",
        name: pick(d, "full_name", "name_at_bank"),
        bank: pick(d, "ifsc_details.bank_name", "bank_name"),
        branch: pick(d, "ifsc_details.branch", "branch"),
      };
    },
    alerts: (s) => (s.accountExists ? [] : ["Bank says this account doesn't exist"]),
    foundName: (s) => s.name,
  },
  aadhaar: {
    name: "Aadhaar (OTP)", auto: false, cache: false,
    path: "/api/v1/aadhaar-v2/generate-otp",
    submitPath: "/api/v1/aadhaar-v2/submit-otp",
    validate(i) {
      const n = digits(i.number);
      if (n.length !== 12 || /^[01]/.test(n) || !verhoeffOk(n)) {
        return {error: "That Aadhaar number isn't valid. Please check the 12 digits."};
      }
      return {key: n, body: {id_number: n}, shown: last4(n)};
    },
    summarize(d) {
      const dob = String(pick(d, "dob") || "");
      return {name: pick(d, "full_name", "name"), birthYear: dob.slice(0, 4).replace(/\D/g, ""),
        last4: String(pick(d, "aadhaar_number") || "").slice(-4)};
    },
    alerts: () => [],
    foundName: (s) => s.name,
  },
};

class VerifyError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// ── the engine ──────────────────────────────────────────────────
// db/FieldValue: Firestore Admin. getToken(): the secret's value.
function createVerifier({db, FieldValue, getToken, fetchImpl}) {
  const doFetch = fetchImpl || ((...a) => fetch(...a));
  const month = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);

  async function settings() {
    const s = await db.collection("verifySettings").doc("main").get();
    const d = s.exists ? s.data() : {};
    return {...DEFAULT_SETTINGS, ...d, auto: {...DEFAULT_SETTINGS.auto, ...(d.auto || {})},
      challan: {...DEFAULT_SETTINGS.challan, ...(d.challan || {})}};
  }

  function token() {
    const t = String((getToken && getToken()) || "").trim();
    return t && t !== "NOT_SET" ? t : "";
  }

  async function usage() {
    const [s, u] = await Promise.all([settings(),
      db.collection("verifyUsage").doc(month()).get()]);
    return {month: month(), used: u.exists ? u.get("count") || 0 : 0,
      byType: u.exists ? u.get("byType") || {} : {}, cap: s.monthlyCap,
      mode: s.mode, paused: !!s.paused, connected: !!token(), auto: s.auto, challan: s.challan};
  }

  // Take one paid call from this month's allowance, or refuse.
  async function reserve(type, s) {
    const ref = db.collection("verifyUsage").doc(month());
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const used = snap.exists ? snap.get("count") || 0 : 0;
      if (used >= s.monthlyCap) {
        throw new VerifyError("cap_reached",
            `This month's limit of ${s.monthlyCap} checks is used up. Raise it in the dashboard.`);
      }
      const byType = snap.exists ? {...(snap.get("byType") || {})} : {};
      byType[type] = (byType[type] || 0) + 1;
      tx.set(ref, {count: used + 1, byType, updatedAt: FieldValue.serverTimestamp()},
          {merge: true});
    });
  }

  async function call(path, body, s) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 25000);
    try {
      const res = await doFetch(BASE[s.mode === "live" ? "live" : "sandbox"] + path, {
        method: "POST", signal: ctl.signal,
        headers: {"Authorization": "Bearer " + token(), "Content-Type": "application/json"},
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));
      return {http: res.status, ok: res.ok && json.success !== false, data: json.data || {},
        message: String(json.message || json.message_code || "").slice(0, 200)};
    } catch (e) {
      return {http: 0, ok: false, data: {}, message: e.name === "AbortError" ?
        "Surepass didn't answer in time." : "Couldn't reach Surepass."};
    } finally {
      clearTimeout(timer);
    }
  }

  function preflight(s) {
    if (!token()) throw new VerifyError("not_connected", "Surepass isn't connected yet (no API key).");
    if (s.paused) throw new VerifyError("paused", "Surepass checks are paused in the dashboard.");
  }

  // Look a number up (cached for 180 days). Returns
  // {found, summary, message, shown, fromCache, checkedAt}.
  async function lookup(type, input, {fresh = false} = {}) {
    const t = VERIFY_TYPES[type];
    if (!t || type === "aadhaar") throw new VerifyError("invalid", "Unknown check type.");
    const v = t.validate(input || {});
    if (v.error) throw new VerifyError("invalid", v.error);
    if (v.needs) throw new VerifyError("needs_info", v.needs);
    const hash = crypto.createHash("sha256").update(type + ":" + v.key).digest("hex").slice(0, 40);
    const cacheRef = db.collection("verifyCache").doc(type + "_" + hash);
    if (!fresh && t.cache) {
      const c = await cacheRef.get();
      if (c.exists && c.get("expiresAtMs") > Date.now()) {
        return {...c.data(), fromCache: true};
      }
    }
    const s = await settings();
    preflight(s);
    if (type === "challan" && !s.challan.enabled) {
      throw new VerifyError("off", "Challan checks are switched off in the dashboard.");
    }
    await reserve(type, s);
    const r = await call(typeof t.path === "function" ? t.path(s) : t.path, v.body, s);
    if (!r.ok && r.http !== 404 && r.http !== 422 && r.http !== 400) {
      throw new VerifyError("error", r.message || `Surepass error (${r.http}).`);
    }
    const found = r.ok;
    const out = {type, shown: v.shown, found, summary: found ? t.summarize(r.data) : {},
      message: found ? "" : (r.message || "Not found."), mode: s.mode,
      checkedAt: new Date().toISOString(), expiresAtMs: Date.now() + (t.cacheDays || CACHE_DAYS) * 864e5};
    if (t.cache) await cacheRef.set(out);
    return {...out, fromCache: false};
  }

  // Check a record inside a company (vehicle, driver, profile, party) and
  // save the outcome to verifications/{type}__{uid}__{subjectId}.
  async function verifySubject({type, uid, subjectId, label, input, expectedName,
    source = "auto", by = "system", fresh = false}) {
    const t = VERIFY_TYPES[type];
    const id = `${type}__${uid}__${subjectId}`.replace(/\//g, "_").slice(0, 400);
    const ref = db.collection("verifications").doc(id);
    let rec;
    try {
      const r = await lookup(type, input, {fresh});
      const found = t.foundName(r.summary);
      const score = r.found && expectedName ? nameScore(expectedName, found) : null;
      const alerts = r.found ? t.alerts(r.summary) : [];
      let status = "verified";
      if (!r.found) status = "not_found";
      else if (score !== null && score < 0.6) status = "mismatch";
      else if (alerts.length) status = "attention";
      rec = {status, found: r.found, summary: r.summary, alerts, shown: r.shown,
        message: r.message || "", fromCache: r.fromCache, mode: r.mode || "",
        nameCheck: expectedName ? {expected: String(expectedName).slice(0, 120),
          found: String(found || "").slice(0, 120), score} : null};
    } catch (e) {
      const code = e instanceof VerifyError ? e.code : "error";
      const message = String(e.message || e).slice(0, 200);
      // Not connected / paused / limit reached: keep any earlier real result
      // and just note the failed attempt.
      if (["not_connected", "paused", "cap_reached"].includes(code)) {
        const prev = await ref.get();
        if (prev.exists && prev.get("found")) {
          await ref.set({lastAttempt: {status: code, message, atMs: Date.now()}}, {merge: true});
          return {id, status: prev.get("status"), skipped: code, message};
        }
      }
      rec = {status: code, found: false, summary: {}, alerts: [], shown: "",
        message, nameCheck: null};
    }
    await ref.set({type, typeName: t.name, uid, subjectId, label: String(label || "").slice(0, 120),
      ...rec, needsReview: REVIEW_STATUSES.includes(rec.status), review: null,
      lastAttempt: null, source, checkedBy: by, checkedAt: FieldValue.serverTimestamp(),
      checkedAtMs: Date.now()});
    return {id, ...rec};
  }

  // ── Aadhaar: OTP goes to the holder's phone; needs them present ──
  async function aadhaarStart({uid, subjectId, label, expectedName, number}) {
    const t = VERIFY_TYPES.aadhaar;
    const v = t.validate({number});
    if (v.error) throw new VerifyError("invalid", v.error);
    // At most 5 OTP requests per account per day (each one costs).
    const dayRef = db.collection("verifyRate").doc(uid + "_" + new Date().toISOString().slice(0, 10));
    await db.runTransaction(async (tx) => {
      const d = await tx.get(dayRef);
      const n = d.exists ? d.get("n") || 0 : 0;
      if (n >= 5) throw new VerifyError("rate", "Too many Aadhaar OTP requests today. Try tomorrow.");
      tx.set(dayRef, {n: n + 1, uid, at: FieldValue.serverTimestamp()});
    });
    const s = await settings();
    preflight(s);
    await reserve("aadhaar", s);
    const r = await call(t.path, v.body, s);
    const clientId = r.data && r.data.client_id;
    if (!r.ok || !clientId) {
      throw new VerifyError("error", r.message || "Couldn't send the Aadhaar OTP.");
    }
    const sess = db.collection("verifySessions").doc();
    await sess.set({uid, subjectId, label: String(label || "").slice(0, 120),
      expectedName: String(expectedName || "").slice(0, 120), clientId,
      last4: v.key.slice(-4), createdAtMs: Date.now(),
      createdAt: FieldValue.serverTimestamp()});
    return {sessionId: sess.id, last4: v.key.slice(-4)};
  }

  async function aadhaarSubmit({uid, sessionId, otp, by}) {
    const t = VERIFY_TYPES.aadhaar;
    const ref = db.collection("verifySessions").doc(String(sessionId || "x"));
    const snap = await ref.get();
    if (!snap.exists || snap.get("uid") !== uid) throw new VerifyError("invalid", "This OTP request has expired. Please start again.");
    if (Date.now() - snap.get("createdAtMs") > 10 * 60e3) {
      await ref.delete();
      throw new VerifyError("invalid", "The OTP has expired. Please start again.");
    }
    const code = digits(otp);
    if (code.length !== 6) throw new VerifyError("invalid", "Enter the 6-digit OTP.");
    const s = await settings();
    preflight(s);
    const r = await call(t.submitPath, {client_id: snap.get("clientId"), otp: code}, s);
    if (!r.ok) throw new VerifyError("invalid", r.message || "Wrong OTP. Please try again.");
    await ref.delete();
    const sum = t.summarize(r.data);
    sum.last4 = sum.last4 || snap.get("last4");
    const expected = snap.get("expectedName");
    const score = expected ? nameScore(expected, sum.name) : null;
    const status = score !== null && score < 0.6 ? "mismatch" : "verified";
    const subjectId = snap.get("subjectId");
    const id = `aadhaar__${uid}__${subjectId}`.replace(/\//g, "_");
    const rec = {type: "aadhaar", typeName: t.name, uid, subjectId, label: snap.get("label"),
      status, found: true, summary: sum, alerts: [], shown: "••••" + sum.last4,
      message: "", fromCache: false, mode: s.mode,
      nameCheck: expected ? {expected, found: sum.name, score} : null,
      needsReview: status !== "verified", review: null, lastAttempt: null, source: "app-otp",
      checkedBy: by || uid, checkedAt: FieldValue.serverTimestamp(), checkedAtMs: Date.now()};
    await db.collection("verifications").doc(id).set(rec);
    return {id, status, name: sum.name, last4: sum.last4};
  }

  return {settings, usage, lookup, verifySubject, aadhaarStart, aadhaarSubmit};
}

// Which checks a record needs. kind: vehicle | driver | profile | party.
// ctx: {uid, id, companyName}. Each item carries `sig`, the exact inputs,
// so a trigger can skip records whose numbers didn't change.
function subjectsFor(kind, d, ctx) {
  const x = d || {};
  const out = [];
  const clean = (v) => String(v || "").trim();
  if (kind === "vehicle" && clean(x.number)) {
    out.push({type: "rc", subjectId: "fleet_" + ctx.id, label: clean(x.number),
      input: {number: x.number}, expectedName: clean(x.ownerName) || ctx.companyName || ""});
  }
  if (kind === "driver" && clean(x.dlNum)) {
    out.push({type: "dl", subjectId: "driver_" + ctx.id, label: clean(x.name) || "Driver",
      input: {number: x.dlNum, dob: x.dob}, expectedName: clean(x.name)});
  }
  if (kind === "profile") {
    const company = clean(x.companyName);
    const g = upperAlnum(x.gstin);
    if (g && g !== "UNREGISTERED") {
      out.push({type: "gstin", subjectId: "profile", label: company || "Company GSTIN",
        input: {number: g}, expectedName: company});
    }
    if (clean(x.panNumber)) {
      out.push({type: "pan", subjectId: "profile", label: company || "Company PAN",
        input: {number: x.panNumber}, expectedName: company});
    }
    if (clean(x.bankAccount)) {
      out.push({type: "bank", subjectId: "profile", label: company || "Company bank",
        input: {number: x.bankAccount, ifsc: x.bankIfsc}, expectedName: company});
    }
  }
  if (kind === "party" && upperAlnum(x.gstin)) {
    out.push({type: "gstin", subjectId: "party_" + ctx.id, label: clean(x.partyName) || "Party",
      input: {number: x.gstin}, expectedName: clean(x.partyName)});
  }
  for (const o of out) o.sig = JSON.stringify([o.type, o.input]);
  return out;
}

module.exports = {VERIFY_TYPES, subjectsFor, REVIEW_STATUSES, DEFAULT_SETTINGS, VerifyError,
  createVerifier, nameScore, isoDate, verhoeffOk};
