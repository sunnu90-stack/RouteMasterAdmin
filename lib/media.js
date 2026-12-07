// Promo pictures (JPG, PNG, WebP, GIF) stored in Firebase Storage under
// promos/. Phones load them through a Firebase download link.
const crypto = require("crypto");
const {getStorage} = require("firebase-admin/storage");
const {bad} = require("./http");

const BUCKET = process.env.STORAGE_BUCKET || "liquid-logistics.firebasestorage.app";
const LIMITS = {image: 1024 * 1024, gif: 3 * 1024 * 1024};

// The file's first bytes decide its real type (not its name).
function sniff(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return {ext: "jpg", type: "image/jpeg", kind: "image"};
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return {ext: "png", type: "image/png", kind: "image"};
  if (buf.length > 12 && buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return {ext: "webp", type: "image/webp", kind: "image"};
  if (buf.length > 6 && /^GIF8[79]a$/.test(buf.subarray(0, 6).toString())) return {ext: "gif", type: "image/gif", kind: "gif"};
  return null;
}

async function savePromo(b64) {
  const clean = String(b64 || "").replace(/^data:[^;]+;base64,/, "");
  if (!/^[A-Za-z0-9+/=\s]+$/.test(clean)) throw bad("That file couldn't be read.");
  const buf = Buffer.from(clean, "base64");
  const t = sniff(buf);
  if (!t) throw bad("Only JPG, PNG, WebP or GIF pictures can be used.");
  if (buf.length > LIMITS[t.kind]) {
    throw bad(t.kind === "gif" ? "GIFs can be up to 3 MB." : "Pictures can be up to 1 MB.");
  }
  const id = crypto.randomBytes(10).toString("hex");
  const path = `promos/${id}.${t.ext}`;
  const token = crypto.randomUUID();
  if (typeof global.__testStorageHook === "function") {
    await global.__testStorageHook(path, buf, t.type);
  } else {
    await getStorage().bucket(BUCKET).file(path).save(buf, {resumable: false, contentType: t.type,
      metadata: {cacheControl: "public, max-age=31536000", metadata: {firebaseStorageDownloadTokens: token}}});
  }
  const url = `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
  return {url, path, kind: t.kind, type: t.type, bytes: buf.length};
}

const isOurUrl = (u) => typeof u === "string" &&
  u.startsWith(`https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/promos%2F`) && u.length < 400;

module.exports = {savePromo, isOurUrl, BUCKET};
