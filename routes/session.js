// Who am I — the console uses this to show the right menus.
const express = require("express");
const {ROLE_LABELS} = require("../lib/roles");
const {FEATURES, TIERS, KREDX_STATUS, LOAD_STATUS} = require("../lib/catalog");

const r = express.Router();

r.get("/me", (req, res) => {
  res.json({
    ...req.staff,
    roleLabel: ROLE_LABELS[req.staff.role],
    catalog: {features: FEATURES, tiers: TIERS, kredxStatus: KREDX_STATUS,
      loadStatus: LOAD_STATUS},
  });
});

module.exports = r;
