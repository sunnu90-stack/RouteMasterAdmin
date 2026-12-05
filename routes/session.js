// Who am I — the console uses this to show the right menus.
const express = require("express");
const {ROLE_LABELS} = require("../lib/roles");
const c = require("../lib/catalog");
const {VERIFY_TYPES} = require("../lib/surepass");

const r = express.Router();

r.get("/me", (req, res) => {
  res.json({
    ...req.staff,
    roleLabel: ROLE_LABELS[req.staff.role],
    catalog: {
      features: c.FEATURES, tiers: c.TIERS, tierPrices: c.TIER_PRICES,
      addOns: c.ADD_ONS, extraUserPrice: c.EXTRA_USER_PRICE,
      extraVehicleBlockPrice: c.EXTRA_VEHICLE_BLOCK_PRICE,
      kredxStatus: c.KREDX_STATUS, loadStatus: c.LOAD_STATUS,
      userRoles: c.USER_ROLES, tripPhases: c.TRIP_PHASES,
      audiences: c.BROADCAST_AUDIENCES, broadcastTypes: c.BROADCAST_TYPES,
      paymentMethods: c.PAYMENT_METHODS,
      verifyTypes: Object.entries(VERIFY_TYPES).map(([key, t]) =>
        ({key, name: t.name, auto: t.auto})),
    },
  });
});

module.exports = r;
