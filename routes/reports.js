// Downloads (CSV or Excel) for management and audits.
const express = require("express");
const {db} = require("../lib/firebase");
const {allow} = require("../lib/auth");
const {audit} = require("../lib/audit");
const {can} = require("../lib/roles");
const {profileView} = require("../lib/mask");
const {iso, oneOf, bad} = require("../lib/http");
const {send} = require("../lib/export");
const {TIERS, KREDX_STATUS, LOAD_STATUS, TRIP_PHASES} = require("../lib/catalog");

// Hours between two ISO times ("" if either is missing).
const hrs = (a, b) => {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isNaN(x) || Number.isNaN(y) || y < x ? "" : Math.round((y - x) / 36e5 * 10) / 10;
};
const stageName = (k) => (TRIP_PHASES.find((p) => p.key === (k || "")) || {name: k}).name;
const local = (s) => { const t = Date.parse(s); return Number.isNaN(t) ? "" : new Date(t + 5.5 * 3600e3).toISOString().slice(0, 16).replace("T", " "); };
const ExcelJS = require("exceljs");
const {planDate} = require("../lib/dates");

const r = express.Router();

const REPORTS = {
  users: {
    title: "Companies",
    columns: [["uid", "Account id", 30], ["companyName", "Company", 28], ["phone", "Phone"],
      ["email", "Email", 26], ["gstin", "GSTIN"], ["tier", "Plan"], ["expiryDate", "Plan expiry"],
      ["updatedAt", "Last update", 24], ["appVersion", "App version"], ["lastSeen", "Last seen"]],
    rows: async (req) => {
      const pii = can(req.staff.role, "users.pii");
      const snap = await db.collection("users").limit(5000).get();
      return snap.docs.map((d) => {
        const u = d.data();
        const sub = u.subscription || {};
        return {uid: d.id, ...profileView(u, pii), tier: TIERS[sub.tier] || TIERS[0],
          expiryDate: planDate(sub.expiryDate), updatedAt: iso(u.updatedAt),
          appVersion: (u.appInfo || {}).version || "", lastSeen: (u.appInfo || {}).lastSeenDay || ""};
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
  intransit: {
    title: "Loaded or in transit now", perm: "network.view",
    columns: [["uid", "Account id", 30], ["vehicleNo", "Vehicle"], ["driverName", "Driver", 20], ["route", "Route", 30],
      ["stage", "Stage"], ["since", "In this stage since (IST)", 20], ["eta", "ETA (IST)", 18], ["overdue", "Past ETA"]],
    rows: async () => (await db.collectionGroup("ledgers").where("isInTransit", "==", true).limit(3000).get()).docs
        .filter((d) => d.ref.path.startsWith("users/"))
        .map((d) => {
          const x = d.data();
          const st = x.tripPhase || "dispatched";
          const t = x.phaseTimes || {};
          const eta = Date.parse(x.estimatedArrival || "");
          return {uid: d.ref.path.split("/")[1], vehicleNo: x.vehicleNo || "", driverName: x.driverName || "",
            route: x.route || "", stage: stageName(st), since: local(t[st] || (st === "dispatched" ? x.dispatchedAt : "")),
            eta: local(x.estimatedArrival), overdue: !Number.isNaN(eta) && eta < Date.now() ? "Yes" : ""};
        }),
  },
  trip_timing: {
    title: "Trip timing (dispatch → delivered)", perm: "network.view",
    columns: [["uid", "Account id", 30], ["date", "Trip date"], ["vehicleNo", "Vehicle"], ["driverName", "Driver", 20],
      ["route", "Route", 30], ["stage", "Current stage"], ["dispatched", "Dispatched (IST)", 18], ["loaded", "Loaded (IST)", 18],
      ["enRoute", "En route (IST)", 18], ["unloaded", "Unloaded (IST)", 18], ["delivered", "Delivered (IST)", 18],
      ["hDispatchToLoaded", "Hours: dispatch → loaded", 14], ["hLoadedToUnloaded", "Hours: loaded → unloaded", 14],
      ["hUnloadedToDelivered", "Hours: unloaded → delivered", 14], ["hTotal", "Hours: dispatch → delivered", 14]],
    rows: async () => (await db.collectionGroup("ledgers").limit(5000).get()).docs
        .filter((d) => d.ref.path.startsWith("users/"))
        .map((d) => ({d, x: d.data()}))
        .filter(({x}) => x.phaseTimes && Object.keys(x.phaseTimes).length)
        .map(({d, x}) => {
          const t = x.phaseTimes;
          const dis = t.dispatched || x.dispatchedAt || "";
          return {uid: d.ref.path.split("/")[1], date: x.date || "", vehicleNo: x.vehicleNo || "",
            driverName: x.driverName || "", route: x.route || "", stage: stageName(x.tripPhase || ""),
            dispatched: local(dis), loaded: local(t.loading_docs_uploaded), enRoute: local(t.en_route),
            unloaded: local(t.unloading_docs_uploaded), delivered: local(t.completed),
            hDispatchToLoaded: hrs(dis, t.loading_docs_uploaded),
            hLoadedToUnloaded: hrs(t.loading_docs_uploaded, t.unloading_docs_uploaded),
            hUnloadedToDelivered: hrs(t.unloading_docs_uploaded, t.completed), hTotal: hrs(dis, t.completed)};
        }),
  },
  upgrades: {
    title: "Upgrade requests", perm: "payments.view",
    columns: [["createdAt", "Requested", 22], ["companyName", "Company", 28], ["uid", "Account id", 30],
      ["from", "From"], ["to", "To"], ["amount", "Amount ₹"], ["promoCode", "Code"], ["status", "Status"],
      ["decidedBy", "Decided by", 26]],
    rows: async () => (await db.collection("upgradeRequests").limit(5000).get()).docs.map((d) => {
      const x = d.data();
      return {createdAt: iso(x.createdAt), companyName: x.companyName || "", uid: x.uid, from: TIERS[x.currentTier] || "",
        to: TIERS[x.requestedTier] || "", amount: x.amount || 0, promoCode: x.promoCode || "", status: x.status,
        decidedBy: (x.decision || {}).by || ""};
    }),
  },
  fraud: {
    title: "Fraud & duplicate alerts", perm: "safety.view",
    columns: [["lastAt", "Last seen", 22], ["kind", "Kind"], ["severity", "Severity"], ["title", "Alert", 40],
      ["detail", "Detail", 50], ["count", "Times"], ["status", "Status"]],
    rows: async () => (await db.collection("fraudAlerts").limit(5000).get()).docs.map((d) => {
      const x = d.data();
      return {lastAt: iso(x.lastAt || x.createdAt), kind: x.kind, severity: x.severity, title: x.title,
        detail: x.detail, count: x.count || 1, status: x.status};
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

// One Excel file with everything management needs (on demand only — no
// scheduler). The slide deck version will be designed later.
r.get("/consolidated/xlsx", allow("reports.export"), async (req, res) => {
  const wb = new ExcelJS.Workbook();
  wb.creator = "RouteMaster Admin";
  wb.created = new Date();
  const {revenue} = require("./payments");
  const rev = await revenue();
  const cnt = async (q) => { try { return (await q.count().get()).data().count; } catch (e) { return ""; } };
  const summary = [
    ["Report generated", new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC"],
    ["Generated by", req.staff.email],
    ["Companies", await cnt(db.collection("users"))],
    ["Paying accounts", rev.paying],
    ["Est. monthly revenue (₹)", rev.total],
    ...rev.tiers.map((t) => [`Accounts on ${t.name}`, t.accounts]),
    ["Trips recorded", await cnt(db.collectionGroup("ledgers"))],
    ["Vehicles loaded / in transit now", await cnt(db.collectionGroup("ledgers").where("isInTransit", "==", true))],
    ["Vehicles", await cnt(db.collectionGroup("fleet"))],
    ["Drivers", await cnt(db.collectionGroup("drivers"))],
    ["Open loads", await cnt(db.collection("marketLoads").where("status", "==", 0))],
    ["Complaints pending", await cnt(db.collection("complaints").where("status", "==", "pending"))],
    ["Upgrade requests pending", await cnt(db.collection("upgradeRequests").where("status", "==", "pending"))],
    ["Document checks to review", await cnt(db.collection("verifications").where("needsReview", "==", true))],
    ["Fraud alerts open", await cnt(db.collection("fraudAlerts").where("status", "==", "open"))],
    ["Open DPDP data requests", await cnt(db.collection("dataRequests").where("status", "in", ["received", "in_progress"]))],
    ["Open grievances", await cnt(db.collection("grievances").where("status", "in", ["received", "acknowledged"]))],
  ];
  const ws = wb.addWorksheet("Summary");
  ws.columns = [{header: "Measure", key: "k", width: 34}, {header: "Value", key: "v", width: 28}];
  ws.getRow(1).font = {bold: true};
  summary.forEach(([k, v]) => ws.addRow({k, v}));
  const rs = wb.addWorksheet("Revenue");
  rs.columns = [{header: "Item", key: "name", width: 26}, {header: "Accounts", key: "accounts", width: 12},
    {header: "₹ / month", key: "price", width: 12}, {header: "Total ₹", key: "total", width: 14}];
  rs.getRow(1).font = {bold: true};
  rev.tiers.forEach((t) => rs.addRow({...t, total: t.accounts * t.price}));
  rev.addOnSales.forEach((a) => rs.addRow({...a, total: a.accounts * a.price}));
  const sheets = ["users", "payments", "upgrades", "trips", "intransit", "trip_timing", "loads", "complaints", "kredx",
    "verifications", "fraud", "incidents", "requests", "grievances"];
  for (const key of sheets) {
    const rep = REPORTS[key];
    if (!rep || (rep.perm && !can(req.staff.role, rep.perm))) continue;
    const rows = await rep.rows(req).catch(() => []);
    const sh = wb.addWorksheet(rep.title.replace(/[*?:\\/[\]]/g, "-").slice(0, 31));
    sh.columns = rep.columns.map(([k, label, width]) => ({header: label, key: k, width: width || 18}));
    sh.getRow(1).font = {bold: true};
    rows.forEach((row) => sh.addRow(row));
  }
  await audit(req, "report_downloaded", {report: "consolidated", format: "xlsx"});
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="navgati-consolidated-${stamp}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
});

r.get("/consolidated/pptx", allow("reports.export"), (_req, _res) => {
  throw bad("The slide deck version is still being designed.");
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
