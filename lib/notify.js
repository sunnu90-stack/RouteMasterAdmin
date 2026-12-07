// Tell specific companies something: an in-app message (the app's
// Notifications screen reads users/{uid}/notifications) plus a push to the
// phones the app registered in users/{uid}.fcmTokens.
const {admin, db, FieldValue} = require("./firebase");

// rich (optional): {design, media, action, broadcastId} from the console's
// broadcast designer. The inbox card shows the design; the push carries the
// picture and where a tap should open (action / loadId / url).
function pushData(type, data, rich) {
  const a = (rich && rich.action) || {};
  const flat = {type, ...data, ...(rich && rich.broadcastId ? {broadcastId: rich.broadcastId} : {}),
    ...(a.kind ? {action: a.kind} : {}), ...(a.loadId ? {loadId: a.loadId} : {}), ...(a.url ? {url: a.url} : {})};
  return Object.fromEntries(Object.entries(flat).filter(([, v]) => v !== undefined && v !== null && typeof v !== "object")
      .map(([k, v]) => [k, String(v)]));
}

async function notifyUsers(uids, {title, body, type = "admin", data = {}, rich = null}) {
  const list = [...new Set(uids.filter((u) => /^[A-Za-z0-9_-]{6,128}$/.test(u)))];
  let messages = 0;
  for (let i = 0; i < list.length; i += 400) {
    const batch = db.batch();
    for (const uid of list.slice(i, i + 400)) {
      batch.set(db.collection("users").doc(uid).collection("notifications").doc(), {
        type, title, body, message: body ? `${title}: ${body}` : title, ...data,
        ...(rich ? {design: rich.design || null, media: rich.media || null, action: rich.action || null,
          broadcastId: rich.broadcastId || null} : {}),
        timestamp: FieldValue.serverTimestamp(), isRead: false,
      });
      messages++;
    }
    await batch.commit();
  }
  // Push to every registered phone (max 500 per send).
  let pushed = 0;
  let failed = 0;
  const owners = new Map();
  for (let i = 0; i < list.length; i += 300) {
    const snaps = await db.getAll(...list.slice(i, i + 300).map((u) => db.collection("users").doc(u)));
    for (const s of snaps) {
      const t = s.exists ? s.get("fcmTokens") : null;
      if (Array.isArray(t)) t.filter((x) => typeof x === "string" && x.length > 20).forEach((x) => owners.set(x, s.id));
    }
  }
  const tokens = [...owners.keys()];
  for (let i = 0; i < tokens.length; i += 500) {
    const chunk = tokens.slice(i, i + 500);
    try {
      const r = await admin.messaging().sendEachForMulticast({tokens: chunk,
        notification: {title, body: body || "", ...(rich && rich.media && rich.media.url ? {imageUrl: rich.media.url} : {})},
        data: pushData(type, data, rich),
        android: {priority: "high"}});
      pushed += r.successCount;
      failed += r.failureCount;
      // Forget phones that no longer exist.
      const dead = r.responses.map((x, j) => (!x.success && x.error &&
        /registration-token-not-registered|invalid-registration-token/.test(x.error.code || "")) ? chunk[j] : null).filter(Boolean);
      for (const tk of dead) {
        await db.collection("users").doc(owners.get(tk)).update({fcmTokens: FieldValue.arrayRemove(tk)}).catch(() => {});
      }
    } catch (e) {
      failed += chunk.length;
    }
  }
  return {companies: list.length, messages, phones: tokens.length, pushed, failed};
}

module.exports = {notifyUsers, pushData};
