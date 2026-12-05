// DPDP: show only what the viewer needs. Full contact details only for
// roles with `users.pii`; bank account / PAN are never sent in full.
function last4(v) {
  const s = String(v || "").replace(/\s/g, "");
  if (!s) return "";
  return s.length <= 4 ? "••••" : "••••" + s.slice(-4);
}

function maskEmail(v) {
  const s = String(v || "");
  const at = s.indexOf("@");
  if (at < 1) return s ? "•••" : "";
  return s[0] + "•••" + s.slice(at);
}

function profileView(d, showPii) {
  return {
    companyName: d.companyName || "",
    phone: showPii ? d.phone || "" : last4(d.phone),
    email: showPii ? d.email || "" : maskEmail(d.email),
    gstin: d.gstin || "",
    address: showPii ? d.address || "" : (d.address ? "(hidden)" : ""),
    bankAccount: last4(d.bankAccount),
    panNumber: last4(d.panNumber),
  };
}

module.exports = {last4, maskEmail, profileView};
