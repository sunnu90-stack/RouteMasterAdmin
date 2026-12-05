// Downloads (CSV or Excel) for management and audits.
const express = require("express");
const {db} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {can} = require("../lib/roles");
const {profileView} = require("../lib/mask");
const {iso, oneOf, bad} = require("../lib/http");
const {send} = require("../lib/export");
const {TIERS, KREDX_STATUS, LOAD_STATUS} = require("../lib/catalog");

const r = express.Router();

const REPORTS = {
  users: {
    title: "Companies",
    columns: [["uid", "Account id", 30], ["companyName", "Company", 28], ["phone", "Phone"],
      ["email", "Email", 26], ["gstin", "GSTIN"], ["tier", "Plan"], ["expiryDate", "Plan expiry"],
      ["updatedAt", "Last update", 24]],
    rows: async (req) => {
      const pii = can(req.staff.role, "users.pii");
      const snap = await db.collection("users").limit(5000).get();
      return snap.docs.map((d) => {
        const u = d.data();
        const sub = u.subscription || {};
        return {uid: d.id, ...profileView(u, pii), tier: TIERS[sub.tier] || TIERS[0],
          expiryDate: sub.expiryDate || "", updatedAt: iso(u.updatedAt)};
      });
    },
  },
  loads: {
    title: "Load board",
    columns: [["id", "Load id", 24], ["route", "Route", 30], ["materialType", "Material"],
      ["vehicleType", "Vehicle"], ["weightTons", "Tons"], ["targetPrice", "Target price"],
      ["status", "Status"], ["postedByName", "Posted by"], ["postedDate", "Posted on"]],
    rows: async () => (await db.collection("marketLoads").limit(5000).get()).docs
        .map((d) => ({id: d.id, ...d.data(), status: LOAD_STATUS[d.get("status") || 0]})),
  },
  complaints: {
    title: "Complaints",
    columns: [["id", "Id", 24], ["submittedAt", "Submitted", 24], ["reporterName", "Reporter"],
      ["targetName", "Against"], ["targetType", "Type"], ["reason", "Reason", 40],
      ["status", "Status"], ["adminNote", "Admin note", 30]],
    rows: async () => (await db.collection("complaints").limit(5000).get()).docs
        .map((d) => ({id: d.id, ...d.data(), submittedAt: iso(d.get("submittedAt"))})),
  },
  kredx: {
    title: "KredX applications",
    columns: [["id", "Id", 24], ["partyName", "Party", 26], ["invoiceAmount", "Invoice ₹"],
      ["requestedAmount", "Requested ₹"], ["approvedAmount", "Approved ₹"],
      ["status", "Status"], ["appliedDate", "Applied"], ["updatedAt", "Updated", 24]],
    rows: async () => (await db.collection("kredxApplications").limit(5000).get()).docs
        .map((d) => ({id: d.id, ...d.data(), status: KREDX_STATUS[d.get("status") || 0],
          updatedAt: iso(d.get("updatedAt"))})),
  },
  incidents: {
    title: "Incident register",
    columns: [["id", "Id", 22], ["title", "Title", 30], ["severity", "Severity"],
      ["status", "Status"], ["detectedAt", "Detected", 24], ["certInReportedAt", "CERT-In reported", 24],
      ["dpbReportedAt", "DPB reported", 24], ["usersInformedAt", "Users informed", 24],
      ["usersAffected", "Users affected"], ["actions", "Actions", 40]],
    rows: async () => (await db.collection("incidents").limit(5000).get()).docs
        .map((d) => isoAll({id: d.id, ...d.data()})),
  },
  requests: {
    title: "Data requests",
    columns: [["id", "Id", 22], ["type", "Type"], ["channel", "Channel"],
      ["requesterContact", "Requester", 26], ["status", "Status"], ["receivedAt", "Received", 24],
      ["dueAt", "Due", 24], ["completedAt", "Completed", 24], ["outcome", "Outcome", 30]],
    rows: async () => (await db.collection("dataRequests").limit(5000).get()).docs
        .map((d) => isoAll({id: d.id, ...d.data()})),
  },
  grievances: {
    title: "Grievances",
    columns: [["id", "Id", 22], ["subject", "Subject", 30], ["contact", "Contact", 24],
      ["status", "Status"], ["receivedAt", "Received", 24], ["acknowledgedAt", "Acknowledged", 24],
      ["resolvedAt", "Resolved", 24], ["response", "Response", 40]],
    rows: async () => (await db.collection("grievances").limit(5000).get()).docs
        .map((d) => isoAll({id: d.id, ...d.data()})),
  },
  audit: {
    title: "Audit log",
    perm: "audit.view",
    columns: [["at", "When", 24], ["action", "Action", 26], ["source", "Source"],
      ["by", "By", 26], ["details", "Details", 60]],
    rows: async () => (await db.collection("auditLog").orderBy("at", "desc").limit(5000).get())
        .docs.map((d) => ({at: iso(d.get("at")), action: d.get("action"),
          source: d.get("source") || "app", by: d.get("byEmail") || d.get("byUid") || "",
          details: JSON.stringify(d.get("details") || {})})),
  },
  payments: {
    title: "Payments recorded", perm: "payments.view",
    columns: [["at", "Date", 22], ["companyName", "Company", 28], ["uid", "Account id", 30],
      ["amount", "Amount ₹"], ["planName", "Plan"], ["method", "Method"],
      ["reference", "Reference"], ["note", "Note", 30], ["byEmail", "Recorded by", 26]],
    rows: async () => (await db.collection("adminPayments").limit(5000).get()).docs
        .map((d) => isoAll({...d.data()})),
  },
  verifications: {
    title: "Surepass verification results", perm: "verify.view",
    columns: [["checkedAt", "Checked", 22], ["typeName", "Check"], ["label", "Record", 26],
      ["uid", "Account id", 30], ["shown", "Number"], ["status", "Result"],
      ["alerts", "Alerts", 40], ["review", "Review", 30], ["source", "How"]],
    rows: async () => (await db.collection("verifications").limit(5000).get()).docs
        .map((d) => {
          const x = d.data();
          return {checkedAt: iso(x.checkedAt), typeName: x.typeName, label: x.label, uid: x.uid,
            shown: x.shown, status: x.status, alerts: (x.alerts || []).join("; "),
            review: x.review ? `${x.review.decision} by ${x.review.by}: ${x.review.note || ""}` : "",
            source: x.source};
        }),
  },
  trips: {
    title: "Trips (all companies, up to 5,000)", perm: "network.view",
    columns: [["uid", "Account id", 30], ["date", "Date"], ["partyName", "Party", 24],
      ["route", "Route", 30], ["vehicleNo", "Vehicle"], ["freightBilled", "Freight ₹"],
      ["paymentReceived", "Received ₹"], ["tripPhase", "Stage"]],
    rows: async () => (await db.collectionGroup("ledgers").limit(5000).get()).docs
        .filter((d) => d.ref.path.startsWith("users/"))
        .map((d) => {
          const x = d.data();
          return {uid: d.ref.path.split("/")[1], date: x.date || "", partyName: x.partyName || "",
            route: x.route || "", vehicleNo: x.vehicleNo || "", freightBilled: x.freightBilled || 0,
            paymentReceived: x.paymentReceived || 0, tripPhase: x.tripPhase || ""};
        }),
  },
};

function isoAll(x) {
  for (const [k, v] of Object.entries(x)) if (v && typeof v.toDate === "function") x[k] = iso(v);
  return x;
}

r.get("/", allow("reports.view"), (_req, res) => {
  res.json(Object.entries(REPORTS).map(([key, x]) => ({key, title: x.title})));
});

r.get("/:key", allow("reports.export"), async (req, res) => {
  const rep = REPORTS[req.params.key];
  if (!rep) throw bad("Unknown report.");
  if (rep.perm && !can(req.staff.role, rep.perm)) throw bad("Not available for your role.");
  const format = oneOf(req.query.format, ["csv", "xlsx"], "csv");
  const rows = await rep.rows(req);
  await audit(req, "report_downloaded", {report: req.params.key, format, rows: rows.length});
  await send(res, req.params.key,
      rep.columns.map(([key, label, width]) => ({key, label, width})), rows, format);
});

module.exports = r;
