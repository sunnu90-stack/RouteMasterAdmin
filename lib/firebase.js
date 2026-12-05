// Firebase Admin SDK. On Cloud Run it uses the service's own account
// (no key file). On your PC run `gcloud auth application-default login`.
const {initializeApp, getApps} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
const {getFirestore, FieldValue, Timestamp} = require("firebase-admin/firestore");
const {getMessaging} = require("firebase-admin/messaging");

if (!getApps().length) {
  initializeApp({projectId: process.env.GOOGLE_CLOUD_PROJECT || "liquid-logistics"});
}

const db = getFirestore();
db.settings({ignoreUndefinedProperties: true});

// Small wrapper so routes can call admin.auth() / admin.messaging().
const admin = {auth: () => getAuth(), messaging: () => getMessaging()};

module.exports = {admin, db, FieldValue, Timestamp};
