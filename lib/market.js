// Fleet Market: shared settings, state tax table and the demo listings.
// The app reads appConfig/market; these are the defaults until the team
// saves the Settings tab once.

// Working tax rates (% of current value for a full 15-year life, charged
// pro-rata on re-registration in the buyer's state). Placeholders, editable
// in the dashboard. Check each state's MV tax schedule before real use.
const STATES = [
  ["AP", "Andhra Pradesh", 8], ["AR", "Arunachal Pradesh", 4], ["AS", "Assam", 5], ["BR", "Bihar", 7],
  ["CG", "Chhattisgarh", 6], ["GA", "Goa", 6], ["GJ", "Gujarat", 6], ["HR", "Haryana", 5],
  ["HP", "Himachal Pradesh", 4], ["JH", "Jharkhand", 6], ["KA", "Karnataka", 10], ["KL", "Kerala", 9],
  ["MP", "Madhya Pradesh", 7], ["MH", "Maharashtra", 7], ["MN", "Manipur", 4], ["ML", "Meghalaya", 4],
  ["MZ", "Mizoram", 4], ["NL", "Nagaland", 4], ["OD", "Odisha", 6], ["PB", "Punjab", 6],
  ["RJ", "Rajasthan", 6], ["SK", "Sikkim", 4], ["TN", "Tamil Nadu", 8], ["TS", "Telangana", 8],
  ["TR", "Tripura", 4], ["UP", "Uttar Pradesh", 6], ["UK", "Uttarakhand", 5], ["WB", "West Bengal", 5],
  ["DL", "Delhi", 5], ["CH", "Chandigarh", 4], ["JK", "Jammu & Kashmir", 5],
];
const STATE_CODES = STATES.map((s) => s[0]);
const STATE_NAMES = Object.fromEntries(STATES.map((s) => [s[0], s[1]]));

const BODIES = ["tipper", "container", "trailer", "tanker", "open", "lcv"];
const BODY_NAMES = {tipper: "Tipper", container: "Container", trailer: "Trailer / tractor", tanker: "Tanker",
  open: "Open body", lcv: "Light truck"};

const DEFAULT_CONFIG = {
  enabled: true,
  demo: false,
  // Money (₹). Token is held by NavGati; bookingFee of it is kept.
  tokenAmount: 10000, bookingFee: 499, holdHours: 72,
  inspectionFee: 1499, transferFeeSame: 2999, transferFeeInter: 9999,
  // Success fee % of the sale price, by the seller's plan tier (0 free … 3).
  successFeePct: [1, 0.75, 0.75, 0.5],
  // Live ads allowed, by plan tier.
  adLimits: [1, 5, 10, 100],
  maxPhotos: 6,
  reviewHours: 24,
  hideAfterReports: 3,
  fixedFees: {noc: 1000, rereg: 1700, fitness: 2500, hsrp: 1500, permit: 21500},
  refundShare: 0.5,
  stateRates: Object.fromEntries(STATES.map((s) => [s[0], s[2]])),
};

// ── CC-licensed photos (Wikimedia Commons), shown with credit ──────────
// Special:FilePath returns a resized copy straight from Commons.
function commons(file, author, licence) {
  const name = file.replace(/ /g, "_");
  return {
    url: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=960`,
    source: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}`,
    credit: `${author} · Wikimedia Commons${licence ? " · " + licence : ""}`,
  };
}
const P = {
  tataPrima: commons("Tata Prima truck.jpg", "Trucksindiawiki", ""),
  tataPrima2: commons("0 Tata Prima Truck 1.jpg", "Benespit", ""),
  tataPrimaOld: commons("Tata Prima Truck2.jpg", "Enthusiast10", "CC BY-SA 3.0"),
  tataLpt1615: commons("TATA LPT 1615 truck, Bangladesh. (29860659176).jpg", "Samee55 (Flickr)", "CC BY-SA 2.0"),
  tata1613: commons("TATA 1613 truck, Bangladesh. (29269171893).jpg", "Flickr upload", "CC BY-SA 2.0"),
  tataIndia: commons("Tata Truck India.jpg", "Adrian Sulc", "CC BY-SA 3.0"),
  tataNh5: commons("A Tata truck spotted at Anandapuram on NH5.jpg", "Adityamadhav83", ""),
  alU: commons("Ashok Leyland U truck - Chennai - India.jpg", "Balaji.B (Flickr)", ""),
  alU2: commons("Ashok Leyland U truck.jpg", "B Balaji", ""),
  al3518: commons("Ashok Leyland 3518iL Tractor New 2014.JPG", "Wikimedia Commons contributor", ""),
  alTanker: commons("Ashok Leyland Comet Tanker 721.jpg", "Premnath Kudva", ""),
  alAviation: commons("Ashok Leyland Aviation Fuel Tanker at New Delhi Airport.jpg", "Wikimedia Commons contributor", ""),
  alTipper: commons("Ashok Leyland Tipper Truck 726.jpg", "Premnath Kudva", "CC BY-SA 3.0"),
  alModern: commons("Ashok leyland truck.png", "Enthusiast10", ""),
  bb3128: commons("BHARATBENZ Heavy Duty Truck 3128 C. left side. Spielvogel 2012.JPG", "Spielvogel", ""),
  bb3723: commons("Bharat Benz 3723.jpg", "Spielvogel", ""),
  bb3143: commons("BharatBenz 3143 Mining truck. Spielvogel 9.JPG", "Spielvogel", "CC0"),
  bb914: commons("BHARAT BENZ LDT 914 R view left side1. Spielvogel.jpg", "Spielvogel", ""),
  eicher8055: commons("Eicher Pro8055.jpg", "Wikimedia Commons contributor", ""),
  eicherTruck: commons("Eicher truck.jpg", "Enthusiast10", "CC BY-SA 3.0"),
  eicher1055: commons("Bangladesh Police (DMP) Eicher Pro 1055 tow-truck. (34491460656).jpg", "Flickr upload", ""),
  blazo: commons("BLAZO 37T.jpg", "Bhaleraomkar", ""),
};

// [make, model, body, year, gvwT, km, priceL, city, state, nationalPermit, seller, sellerKind, photos, match]
// match: "exact" = that model, "series" = same model family, "similar" = same maker, other model.
const DEMO = [
  ["Tata", "Signa 4825.TK", "tipper", 2021, 48, 290000, 28.5, "Bengaluru", "KA", true, "Shree Ram Roadlines", "owner", ["tataPrima", "tataIndia"], "similar"],
  ["Tata", "Signa 3518", "container", 2020, 35, 360000, 21.9, "Vadodara", "GJ", true, "Patel Freight Carriers", "owner", ["tataNh5"], "similar"],
  ["BharatBenz", "2823R", "container", 2020, 28, 260000, 24.0, "Ahmedabad", "GJ", true, "Gujarat Trucks Hub", "dealer", ["bb3723"], "series"],
  ["Ashok Leyland", "3120", "container", 2019, 31, 420000, 16.8, "Surat", "GJ", true, "Gujarat Trucks Hub", "dealer", ["alU", "alU2"], "series"],
  ["Eicher", "Pro 2049", "lcv", 2022, 5, 81000, 9.2, "Pune", "MH", false, "Sai Logistics", "owner", ["eicher1055"], "series"],
  ["Eicher", "Pro 6028", "tipper", 2022, 28, 98000, 31.5, "Nagpur", "MH", false, "Vidarbha Earthmovers", "owner", ["eicher8055"], "series"],
  ["Mahindra", "Blazo X 35", "container", 2021, 35, 220000, 23.2, "Mumbai", "MH", true, "Konkan Cargo Movers", "owner", ["blazo"], "series"],
  ["Tata", "LPT 1613", "open", 2016, 16, 580000, 6.1, "Rajkot", "GJ", false, "K. Patel Transport", "owner", ["tata1613", "tataLpt1615"], "exact"],
  ["Tata", "Prima 5530.S", "trailer", 2020, 55, 410000, 22.8, "Chennai", "TN", true, "Chennai Trailer Point", "dealer", ["tataPrima", "tataPrima2"], "series"],
  ["Ashok Leyland", "4220", "trailer", 2019, 42, 490000, 19.5, "Hosur", "TN", true, "Hosur Fleet Services", "owner", ["al3518"], "series"],
  ["BharatBenz", "3523R", "tipper", 2021, 35, 190000, 33.0, "Coimbatore", "TN", false, "Kongu Mining Haulers", "owner", ["bb3143", "bb3128"], "series"],
  ["Tata", "Ultra 1918", "container", 2022, 19, 110000, 17.4, "Hyderabad", "TS", true, "Deccan Express Cargo", "owner", ["tataIndia"], "similar"],
  ["Eicher", "Pro 3015", "open", 2020, 16, 270000, 11.6, "Vijayawada", "AP", false, "Krishna Roadways", "owner", ["eicherTruck"], "series"],
  ["Ashok Leyland", "Ecomet 1615", "container", 2021, 16, 140000, 13.9, "Visakhapatnam", "AP", true, "Vizag Port Movers", "owner", ["alModern"], "similar"],
  ["Tata", "Signa 2823.K", "tipper", 2020, 28, 240000, 24.6, "Raipur", "CG", false, "Chhattisgarh Minerals Transport", "owner", ["tataNh5"], "similar"],
  ["BharatBenz", "1917R", "container", 2021, 19, 160000, 18.2, "Indore", "MP", true, "Malwa Logistics", "owner", ["bb914"], "similar"],
  ["Tata", "LPT 3518", "container", 2019, 35, 390000, 17.4, "Bhopal", "MP", true, "Gujarat Trucks Hub", "dealer", ["tataLpt1615"], "series"],
  ["Ashok Leyland", "2820 Tanker", "tanker", 2020, 28, 280000, 19.9, "Jamnagar", "GJ", true, "Saurashtra Fuel Carriers", "owner", ["alTanker", "alAviation"], "similar"],
  ["Tata", "Signa 4018.S", "trailer", 2021, 40, 230000, 26.4, "Jaipur", "RJ", true, "Rajputana Trailers", "dealer", ["tataPrima2"], "similar"],
  ["Eicher", "Pro 8035XM", "tipper", 2022, 35, 72000, 38.5, "Udaipur", "RJ", false, "Mewar Marble Haulers", "owner", ["eicher8055"], "series"],
  ["Mahindra", "Furio 14", "lcv", 2023, 14, 44000, 14.2, "Gurugram", "HR", false, "NCR Swift Movers", "owner", ["blazo"], "similar"],
  ["Tata", "Ultra T.7", "lcv", 2023, 7, 38000, 10.1, "Delhi", "DL", false, "Capital City Couriers", "owner", ["tataIndia"], "similar"],
  ["Ashok Leyland", "5525 Tractor", "trailer", 2020, 55, 440000, 21.7, "Ludhiana", "PB", true, "Punjab Heavy Haul", "owner", ["al3518"], "series"],
  ["BharatBenz", "2828C", "tipper", 2019, 28, 310000, 22.4, "Lucknow", "UP", false, "Awadh Infra Transport", "owner", ["bb3128"], "series"],
  ["Tata", "LPT 2518", "open", 2018, 25, 460000, 12.9, "Kanpur", "UP", true, "Kanpur Goods Carriers", "owner", ["tataLpt1615"], "series"],
  ["Eicher", "Pro 2110", "container", 2021, 11, 120000, 12.6, "Kolkata", "WB", true, "Bengal Express Logistics", "dealer", ["eicherTruck"], "series"],
  ["Tata", "Signa 3523.TK", "tipper", 2021, 35, 170000, 30.2, "Durgapur", "WB", false, "Damodar Coal Movers", "owner", ["tataPrima"], "similar"],
  ["Ashok Leyland", "3520 Tanker", "tanker", 2019, 35, 350000, 18.7, "Bhubaneswar", "OD", true, "Kalinga Tankers", "owner", ["alTanker"], "similar"],
  ["Tata", "LPK 2518", "tipper", 2018, 25, 380000, 14.6, "Dhanbad", "JH", false, "Jharia Earthworks", "owner", ["tataNh5"], "similar"],
  ["BharatBenz", "1015R", "lcv", 2022, 10, 66000, 13.1, "Kochi", "KL", false, "Malabar Fresh Logistics", "owner", ["bb914"], "series"],
  ["Tata", "Signa 1923.K", "tipper", 2022, 19, 58000, 21.3, "Guwahati", "AS", false, "Brahmaputra Builders Transport", "owner", ["tataIndia"], "similar"],
  ["Mahindra", "Blazo X 49", "trailer", 2022, 49, 150000, 34.9, "Patna", "BR", true, "Magadh Trailer Lines", "dealer", ["blazo"], "series"],
];

function demoAds() {
  return DEMO.map((d, i) => {
    const [make, model, body, year, gvwT, km, priceL, city, state, np, seller, kind, photos, match] = d;
    const id = "demo-" + String(i + 1).padStart(2, "0");
    return {
      id,
      data: {
        make, model, title: `${make} ${model}`, body, year, gvwT, km, priceL, city, state,
        permit: np ? "national" : "state", sellerUid: "navgati-demo", sellerName: seller, sellerKind: kind,
        description: `${year} ${make} ${model}, ${BODY_NAMES[body].toLowerCase()}, ${(km / 1000).toFixed(0)}k km, ` +
          `${np ? "national permit" : "state permit"}. Serviced on time, all papers ready. Sample listing for demos.`,
        regMasked: `${state}·· ·· ${String(1000 + i * 37).slice(-4)}`,
        photos: photos.map((k) => P[k]), photoMatch: match,
        status: "live", review: i % 9 === 4 ? "pending" : "approved", demo: true, featured: i % 7 === 0,
        leads: (i * 7) % 23, reports: 0,
      },
    };
  });
}

module.exports = {STATES, STATE_CODES, STATE_NAMES, BODIES, BODY_NAMES, DEFAULT_CONFIG, demoAds, PHOTOS: P};
