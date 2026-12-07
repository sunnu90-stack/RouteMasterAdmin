// Notes & follow-ups on companies (a small CRM for NavGati staff only;
// never shown in the app). companyNotes/{id}: uid, text, followUp, done.
const express = require("express");
const {db, FieldValue} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {planDate, plusDays} = require("../lib/dates");
const {str, iso, bad, notFound} = require("../lib/http");

const r = express.Router();
const SAFE = /^[A-Za-z0-9_-]{6,128}$/;

function out(d) {
  const x = d.data();
  return {id: d.id, uid: x.uid, companyName: x.companyName || "", text: x.text || "",
    followUp: x.followUp || "", done: x.done === true, by: x.by || "", at: iso(x.at),
    doneBy: x.doneBy || ""};
}

// One company's notes (?uid=) or every open follow-up due by today (?due=1).
r.get("/", allow("users.view"), async (req, res) => {
  const uid = str(req.query.uid, 128);
  let rows;
  if (uid) {
    if (!SAFE.test(uid)) throw bad("Invalid account id.");
    rows = (await db.collection("companyNotes").where("uid", "==", uid).limit(200).get()).docs.map(out);
  } else {
    const today = plusDays(0);
    rows = (await db.collection("companyNotes").where("done", "==", false).limit(500).get()).docs.map(out)
        .filter((n) => n.followUp && n.followUp <= today);
  }
  res.json(rows.sort((a, b) => (b.at || "").localeCompare(a.at || "")));
});

r.post("/", allow("notes.edit"), async (req, res) => {
  const b = req.body || {};
  const uid = str(b.uid, 128);
  if (!SAFE.test(uid)) throw bad("Invalid account id.");
  const text = str(b.text, 2000);
  if (!text) throw bad("Write the note first.");
  const u = await db.collection("users").doc(uid).get();
  if (!u.exists) throw notFound("Account not found.");
  const ref = await db.collection("companyNotes").add({uid, companyName: u.get("companyName") || "",
    text, followUp: planDate(b.followUp), done: false, by: req.staff.email, at: FieldValue.serverTimestamp()});
  await audit(req, "note_added", {uid, noteId: ref.id, followUp: planDate(b.followUp)});
  res.json({ok: true, id: ref.id});
});

r.put("/:id", allow("notes.edit"), async (req, res) => {
  const ref = db.collection("companyNotes").doc(str(req.params.id, 80));
  if (!(await ref.get()).exists) throw notFound("Note not found.");
  const b = req.body || {};
  const change = {};
  if (b.done !== undefined) {
    change.done = b.done === true;
    change.doneBy = change.done ? req.staff.email : "";
  }
  if (b.followUp !== undefined) change.followUp = planDate(b.followUp);
  await ref.update(change);
  res.json({ok: true});
});

module.exports = r;
