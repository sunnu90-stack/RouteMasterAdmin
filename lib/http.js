// Small helpers for clean API errors.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const bad = (msg) => new HttpError(400, msg);
const notFound = (msg = "Not found") => new HttpError(404, msg);
const forbidden = (msg = "You don't have permission for this.") =>
  new HttpError(403, msg);

// Read a string field, trimmed and length-limited.
function str(v, max = 500) {
  if (v === undefined || v === null) return "";
  return String(v).trim().slice(0, max);
}

function bool(v) {
  return v === true || v === "true";
}

function int(v, {min = -Infinity, max = Infinity, def = 0} = {}) {
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function oneOf(v, list, def) {
  return list.includes(v) ? v : def;
}

// Firestore Timestamp / Date / string → ISO string (or "").
function iso(v) {
  if (!v) return "";
  if (typeof v.toDate === "function") return v.toDate().toISOString();
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

module.exports = {HttpError, bad, notFound, forbidden, str, bool, int, oneOf, iso};
