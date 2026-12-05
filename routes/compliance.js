// DPDP / IT Act / CERT-In compliance centre.
//   incidents     breach & incident register (CERT-In: report within 6 h;
//                 Data Protection Board: without delay, full report in 72 h)
//   dataRequests  access / correction / deletion / consent-withdrawal requests
//                 that arrive outside the app (email, phone, letter)
//   grievances    complaints to the Grievance Officer (ack 24 h, resolve 15 d)
//   audit log, retention runs, consent records (read-only)
const express = require("express");
const {db, FieldValue, Timestamp} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {str, int, oneOf, iso, bad, notFound} = require("../lib/http");

const r = express.Router();
const H = 3600e3;
const D = 24 * H;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function when(v) {
  if (!v) return null;
  const t = new Date(v);
  if (Number.isNaN(t.getTime())) throw bad("A date/time is not valid.");
  return Timestamp.fromDate(t);
}

function rowOut(d, dateKeys) {
  const x = {id: d.id, ...d.data()};
  for (const k of dateKeys) x[k] = iso(x[k]);
  return x;
}

// ── Register definitions: fields, allowed statuses, deadlines ──
const REGISTERS = {
  incidents: {
    collection: "incidents", required: ["title", "Give the incident a short title."],
    statuses: ["open", "contained", "closed"],
    dates: ["detectedAt", "certInReportedAt", "dpbReportedAt", "usersInformedAt",
      "closedAt", "createdAt", "updatedAt"],
    fields: (b) => ({
      title: str(b.title, 150), description: str(b.description, 3000),
      severity: oneOf(b.severity, ["low", "medium", "high", "critical"], "medium"),
      personalData: b.personalData === true,
      dataAffected: str(b.dataAffected, 500), usersAffected: int(b.usersAffected, {min: 0}),
      actions: str(b.actions, 3000),
      detectedAt: when(b.detectedAt), certInReportedAt: when(b.certInReportedAt),
      dpbReportedAt: when(b.dpbReportedAt), usersInformedAt: when(b.usersInformedAt),
    }),
    deadlines: (x) => x.detectedAt ? {
      certInDue: new Date(x.detectedAt.toMillis() + 6 * H).toISOString(),
      dpbReportDue: new Date(x.detectedAt.toMillis() + 72 * H).toISOString(),
    } : {},
  },
  requests: {
    collection: "dataRequests",
    required: ["requesterContact", "Add the requester's email or phone."],
    statuses: ["received", "in_progress", "completed", "rejected"],
    dates: ["receivedAt", "dueAt", "completedAt", "createdAt", "updatedAt"],
    fields: (b) => ({
      type: oneOf(b.type, ["access", "correction", "deletion", "withdraw_consent",
        "nominate", "other"], "other"),
      channel: oneOf(b.channel, ["email", "phone", "letter", "in_app", "other"], "email"),
      requesterContact: str(b.requesterContact, 160),
      accountUid: str(b.accountUid, 128), identityVerified: b.identityVerified === true,
      notes: str(b.notes, 2000), outcome: str(b.outcome, 500),
      receivedAt: when(b.receivedAt),
    }),
    // Deletion: 7 days (as promised on the delete-account page); others 30.
    due: (x) => x.receivedAt ? Timestamp.fromMillis(x.receivedAt.toMillis() +
      (x.type === "deletion" ? 7 : 30) * D) : null,
  },
  grievances: {
    collection: "grievances", required: ["subject", "Add a subject."],
    statuses: ["received", "acknowledged", "resolved", "escalated"],
    dates: ["receivedAt", "acknowledgedAt", "resolvedAt", "createdAt", "updatedAt"],
    fields: (b) => ({
      subject: str(b.subject, 200), details: str(b.details, 3000),
      contact: str(b.contact, 160), accountUid: str(b.accountUid, 128),
      response: str(b.response, 3000), receivedAt: when(b.receivedAt),
    }),
    deadlines: (x) => x.receivedAt ? {
      ackDue: new Date(x.receivedAt.toMillis() + D).toISOString(),
      resolveDue: new Date(x.receivedAt.toMillis() + 15 * D).toISOString(),
    } : {},
  },
};

for (const [name, reg] of Object.entries(REGISTERS)) {
  r.get(`/${name}`, allow("compliance.view"), async (_req, res) => {
    const snap = await db.collection(reg.collection)
        .orderBy("createdAt", "desc").limit(500).get();
    res.json(snap.docs.map((d) => ({...rowOut(d, reg.dates),
      ...(reg.deadlines ? reg.deadlines(d.data()) : {})})));
  });

  r.post(`/${name}`, allow("compliance.edit"), async (req, res) => {
    const data = reg.fields(req.body || {});
    if (!data[reg.required[0]]) throw bad(reg.required[1]);
    data.status = reg.statuses[0];
    if (reg.due) data.dueAt = reg.due(data);
    const ref = await db.collection(reg.collection).add({...data,
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
      createdBy: req.staff.email});
    await audit(req, `${name}_created`, {id: ref.id});
    res.json({ok: true, id: ref.id});
  });

  r.put(`/${name}/:id`, allow("compliance.edit"), async (req, res) => {
    if (!SAFE_ID.test(req.params.id)) throw bad("Invalid id.");
    const ref = db.collection(reg.collection).doc(req.params.id);
    const snap = await ref.get();
    if (!snap.exists) throw notFound();
    const b = req.body || {};
    const data = reg.fields({...snap.data(), ...b,
      // keep stored dates unless new ones were sent
      ...Object.fromEntries(reg.dates.filter((k) => !(k in b))
          .map((k) => [k, snap.get(k) ? snap.get(k).toDate().toISOString() : ""])),
    });
    const status = oneOf(b.status, reg.statuses, snap.get("status"));
    data.status = status;
    if (reg.due) data.dueAt = reg.due(data);
    if (name === "grievances" && status === "acknowledged" && !snap.get("acknowledgedAt")) {
      data.acknowledgedAt = FieldValue.serverTimestamp();
    }
    if (["completed", "rejected", "resolved", "closed"].includes(status) &&
        !snap.get("closedAt")) {
      data.closedAt = FieldValue.serverTimestamp();
      if (name === "grievances") data.resolvedAt = FieldValue.serverTimestamp();
      if (name === "requests") data.completedAt = FieldValue.serverTimestamp();
    }
    await ref.set({...data, updatedAt: FieldValue.serverTimestamp(),
      updatedBy: req.staff.email}, {merge: true});
    await audit(req, `${name}_updated`, {id: req.params.id, status});
    res.json({ok: true});
  });
}

// ── Audit log (who changed what) ──
r.get("/audit", allow("audit.view"), async (req, res) => {
  const limit = int(req.query.limit, {min: 10, max: 1000, def: 200});
  const action = str(req.query.action, 60);
  const snap = await db.collection("auditLog").orderBy("at", "desc").limit(limit).get();
  let rows = snap.docs.map((d) => ({
    id: d.id, at: iso(d.get("at")), action: d.get("action") || "",
    source: d.get("source") || "app", by: d.get("byEmail") || d.get("byUid") || "",
    details: JSON.stringify(d.get("details") || {}).slice(0, 500),
  }));
  if (action) rows = rows.filter((x) => x.action.includes(action));
  res.json(rows);
});

// ── Automatic deletion runs (dailyRetentionCleanup function) ──
r.get("/retention", allow("compliance.view"), async (_req, res) => {
  const snap = await db.collection("auditLog")
      .where("action", "==", "retention_cleanup").select("at", "details").get();
  const runs = snap.docs.map((d) => ({at: iso(d.get("at")), details: d.get("details") || {}}))
      .sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);
  const last = runs[0];
  const healthy = !!last && Date.now() - new Date(last.at).getTime() < 36 * H &&
    !Object.values(last.details).includes("error");
  res.json({healthy, runs, schedule: "Every night 2:30 AM IST",
    periods: {liveLocations: "90 days", loadEvents: "180 days", notifications: "180 days",
      alerts: "180 days", aiUsage: "90 days", auditLog: "3 years"}});
});

// ── Consent records (users/{uid}/consents/{policyVersion}) ──
r.get("/consents", allow("compliance.view"), async (_req, res) => {
  const snap = await db.collectionGroup("consents").select("purposes", "policyVersion")
      .limit(20000).get();
  const byVersion = {};
  const purposes = {location: 0, documents: 0, notifications: 0};
  snap.forEach((d) => {
    const v = d.get("policyVersion") || d.id;
    byVersion[v] = (byVersion[v] || 0) + 1;
    const p = d.get("purposes") || {};
    for (const k of Object.keys(purposes)) if (p[k] === true) purposes[k]++;
  });
  res.json({total: snap.size, byVersion, purposes});
});

// ── One-look summary for the compliance page ──
r.get("/summary", allow("compliance.view"), async (_req, res) => {
  const legal = await db.collection("appConfig").doc("legal").get();
  const now = Date.now();
  const [incidents, requests, grievances] = await Promise.all([
    db.collection("incidents").where("status", "in", ["open", "contained"]).get(),
    db.collection("dataRequests").where("status", "in", ["received", "in_progress"]).get(),
    db.collection("grievances").where("status", "in", ["received", "acknowledged"]).get(),
  ]);
  const overdue = (snap, key) => snap.docs.filter((d) => d.get(key) &&
    d.get(key).toMillis() < now).length;
  res.json({
    grievanceOfficerSet: !!(legal.exists && legal.get("grievanceName") &&
      legal.get("grievanceEmail")),
    openIncidents: incidents.size,
    incidentsCertInPending: incidents.docs.filter((d) => !d.get("certInReportedAt")).length,
    openRequests: requests.size, overdueRequests: overdue(requests, "dueAt"),
    openGrievances: grievances.size,
    grievancesUnacknowledged24h: grievances.docs.filter((d) => d.get("status") === "received" &&
      d.get("receivedAt") && now - d.get("receivedAt").toMillis() > D).length,
  });
});

module.exports = r;
