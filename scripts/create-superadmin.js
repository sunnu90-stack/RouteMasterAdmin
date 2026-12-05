// One-time: make the first super admin.
//   1. gcloud auth application-default login
//   2. npm run create-superadmin -- you@example.com "Your Name"
// The email must already exist in Firebase → Authentication → Users
// (Email/Password). After this, add everyone else from the console's
// Staff page.
const {admin, db, FieldValue} = require("../lib/firebase");

(async () => {
  const [email, ...nameParts] = process.argv.slice(2);
  if (!email) {
    console.log('Usage: npm run create-superadmin -- you@example.com "Your Name"');
    process.exit(1);
  }
  const user = await admin.auth().getUserByEmail(email.toLowerCase());
  await db.collection("staff").doc(user.uid).set({
    email: user.email, name: nameParts.join(" ") || user.displayName || "",
    role: "superadmin", active: true,
    createdAt: FieldValue.serverTimestamp(), createdBy: "create-superadmin script",
  }, {merge: true});
  console.log(`Done: ${user.email} (${user.uid}) is now a super admin.`);
  process.exit(0);
})().catch((e) => {
  console.error("Failed:", e.message);
  process.exit(1);
});
