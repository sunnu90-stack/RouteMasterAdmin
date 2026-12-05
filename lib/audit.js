// Every change made from the console is recorded in `auditLog`
// (the same collection the app and Cloud Functions use; kept 3 years).
const {db, FieldValue} = require("./firebase");

async function audit(req, action, details = {}) {
  try {
    await db.collection("auditLog").add({
      action,
      source: "admin-console",
      byUid: req.staff ? req.staff.uid : "system",
      byEmail: req.staff ? req.staff.email : "",
      byRole: req.staff ? req.staff.role : "",
      details,
      ip: (req.get("x-forwarded-for") || req.ip || "").split(",")[0].trim(),
      at: FieldValue.serverTimestamp(),
    });
  } catch (e) {
    console.error("audit write failed", action, e.message);
  }
}

module.exports = {audit};
