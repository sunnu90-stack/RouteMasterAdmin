// Every kind of message NavGati sends to users, for the console's
// "Notification gallery" (preview only: nothing here is sent).
// Keep these texts in step with the code that really sends them:
//   console:  routes/broadcasts.js, routes/payments.js, routes/safety.js,
//             routes/control.js
//   app backend (functions/): index.js (plans, referral, trip stages),
//             tracking.js (GPS alerts, daily report)
//   app:      remote_control.dart, main_shell.dart, otp_sms.dart
//
// kind decides how the gallery draws it:
//   notice  push + inbox card + in-app banner (+ launch pop-up for promos)
//   alert   GPS alert: push (serious ones only) + row in the GPS hub
//   bar     thin announcement bar on the app's home screen
//   dialog  a box the user must answer (update required)
//   snack   short message at the bottom of the screen
//   screen  full screen that blocks the app
//   local   made by the phone itself (no internet used)

const SAMPLE_PROMO_PICTURE = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512" viewBox="0 0 1024 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F59E0B"/><stop offset="1" stop-color="#B45309"/></linearGradient></defs>
  <rect width="1024" height="512" fill="url(#g)"/>
  <circle cx="860" cy="110" r="150" fill="#FDE68A" opacity=".35"/>
  <rect x="90" y="300" width="420" height="120" rx="18" fill="#FFFFFF" opacity=".95"/>
  <rect x="520" y="340" width="150" height="80" rx="12" fill="#FFFFFF" opacity=".95"/>
  <circle cx="190" cy="430" r="38" fill="#1F2937"/><circle cx="420" cy="430" r="38" fill="#1F2937"/><circle cx="610" cy="430" r="38" fill="#1F2937"/>
  <text x="90" y="150" font-family="Arial, sans-serif" font-size="72" font-weight="800" fill="#FFFFFF">20% OFF</text>
  <text x="92" y="215" font-family="Arial, sans-serif" font-size="36" font-weight="600" fill="#FFF7ED">Business plan · 3 months</text>
</svg>`);

const GROUPS = ["Broadcasts (NavGati team)", "Plans & payments", "Loads & trips", "GPS & safety alerts",
  "Reports", "App control messages", "Sign-in"];

const NOTICE_CATALOG = [
  // ── Broadcasts designed in the console ──────────────────────────
  {key: "bc_info", group: GROUPS[0], kind: "notice", type: "info", name: "Information broadcast",
    from: "Console → Broadcasts", when: "When the team sends or schedules it",
    who: "Everyone, paid plans, one plan, a state, a city or chosen companies",
    channels: ["Push", "Inbox", "In-app banner"], editable: true,
    title: "New: loads on your routes", body: "Open the Load board to see today's loads between your regular cities.",
    action: {kind: "loadBoard", label: "See loads"}},
  {key: "bc_promo", group: GROUPS[0], kind: "notice", type: "promo", name: "Promo broadcast (with picture and pop-up)",
    from: "Console → Broadcasts", when: "When the team sends or schedules it",
    who: "Everyone, paid plans, one plan, a state, a city or chosen companies",
    channels: ["Push", "Inbox", "In-app banner", "Launch pop-up"], editable: true,
    title: "Diwali offer: 20% off Business", body: "Upgrade before 31 October and pay 20% less for 3 months.",
    action: {kind: "plans", label: "See offer"}, media: {url: SAMPLE_PROMO_PICTURE, kind: "image", sample: true},
    popup: {enabled: true, perDay: 2, endDate: ""}},
  {key: "bc_warning", group: GROUPS[0], kind: "notice", type: "warning", name: "Warning broadcast",
    from: "Console → Broadcasts", when: "When the team sends or schedules it",
    who: "Everyone, paid plans, one plan, a state, a city or chosen companies",
    channels: ["Push", "Inbox", "In-app banner"], editable: true,
    title: "Short break tonight", body: "NavGati will be unavailable from 1:00 to 2:00 AM. Entries made before then are safe.",
    action: {kind: ""}},
  {key: "bc_update", group: GROUPS[0], kind: "notice", type: "update", name: "Update broadcast",
    from: "Console → Broadcasts", when: "When the team sends or schedules it",
    who: "Everyone, paid plans, one plan, a state, a city or chosen companies",
    channels: ["Push", "Inbox", "In-app banner"], editable: true,
    title: "What's new in NavGati", body: "Faster trip entry, trip stages from Dispatched to Delivered, and new reports.",
    action: {kind: "khata", label: "Open trips"}},

  // ── Plans & payments ────────────────────────────────────────────
  {key: "upgrade_approved", group: GROUPS[1], kind: "notice", type: "upgrade_approved", name: "Plan approved",
    from: "Console → Payments (Approve)", when: "When the team approves a plan request",
    who: "The company that asked", channels: ["Push", "Inbox", "In-app banner"],
    title: "Business plan is active", body: "Thank you! Valid until 2027-01-10.", action: {kind: "plans"}},
  {key: "upgrade_rejected", group: GROUPS[1], kind: "notice", type: "upgrade_rejected", name: "Plan request not approved",
    from: "Console → Payments (Reject)", when: "When the team rejects a plan request (the reason is typed by staff)",
    who: "The company that asked", channels: ["Push", "Inbox", "In-app banner"],
    title: "Plan request not approved", body: "Payment not received yet. Please share the UPI reference number.",
    action: {kind: "plans"}},
  {key: "plan_renewal", group: GROUPS[1], kind: "notice", type: "plan_renewal", name: "Plan renewal reminder",
    from: "App backend (daily check)", when: "7 days and 1 day before a paid plan ends",
    who: "Each company whose plan is ending", channels: ["Push", "Inbox", "In-app banner"],
    title: "Your plan ends in 7 days", body: "Renew your Business plan from Plans before 2027-01-10 to avoid interruption.",
    action: {kind: "plans"}},
  {key: "plan_expired", group: GROUPS[1], kind: "notice", type: "plan_expired", name: "Plan ended",
    from: "App backend (daily check)", when: "The day after a paid plan ends (account moves to Free)",
    who: "Each company whose plan ended", channels: ["Push", "Inbox", "In-app banner"],
    title: "Your plan has ended", body: "Your Business plan ended on 2027-01-10. Renew from Plans to keep its features.",
    action: {kind: "plans"}},
  {key: "referral_reward", group: GROUPS[1], kind: "notice", type: "referral_reward", name: "Referral reward",
    from: "App backend", when: "When a new company enters their referral code",
    who: "The company that referred them", channels: ["Push", "Inbox", "In-app banner"],
    title: "Thanks for referring NavGati!", body: "30 days of Pro added to your plan.", action: {kind: "plans"}},

  // ── Loads & trips ───────────────────────────────────────────────
  {key: "load_rejected", group: GROUPS[2], kind: "notice", type: "load_rejected", name: "Load not published",
    from: "Console → Trust & safety (Reject load)", when: "When the team rejects a load posted to the board",
    who: "The company that posted the load", channels: ["Push", "Inbox", "In-app banner"],
    title: "Load not published", body: "Surat → Delhi: the price looks wrong. Please check it and post again.",
    action: {kind: "postLoad"}},
  {key: "trip_stage", group: GROUPS[2], kind: "notice", type: "trip_stage", name: "Trip stage from the driver",
    from: "App backend (driver taps a stage)", when: "When a driver marks a trip Loaded, En route, Unloaded or Delivered",
    who: "The fleet owner of that trip", channels: ["Push", "Inbox", "In-app banner"],
    title: "GJ05AB1234: Loaded", body: "Ramesh Kumar marked the trip Loaded (Surat → Delhi).", action: {kind: "khata"}},

  // ── GPS & safety alerts (tracking.js) ───────────────────────────
  {key: "gps_route_deviation", group: GROUPS[3], kind: "alert", severity: "high", name: "Route deviation",
    from: "GPS backend", when: "A truck goes off its approved route", who: "The fleet owner",
    channels: ["Push", "GPS hub list"], title: "Route deviation — GJ05AB1234",
    body: "GJ05AB1234 is 3.2 km away from its approved route.", action: {kind: "gpsHub"}},
  {key: "gps_unauthorised_stop", group: GROUPS[3], kind: "alert", severity: "high", name: "Unauthorised stop",
    from: "GPS backend", when: "A truck stops too long outside approved sites", who: "The fleet owner",
    channels: ["Push", "GPS hub list"], title: "Unauthorised stop — GJ05AB1234",
    body: "GJ05AB1234 has been stopped for 45 min outside any approved site.", action: {kind: "gpsHub"}},
  {key: "gps_fuel_drop", group: GROUPS[3], kind: "alert", severity: "high", name: "Fuel drop",
    from: "GPS backend", when: "Fuel falls while the truck is parked", who: "The fleet owner",
    channels: ["Push", "GPS hub list"], title: "Fuel drop — GJ05AB1234",
    body: "GJ05AB1234: fuel fell about 40 L while parked.", action: {kind: "gpsHub"}},
  {key: "gps_tamper", group: GROUPS[3], kind: "alert", severity: "high", name: "Tracker tamper / power cut",
    from: "GPS backend", when: "The tracker reports tampering or a power cut", who: "The fleet owner",
    channels: ["Push", "GPS hub list"], title: "Tracker tamper / power cut — GJ05AB1234",
    body: "GJ05AB1234: tracker reported power cut.", action: {kind: "gpsHub"}},
  {key: "gps_sos", group: GROUPS[3], kind: "alert", severity: "high", name: "SOS / possible accident",
    from: "GPS backend", when: "The SOS button is pressed or a crash is detected", who: "The fleet owner",
    channels: ["Push", "GPS hub list"], title: "SOS — GJ05AB1234",
    body: "GJ05AB1234: SOS button pressed.", action: {kind: "gpsHub"}},
  {key: "gps_overspeed", group: GROUPS[3], kind: "alert", severity: "medium", name: "Over-speed",
    from: "GPS backend", when: "A truck goes over the speed limit set in the GPS hub", who: "The fleet owner",
    channels: ["GPS hub list"], title: "Over-speed — GJ05AB1234",
    body: "GJ05AB1234 at 92 km/h (limit 80).", action: {kind: "gpsHub"}},
  {key: "gps_geofence", group: GROUPS[3], kind: "alert", severity: "info", name: "Entered / left a site",
    from: "GPS backend", when: "A truck enters or leaves a saved site (geofence)", who: "The fleet owner",
    channels: ["GPS hub list"], title: "Entered — GJ05AB1234",
    body: "GJ05AB1234 entered Surat warehouse.", action: {kind: "gpsHub"}},

  // ── Reports ─────────────────────────────────────────────────────
  {key: "daily_report", group: GROUPS[4], kind: "notice", type: "daily_report", name: "Daily GPS report",
    from: "GPS backend (every morning)", when: "Each morning, for owners who had GPS events yesterday",
    who: "Fleet owners with trackers", channels: ["Push", "Inbox"],
    title: "NavGati daily report", inboxTitle: "NavGati",
    body: "Yesterday: 3 serious alerts (1 not yet handled), 27 events in total.", action: {kind: "gpsHub"}},

  // ── App control (console → App control) ─────────────────────────
  {key: "announcement_info", group: GROUPS[5], kind: "bar", level: "info", name: "Announcement bar (information)",
    from: "Console → App control → Announcement", when: "While the announcement is switched on",
    who: "Everyone who opens the app", channels: ["Home screen bar"],
    title: "Diesel rates updated", body: "Trip cost now uses today's rates."},
  {key: "announcement_warning", group: GROUPS[5], kind: "bar", level: "warning", name: "Announcement bar (warning)",
    from: "Console → App control → Announcement", when: "While the announcement is switched on",
    who: "Everyone who opens the app", channels: ["Home screen bar"],
    title: "GST portal is slow", body: "E-way bills may take longer today."},
  {key: "update_required", group: GROUPS[5], kind: "dialog", name: "Update required",
    from: "Console → App control → Minimum build", when: "When the phone's app is older than the minimum build",
    who: "Users on an old version", channels: ["Blocking box in the app"],
    title: "Update required", body: "Please update NavGati to keep using the app.", button: "Update now"},
  {key: "update_available", group: GROUPS[5], kind: "snack", name: "New version available",
    from: "Console → App control → Latest build", when: "When the phone's app is older than the latest build",
    who: "Users on an older version", channels: ["Message at the bottom of the screen"],
    title: "", body: "A new version of NavGati is available.", button: "UPDATE"},
  {key: "maintenance", group: GROUPS[5], kind: "screen", name: "Maintenance screen",
    from: "Console → App control → Maintenance", when: "While maintenance is switched on",
    who: "Everyone except NavGati staff", channels: ["Full screen (app blocked)"],
    title: "NavGati is being updated", body: "We are making NavGati better. Please try again in a little while.",
    icon: "build_circle"},
  {key: "account_hold", group: GROUPS[5], kind: "screen", name: "Account on hold",
    from: "Console → Companies & plans (Hold account)", when: "While a company's account is on hold",
    who: "That company's users", channels: ["Full screen (app blocked)"],
    title: "Account on hold", body: "Your account has been put on hold. Please contact NavGati support.",
    icon: "lock_clock"},

  // ── Sign-in ─────────────────────────────────────────────────────
  {key: "otp_arrived", group: GROUPS[6], kind: "local", name: "OTP has arrived",
    from: "The phone itself (no server, no data used)", when: "The OTP SMS arrives while NavGati is in the background",
    who: "The person signing in", channels: ["Phone notification"],
    title: "NavGati: your OTP has arrived", body: "Tap to open NavGati and fill in the code."},
];

module.exports = {NOTICE_CATALOG, NOTICE_GROUPS: GROUPS};
