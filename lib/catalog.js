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
  {key: "driverMode", name: "Driver Mode (driver login)", group: "Operations"},
  {key: "gpsHub", name: "GPS & Operations hub", group: "Operations"},
  {key: "fleetMarket", name: "Fleet Market (used trucks)", group: "Money"},
  {key: "dispatch", name: "Trip stages (dispatch → delivered)", group: "Operations"},
  {key: "routeCalc", name: "Route Auto-Calculator", group: "Operations"},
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
// Same keys as the app (lib/src/trip_stages.dart).
const TRIP_PHASES = [
  {key: "", name: "Created"},
  {key: "dispatched", name: "Dispatched"},
  {key: "loading_docs_uploaded", name: "Loaded"},
  {key: "en_route", name: "En route"},
  {key: "unloading_docs_uploaded", name: "Unloaded"},
  {key: "completed", name: "Delivered"},
];
const TRIP_PHASE_KEYS = TRIP_PHASES.map((p) => p.key);
// Stages where the vehicle is loaded / on the road ("in transit").
const ACTIVE_PHASES = ["dispatched", "loading_docs_uploaded", "en_route", "unloading_docs_uploaded"];

const BROADCAST_AUDIENCES = [
  {key: "all_users", name: "Everyone"},
  {key: "paid_tier", name: "Paid plans only"},
  {key: "plan", name: "One plan"},
  {key: "state", name: "A state (from GSTIN)"},
  {key: "city", name: "A city / area (from address)"},
  {key: "companies", name: "Chosen companies"},
];

// GST state codes (first 2 digits of a GSTIN).
const GST_STATES = {
  "01": "Jammu & Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "26": "Dadra & Nagar Haveli and Daman & Diu", "27": "Maharashtra", "29": "Karnataka",
  "30": "Goa", "31": "Lakshadweep", "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry",
  "35": "Andaman & Nicobar", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};
const BROADCAST_TYPES = ["info", "promo", "warning", "update"];
// Icons a broadcast can carry (same names as the app's Material icons).
const BROADCAST_ICONS = ["notifications_active", "campaign", "local_offer", "celebration", "card_giftcard", "star",
  "bolt", "info", "warning", "verified", "local_shipping", "inventory_2", "route", "payments", "schedule",
  "support_agent", "system_update", "handshake"];
// Where a tapped broadcast / pop-up opens in the app.
const BROADCAST_ACTIONS = [
  {key: "", name: "Nothing (just show it)"},
  {key: "loadBoard", name: "Load board"},
  {key: "load", name: "A specific load"},
  {key: "plans", name: "Plans & offers"},
  {key: "codes", name: "Codes & referral"},
  {key: "khata", name: "Trips (Khata)"},
  {key: "documents", name: "Vehicles & documents"},
  {key: "drivers", name: "Drivers"},
  {key: "gpsHub", name: "GPS & Operations hub"},
  {key: "market", name: "Fleet Market"},
  {key: "kredx", name: "KredX invoice finance"},
  {key: "profile", name: "Profile"},
  {key: "inbox", name: "Notifications inbox"},
  {key: "url", name: "A web page (outside NavGati)"},
];
const BROADCAST_ACTION_KEYS = BROADCAST_ACTIONS.map((a) => a.key);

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
  USER_ROLES, TRIP_PHASES, TRIP_PHASE_KEYS, ACTIVE_PHASES, BROADCAST_AUDIENCES, GST_STATES,
  BROADCAST_TYPES, BROADCAST_ICONS, BROADCAST_ACTIONS, BROADCAST_ACTION_KEYS, PAYMENT_METHODS, monthlyValue,
};
