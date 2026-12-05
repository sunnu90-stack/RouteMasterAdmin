// Who may do what. One place to change it.
//   superadmin  everything, including staff and account deletion
//   developer   app control, broadcasts, technical views (no personal data)
//   pm          day-to-day operations: users, plans, complaints, compliance
//   management  view-only: overview, reports, compliance status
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
};

function can(role, permission) {
  return (PERMISSIONS[permission] || []).includes(role);
}

function permissionsFor(role) {
  return Object.keys(PERMISSIONS).filter((p) => can(role, p));
}

module.exports = {ROLES, ROLE_LABELS, PERMISSIONS, can, permissionsFor};
