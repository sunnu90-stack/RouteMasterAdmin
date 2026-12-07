// Plan dates come in two shapes: the console writes "2027-03-31", older app
// versions wrote "31/3/2027". Always read with planDate().
function planDate(v) {
  const s = String(v || "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return "";
}

// Days from today (India time) to an ISO date; null if none.
function daysUntil(iso) {
  if (!iso) return null;
  const end = Date.parse(iso + "T23:59:59+05:30");
  return Number.isNaN(end) ? null : Math.floor((end - Date.now()) / 864e5);
}

// Today + n days as "yyyy-mm-dd" (India time).
function plusDays(n, from) {
  const base = from ? Date.parse(from + "T12:00:00+05:30") : Date.now() + 5.5 * 3600e3;
  return new Date(base + n * 864e5).toISOString().slice(0, 10);
}

module.exports = {planDate, daysUntil, plusDays};
