// `npm run check`: loads every route so typos show up before deploying.
const fs = require("fs");
const path = require("path");
for (const dir of ["lib", "routes"]) {
  for (const f of fs.readdirSync(path.join(__dirname, "..", dir))) {
    if (f.endsWith(".js")) require(path.join(__dirname, "..", dir, f));
  }
}
console.log("All server files load.");
process.exit(0);
