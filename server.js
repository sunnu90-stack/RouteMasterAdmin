// RouteMaster Admin API (NavGati internal console)
// Runs on Cloud Run (asia-south1). The web console (public/) is served by
// Firebase Hosting, which forwards /api/** here.
const express = require("express");
const helmet = require("helmet");
const compression = require("compression");
const morgan = require("morgan");
const {requireStaff, requireCode} = require("./lib/auth");
const {HttpError} = require("./lib/http");

const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");
app.use(helmet({contentSecurityPolicy: false}));
app.use(compression());
// Promo pictures are sent as base64 (up to 3 MB → ~4 MB of text).
app.use("/api/broadcasts/media", express.json({limit: "5mb"}));
app.use(express.json({limit: "200kb"}));
app.use(morgan(":method :url :status :response-time ms"));

// Direct calls from other web addresses (normally not needed: Hosting
// forwards /api on the same address).
const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",").map((s) => s.trim()).filter(Boolean);
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (origin && allowed.includes(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Vary", "Origin");
    res.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE");
    if (req.method === "OPTIONS") return res.sendStatus(204);
  }
  next();
});

app.get(["/healthz", "/health"], (_req, res) => res.json({ok: true}));

// Scheduled-broadcast timer (Cloud Tasks). Not a staff sign-in: the call
// must carry a token signed by this service's own account (lib/tasks.js).
app.use("/api/tasks", require("./routes/broadcasts").timer);

const api = express.Router();
api.use(requireStaff);
api.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
api.use("/signin", require("./routes/signin"));
api.use(requireCode);
api.use("/", require("./routes/session"));
api.use("/dashboard", require("./routes/dashboard"));
api.use("/control", require("./routes/control"));
api.use("/broadcasts", require("./routes/broadcasts"));
api.use("/users", require("./routes/users"));
api.use("/ops", require("./routes/operations"));
api.use("/fleet", require("./routes/fleet"));
api.use("/ai", require("./routes/ai"));
api.use("/compliance", require("./routes/compliance"));
api.use("/reports", require("./routes/reports"));
api.use("/staff", require("./routes/staff"));
api.use("/network", require("./routes/network"));
api.use("/payments", require("./routes/payments"));
api.use("/verify", require("./routes/verify"));
api.use("/health", require("./routes/health"));
api.use("/notes", require("./routes/notes"));
api.use("/safety", require("./routes/safety"));
api.use("/insights", require("./routes/insights"));
api.use("/market", require("./routes/market"));
api.use("/i18n", require("./routes/i18n"));
app.use("/api", api);

app.use((_req, _res, next) => next(new HttpError(404, "Not found")));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err.status || 500;
  if (status >= 500) console.error(req.method, req.originalUrl, err);
  res.status(status).json({
    error: status >= 500 ? "Something went wrong. Please try again." : err.message,
    ...(status < 500 && err.extra ? err.extra : {}),
  });
});

const port = Number(process.env.PORT) || 8080;
if (require.main === module) {
  app.listen(port, () => console.log(`RouteMaster Admin API on :${port}`));
}

module.exports = app;
