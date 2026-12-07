// One-off timers for scheduled broadcasts (Google Cloud Tasks).
// Each scheduled broadcast gets ONE task that calls this console back at
// the chosen minute (POST /api/tasks/fire-broadcast, signed with this
// service's own account). Nothing repeats; no scheduler job.
// Setup (once): see README "Scheduled broadcasts".
const {GoogleAuth, OAuth2Client} = require("google-auth-library");

const PROJECT = process.env.GOOGLE_CLOUD_PROJECT || "liquid-logistics";
const REGION = process.env.TASKS_REGION || "asia-south1";
const QUEUE = process.env.TASKS_QUEUE || "navgati-broadcasts";
const SERVICE_ACCOUNT = process.env.TASKS_SERVICE_ACCOUNT ||
  `routemaster-admin@${PROJECT}.iam.gserviceaccount.com`;
// Cloud Run address of this API (tasks call it directly, not via Hosting).
const API_URL = (process.env.PUBLIC_API_URL ||
  "https://routemaster-admin-api-318775788354.asia-south1.run.app").replace(/\/$/, "");
const FIRE_PATH = "/api/tasks/fire-broadcast";
const QUEUE_PATH = `projects/${PROJECT}/locations/${REGION}/queues/${QUEUE}`;

let auth = null;
async function client() {
  if (!auth) auth = new GoogleAuth({scopes: ["https://www.googleapis.com/auth/cloud-platform"]});
  return auth.getClient();
}

const taskName = (id, version) => `${QUEUE_PATH}/tasks/${id}-v${version}`;

/** Creates the timer. Returns the task name. */
async function schedule(id, version, whenMs) {
  if (typeof global.__testTasksHook === "function") return global.__testTasksHook("create", {id, version, whenMs});
  const c = await client();
  const name = taskName(id, version);
  const body = Buffer.from(JSON.stringify({id, version})).toString("base64");
  await c.request({url: `https://cloudtasks.googleapis.com/v2/${QUEUE_PATH}/tasks`, method: "POST", data: {task: {
    name, scheduleTime: new Date(whenMs).toISOString(),
    httpRequest: {httpMethod: "POST", url: API_URL + FIRE_PATH, headers: {"Content-Type": "application/json"}, body,
      oidcToken: {serviceAccountEmail: SERVICE_ACCOUNT, audience: API_URL + FIRE_PATH}},
  }}});
  return name;
}

/** Removes an old timer. A missing one is fine (the version check also guards). */
async function cancel(name) {
  if (!name) return;
  if (typeof global.__testTasksHook === "function") return global.__testTasksHook("delete", {name});
  try {
    const c = await client();
    await c.request({url: `https://cloudtasks.googleapis.com/v2/${name}`, method: "DELETE"});
  } catch (e) {
    if (!/404|NOT_FOUND/.test(String(e.message || e))) throw e;
  }
}

/** True when the request really comes from our Cloud Tasks timer. */
const oauth = new OAuth2Client();
async function verifyCaller(req) {
  if (typeof global.__testOidcHook === "function") return global.__testOidcHook(req);
  const m = String(req.headers.authorization || "").match(/^Bearer (.+)$/);
  if (!m) return false;
  try {
    const t = await oauth.verifyIdToken({idToken: m[1], audience: API_URL + FIRE_PATH});
    const p = t.getPayload() || {};
    return p.email === SERVICE_ACCOUNT && p.email_verified !== false;
  } catch (e) {
    return false;
  }
}

module.exports = {schedule, cancel, verifyCaller, SERVICE_ACCOUNT, QUEUE, REGION};
