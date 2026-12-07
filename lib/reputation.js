// Shared driver reputation (driverReputation/{key}) — what other companies
// see when they look a driver up. Same key as the app
// (FirebaseService._reputationKey): SHA-256 of the last 10 phone digits or
// of the cleaned licence number. Status and score only; no name or numbers.
const crypto = require("crypto");
const {db, FieldValue} = require("./firebase");

function repKey(raw) {
  const cleaned = String(raw || "").replace(/[\s-]/g, "").toUpperCase();
  if (!cleaned) return "";
  const isPhone = /^\+?[0-9]{10,}$/.test(cleaned);
  const digits = cleaned.replace(/[^0-9]/g, "");
  const normal = isPhone ? digits.slice(-10) : cleaned;
  return crypto.createHash("sha256").update(normal, "utf8").digest("hex");
}

async function syncReputation(driver) {
  const d = driver || {};
  const rep = {isBlacklisted: d.isBlacklisted === true, trustPoints: d.trustPoints ?? 100,
    violationsCount: Array.isArray(d.violations) ? d.violations.length : 0,
    isVerifiedBadge: d.isVerifiedBadge === true, updatedAt: FieldValue.serverTimestamp()};
  const keys = [d.phone ? repKey(d.phone) : "", d.dlNum ? repKey(d.dlNum) : ""].filter(Boolean);
  for (const k of keys) await db.collection("driverReputation").doc(k).set(rep);
  return keys.length;
}

module.exports = {repKey, syncReputation};
