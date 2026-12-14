// Who may do what. One place to change it.
//   superadmin  everything, including staff and account deletion
//   developer   app control, broadcasts, technical views (no personal data)
//   pm          day-to-day operations: users, plans, complaints, compliance
//   management  view-only: overview, reports, compliance status
// Trip records can only be changed by the super admin, with a reason.
const ROLES = ["superadmin", "developer", "pm", "management"];

const ROLE_LABELS = {
  superadmin: "Super admin",
  developer: "Developer",
  pm: "Project manager",
  management: "Management (view-only)",
};

const PERMISSIONS = {
  "staff.manage": ["superadmin"],
  "control.view": ["superadmin", "developer", "pm", "management"],
  "control.edit": ["superadmin", "developer"],
  "broadcast.view": ["superadmin", "developer", "pm", "management"],
  "broadcast.send": ["superadmin", "developer", "pm"],
  "users.view": ["superadmin", "developer", "pm", "management"],
  "users.edit": ["superadmin", "pm"],
  "users.pii": ["superadmin"],
  "account.delete": ["superadmin"],
  "ops.view": ["superadmin", "developer", "pm", "management"],
  "ops.edit": ["superadmin", "pm"],
  "fleet.view": ["superadmin", "developer", "pm", "management"],
  "ai.view": ["superadmin", "developer", "pm", "management"],
  "compliance.view": ["superadmin", "developer", "pm", "management"],
  "compliance.edit": ["superadmin", "pm"],
  "audit.view": ["superadmin", "developer", "management"],
  "reports.view": ["superadmin", "developer", "pm", "management"],
  "reports.export": ["superadmin", "pm", "management"],
  // Trips, drivers and vehicles inside companies' own records.
  "network.view": ["superadmin", "developer", "pm", "management"],
  "drivers.edit": ["superadmin", "pm"],
  "trips.edit": ["superadmin"], // always with a written reason
  // Money recorded by staff (manual payments, revenue).
  "payments.view": ["superadmin", "pm", "management"],
  "payments.edit": ["superadmin", "pm"],
  "payments.settings": ["superadmin"],
  // Upgrade requests from the app (approve after payment).
  "upgrades.decide": ["superadmin", "pm"],
  // Promo & referral codes.
  "promo.manage": ["superadmin", "pm"],
  // Notes & follow-ups on companies.
  "notes.edit": ["superadmin", "pm", "developer"],
  // Fraud alerts and new-poster load approval.
  "safety.view": ["superadmin", "developer", "pm", "management"],
  "safety.edit": ["superadmin", "pm"],
  // Company team members (staff logins of a fleet owner).
  "team.edit": ["superadmin", "pm"],
  // App insights (versions, usage, errors).
  "insights.view": ["superadmin", "developer", "pm", "management"],
  // Surepass document checks.
  "verify.view": ["superadmin", "developer", "pm", "management"],
  "verify.run": ["superadmin", "pm"],
  "verify.settings": ["superadmin"],
  // App languages (Bhashini translations of the app's screens).
  "i18n.view": ["superadmin", "developer", "pm", "management"],
  "i18n.edit": ["superadmin", "developer", "pm"],
  // Fleet Market (used vehicles): review ads, confirm tokens, services.
  "market.view": ["superadmin", "developer", "pm", "management"],
  "market.edit": ["superadmin", "pm"],
  "market.settings": ["superadmin", "pm"],
  // Database read test.
  "health.view": ["superadmin", "developer"],
};

function can(role, permission) {
  return (PERMISSIONS[permission] || []).includes(role);
}

function permissionsFor(role) {
  return Object.keys(PERMISSIONS).filter((p) => can(role, p));
}

module.exports = {ROLES, ROLE_LABELS, PERMISSIONS, can, permissionsFor};
