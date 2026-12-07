// Every /api call must carry a Firebase ID token of an active staff member.
// Staff live in Firestore `staff/{uid}` (server-only; the app can't read it).
const {admin, db} = require("./firebase");
const {can, permissionsFor, ROLES} = require("./roles");
const {HttpError, forbidden} = require("./http");
const mailer = require("./mailer");

// Staff must sign in again this many hours after signing in.
const SESSION_HOURS = 6;

async function requireStaff(req, _res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return next(new HttpError(401, "Please sign in."));
  let decoded;
  try {
    decoded = await admin.auth().verifyIdToken(token, true);
  } catch (e) {
    return next(relogin("Your session has expired. Please sign in again."));
  }
  const authTime = Number(decoded.auth_time) || 0;
  if (!authTime || Date.now() - authTime * 1000 > SESSION_HOURS * 3600e3) {
    return next(relogin(`For safety you're signed out every ${SESSION_HOURS} hours. Please sign in again.`));
  }
  const snap = await db.collection("staff").doc(decoded.uid).get();
  const s = snap.exists ? snap.data() : null;
  if (!s || s.active === false || !ROLES.includes(s.role)) {
    return next(forbidden("This account doesn't have access to the RouteMaster Admin console."));
  }
  req.staff = {
    uid: decoded.uid,
    email: decoded.email || s.email || "",
    name: s.name || decoded.email || "",
    role: s.role,
    permissions: permissionsFor(s.role),
  };
  req.authTime = authTime;
  next();
}

function relogin(msg) {
  const e = new HttpError(401, msg);
  e.extra = {relogin: true};
  return e;
}

// Has this sign-in been confirmed with the emailed code?
async function sessionState(req) {
  const expiresAtMs = req.authTime * 1000 + SESSION_HOURS * 3600e3;
  if (!mailer.configured()) return {verified: true, expiresAtMs};
  const s = await db.collection("staffSessions").doc(req.staff.uid).get();
  const ok = s.exists && s.get("authTime") === req.authTime && s.get("expiresAtMs") > Date.now();
  return {verified: ok, expiresAtMs};
}

// Blocks every console call until the emailed code is entered
// (skipped, with a warning on screen, while email isn't set up).
async function requireCode(req, _res, next) {
  try {
    const st = await sessionState(req);
    if (st.verified) return next();
    const e = new HttpError(401, "Enter the sign-in code we emailed you.");
    e.extra = {needCode: true};
    next(e);
  } catch (err) {
    next(err);
  }
}

// Route guard: allow(...permissions) — any one is enough.
function allow(...permissions) {
  return (req, _res, next) => {
    if (permissions.some((p) => can(req.staff.role, p))) return next();
    next(forbidden());
  };
}

module.exports = {requireStaff, requireCode, allow, sessionState, SESSION_HOURS};
