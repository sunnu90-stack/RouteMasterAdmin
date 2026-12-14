// App languages: the app's on-screen English text (lib/i18n_catalog.json,
// collected from the app code) translated with Bhashini, reviewed here and
// published to the app.
//   i18n/{lang}              {version, count, total, updatedAt, updatedBy}
//   i18n/{lang}/parts/{n}    {en: [...], tr: [...]}   (≤ 700 pairs each)
// The app downloads a language only when its version changes.
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {str, int, bad} = require("../lib/http");
const {createBhashini, BhashiniError} = require("../lib/bhashini");
const CATALOG = require("../lib/i18n_catalog.json");

const r = express.Router();
const bhashini = createBhashini({getUserId: () => process.env.BHASHINI_USER_ID,
  getApiKey: () => process.env.BHASHINI_ULCA_KEY});
const NAMES = {hi: "Hindi", gu: "Gujarati", mr: "Marathi", pa: "Punjabi", ta: "Tamil", te: "Telugu",
  kn: "Kannada", bn: "Bengali"};
const PART = 700;

function lang(v) {
  const l = String(v || "");
  if (!NAMES[l]) throw bad("Unknown language.");
  return l;
}

async function load(l) {
  const ref = db.collection("i18n").doc(l);
  const [meta, parts] = await Promise.all([ref.get(), ref.collection("parts").get()]);
  const map = new Map();
  parts.docs.sort((a, b) => Number(a.id) - Number(b.id)).forEach((p) => {
    const en = p.get("en") || [];
    const tr = p.get("tr") || [];
    en.forEach((e, i) => {
      if (tr[i]) map.set(e, tr[i]);
    });
  });
  return {map, version: meta.exists ? meta.get("version") || 0 : 0, meta: meta.exists ? meta.data() : {}};
}

async function save(l, map, req) {
  const ref = db.collection("i18n").doc(l);
  const old = await ref.collection("parts").get();
  const entries = [...map.entries()];
  const batch = db.batch();
  old.docs.forEach((d) => batch.delete(d.ref));
  for (let i = 0; i * PART < entries.length; i++) {
    const chunk = entries.slice(i * PART, (i + 1) * PART);
    batch.set(ref.collection("parts").doc(String(i)), {en: chunk.map((e) => e[0]), tr: chunk.map((e) => e[1])});
  }
  const cur = await ref.get();
  batch.set(ref, {version: (cur.exists ? cur.get("version") || 0 : 0) + 1, count: entries.length, total: CATALOG.length,
    updatedAt: FieldValue.serverTimestamp(), updatedBy: req.staff.email});
  await batch.commit();
}

r.get("/", allow("i18n.view"), async (_req, res) => {
  const metas = await Promise.all(Object.keys(NAMES).map((l) => db.collection("i18n").doc(l).get()));
  res.json({connected: bhashini.connected(), total: CATALOG.length,
    langs: Object.entries(NAMES).map(([code, name], i) => ({code, name,
      count: metas[i].exists ? metas[i].get("count") || 0 : 0, version: metas[i].exists ? metas[i].get("version") || 0 : 0,
      updatedBy: metas[i].exists ? metas[i].get("updatedBy") || "" : ""}))});
});

// Entries for review: ?q= search, ?missing=1 only untranslated.
r.get("/:lang/entries", allow("i18n.view"), async (req, res) => {
  const l = lang(req.params.lang);
  const {map} = await load(l);
  const q = str(req.query.q, 80).toLowerCase();
  const missing = req.query.missing === "1";
  const rows = CATALOG.filter((en) => (!missing || !map.has(en)) &&
    (!q || en.toLowerCase().includes(q) || String(map.get(en) || "").toLowerCase().includes(q)))
      .slice(0, int(req.query.limit, {min: 1, max: 500, def: 200}))
      .map((en) => ({en, tr: map.get(en) || ""}));
  res.json(rows);
});

// Translate the next batch of untranslated text with Bhashini. The page
// calls this again until "left" is 0.
r.post("/:lang/translate", allow("i18n.edit"), async (req, res) => {
  const l = lang(req.params.lang);
  if (!bhashini.connected()) throw bad("Bhashini isn't connected yet. Add the keys first (README › Connect Bhashini).");
  const {map} = await load(l);
  const todo = CATALOG.filter((en) => !map.has(en)).slice(0, int((req.body || {}).limit, {min: 1, max: 200, def: 100}));
  let done = 0;
  try {
    for (let i = 0; i < todo.length; i += 25) {
      const chunk = todo.slice(i, i + 25);
      const out = await bhashini.translate(chunk, l, "en");
      chunk.forEach((en, k) => {
        if (out[k] && out[k] !== en) {
          map.set(en, out[k]);
          done++;
        }
      });
    }
  } catch (e) {
    if (!done) throw bad(e instanceof BhashiniError ? e.message : "Bhashini failed.");
  }
  if (done) await save(l, map, req);
  await audit(req, "i18n_translate", {lang: l, done});
  res.json({done, left: CATALOG.filter((en) => !map.has(en)).length, total: CATALOG.length});
});

// Fix one translation by hand (empty = remove, English shows).
r.put("/:lang/entry", allow("i18n.edit"), async (req, res) => {
  const l = lang(req.params.lang);
  const b = req.body || {};
  const en = String(b.en || "");
  if (!CATALOG.includes(en)) throw bad("That text isn't in the app's list.");
  const {map} = await load(l);
  const tr = str(b.tr, 600);
  if (tr) map.set(en, tr);
  else map.delete(en);
  await save(l, map, req);
  await audit(req, "i18n_edit", {lang: l});
  res.json({ok: true});
});

module.exports = r;
module.exports._bhashini = bhashini;
