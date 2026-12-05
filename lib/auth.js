// Every /api call must carry a Firebase ID token of an active staff member.
// Staff live in Firestore `staff/{uid}` (server-only; the app can't read it).
const {admin, db} = require("./firebase");
const {can, permissionsFor, ROLES} = require("./roles");
const {HttpError, forbidden} = require("./http");

async function requireStaff(req, _res, next) {
  const header = req.get("authorization") || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return next(new HttpError(401, "Please sign in."));
  let decoded;
  try {
    decoded = await admin.auth().verifyIdToken(token, true);
  } catch (e) {
    return next(new HttpError(401, "Your session has expired. Please sign in again."));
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
  next();
}

// Route guard: allow(...permissions) — any one is enough.
function allow(...permissions) {
  return (req, _res, next) => {
    if (permissions.some((p) => can(req.staff.role, p))) return next();
    next(forbidden());
  };
}

module.exports = {requireStaff, allow};
