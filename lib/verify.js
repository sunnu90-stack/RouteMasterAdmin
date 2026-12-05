// The dashboard's Surepass engine. The key comes from the SUREPASS_TOKEN
// secret (Cloud Run: --set-secrets=SUREPASS_TOKEN=SUREPASS_TOKEN:latest).
const {db, FieldValue} = require("./firebase");
const {createVerifier} = require("./surepass");

const verifier = createVerifier({db, FieldValue,
  getToken: () => process.env.SUREPASS_TOKEN});

module.exports = {verifier};
