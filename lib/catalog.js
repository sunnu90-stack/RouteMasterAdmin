// Everything the dashboard can switch on/off in the app, plus the app's
// own lists (plans, statuses). These MUST match the app:
//   features      → RemoteControl.features (lib/src/remote_control.dart)
//   TIERS         → enum SubscriptionTier (lib/src/enums.dart)
//   LOAD_STATUS   → enum BidStatus (used by MarketLoad.status)
//   KREDX_STATUS  → enum KredXStatus
//   USER_ROLES    → enum UserRole (users/{uid}.role)
//   ADD_ONS       → kAlaCarteFeatures (lib/src/models.dart)
// See docs/APP_CONTROL_CONTRACT.md.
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
// ₹ per month, as shown on the app's Plans screen.
const TIER_PRICES = [0, 799, 4999, 9999];

// À-la-carte add-ons sold on top of any plan (₹ per month).
const ADD_ONS = [
  {id: "pdf_export", name: "PDF export", price: 199},
  {id: "live_gps", name: "Live GPS", price: 299},
  {id: "kredx", name: "KredX invoice finance", price: 999},
  {id: "route_calc", name: "Route calculator", price: 149},
  {id: "priority_support", name: "Priority support", price: 149},
  {id: "branding", name: "Own branding", price: 249},
];
const ADD_ON_IDS = ADD_ONS.map((a) => a.id);
const EXTRA_USER_PRICE = 149; // per extra sub-user
const EXTRA_VEHICLE_BLOCK_PRICE = 99; // per +10 vehicles

const KREDX_STATUS = ["Draft", "Submitted", "Under review", "Approved",
  "Disbursed", "Rejected"];

const LOAD_STATUS = ["Open", "Booked", "In transit", "Delivered", "Cancelled"];

const USER_ROLES = ["Visitor", "Verified", "Owner", "Driver", "Admin", "Developer"];

// TripLedger.tripPhase ("" = just created).
const TRIP_PHASES = [
  {key: "", name: "Created"},
  {key: "dispatched", name: "Dispatched"},
  {key: "loading_docs_uploaded", name: "Docs at loading"},
  {key: "en_route", name: "En route"},
  {key: "unloading_docs_uploaded", name: "Docs at unloading"},
  {key: "completed", name: "Completed"},
];
const TRIP_PHASE_KEYS = TRIP_PHASES.map((p) => p.key);

const BROADCAST_AUDIENCES = [
  {key: "all_users", name: "Everyone"},
  {key: "paid_tier", name: "Paid plans only"},
];
const BROADCAST_TYPES = ["info", "promo", "warning", "update"];

const PAYMENT_METHODS = ["UPI", "Bank transfer", "Cash", "Cheque", "Card"];

// Monthly revenue for one subscription object (users/{uid}.subscription).
function monthlyValue(sub) {
  const s = sub || {};
  let v = TIER_PRICES[s.tier] || 0;
  for (const id of Array.isArray(s.addOns) ? s.addOns : []) {
    const a = ADD_ONS.find((x) => x.id === id);
    if (a) v += a.price;
  }
  v += (Number(s.extraUsers) || 0) * EXTRA_USER_PRICE;
  v += (Number(s.extraVehicleBlocks) || 0) * EXTRA_VEHICLE_BLOCK_PRICE;
  return v;
}

module.exports = {
  FEATURES, FEATURE_KEYS, TIERS, TIER_PRICES, ADD_ONS, ADD_ON_IDS,
  EXTRA_USER_PRICE, EXTRA_VEHICLE_BLOCK_PRICE, KREDX_STATUS, LOAD_STATUS,
  USER_ROLES, TRIP_PHASES, TRIP_PHASE_KEYS, BROADCAST_AUDIENCES,
  BROADCAST_TYPES, PAYMENT_METHODS, monthlyValue,
};
