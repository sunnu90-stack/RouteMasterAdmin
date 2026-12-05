// Everything the dashboard can switch on/off in the app.
// MUST match RemoteControl.features in the app
// (lib/src/remote_control.dart). See docs/APP_CONTROL_CONTRACT.md.
const FEATURES = [
  {key: "findLoad", name: "Find Load", group: "Tabs"},
  {key: "postLoad", name: "Dispatch / Post Load", group: "Tabs"},
  {key: "khata", name: "Khata", group: "Tabs"},
  {key: "fleet", name: "Fleet", group: "Tabs"},
  {key: "drivers", name: "Drivers", group: "Tabs"},
  {key: "green", name: "Green Impact", group: "Tabs"},
  {key: "aiAssistant", name: "AI Control Tower", group: "Tools"},
  {key: "tallyExport", name: "Tally Export", group: "Tools"},
  {key: "bankImport", name: "Bank Statement Import", group: "Tools"},
  {key: "liveTracking", name: "Live Tracking", group: "Tools"},
  {key: "notifications", name: "Notifications Inbox", group: "Tools"},
  {key: "kredx", name: "KredX Invoice Finance", group: "Money"},
  {key: "subscriptions", name: "Plans & Subscription", group: "Money"},
];

const FEATURE_KEYS = FEATURES.map((f) => f.key);

const TIERS = ["Free", "Pro", "Business", "Enterprise"];

const KREDX_STATUS = ["Draft", "Submitted", "Under review", "Approved",
  "Disbursed", "Rejected"];

const LOAD_STATUS = ["Open", "Booked", "In transit", "Delivered", "Cancelled"];

module.exports = {FEATURES, FEATURE_KEYS, TIERS, KREDX_STATUS, LOAD_STATUS};
