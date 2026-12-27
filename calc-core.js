/* Illinois Farmland PI & Property Tax calculation core.
 * Pure functions, no DOM. Loaded by the browser (window.ILFarmCalc) and by Node (require).
 *
 * Sources:
 *  - Illinois Department of Revenue, "Certified Values for Assessment Year 2026 ($ per acre)"
 *    https://tax.illinois.gov/content/dam/soi/en/web/tax/localgovernments/property/farmland-assessment-certified-values/2026-farmland-certified-values.pdf
 *  - IDOR Publication 122, "Instructions for Farmland Assessments" (R-01/26): pasture = 1/3,
 *    other farmland = 1/6 of cropland EAV, floors at 1/3 and 1/6 of the lowest certified PI;
 *    step-down method for cropland below the lowest certified PI; contributory wasteland = 1/6 of
 *    the lowest certified PI cropland EAV; homesites assessed on market value.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ILFarmCalc = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var ASSESSMENT_YEAR = 2026;
  var LOWEST_PI = 82;
  var HIGHEST_PI = 130;
  var CAP_RATE_5YR = 0.0527; // 5-year capitalization rate, 2026 certification
  var PI111_LIMIT_2026 = 56.71; // 10% of the 2025 certified value at PI 111
  var RESIDENTIAL_RATIO = 1 / 3; // 33 1/3%

  // 2026 certified cropland EAV ($/acre) by average-management (Bulletin 810) PI.
  var CERTIFIED_2026 = {
    82: 435.77, 83: 437.38, 84: 438.99, 85: 440.66, 86: 442.34, 87: 443.95, 88: 445.45,
    89: 451.65, 90: 458.05, 91: 464.46, 92: 470.86, 93: 477.26, 94: 483.68, 95: 490.08,
    96: 496.48, 97: 502.88, 98: 509.27, 99: 516.38, 100: 526.06, 101: 536.30, 102: 546.83,
    103: 557.46, 104: 567.18, 105: 575.46, 106: 583.85, 107: 592.17, 108: 599.66, 109: 607.01,
    110: 614.44, 111: 623.83, 112: 634.31, 113: 644.97, 114: 655.82, 115: 666.82, 116: 678.04,
    117: 689.41, 118: 700.92, 119: 712.65, 120: 730.76, 121: 777.51, 122: 821.79, 123: 836.96,
    124: 858.80, 125: 906.20, 126: 954.91, 127: 1004.94, 128: 1026.01, 129: 1046.12, 130: 1066.45
  };

  var LAND_USES = {
    cropland: { label: "Cropland", fraction: 1 },
    pasture: { label: "Permanent pasture", fraction: 1 / 3 },
    other: { label: "Other farmland / woodland", fraction: 1 / 6 },
    wasteland_contrib: { label: "Wasteland (contributory)", fraction: null },
    wasteland_noncontrib: { label: "Wasteland (non-contributory)", fraction: null }
  };

  // Typical composite rates (% of EAV) used only as quick-fill starting points.
  var COUNTIES = {
    piatt: { name: "Piatt", rate: 7.5 },
    champaign: { name: "Champaign", rate: 7.8 },
    macon: { name: "Macon", rate: 7.5 },
    mclean: { name: "McLean", rate: 8.0 },
    sangamon: { name: "Sangamon", rate: 7.5 },
    dewitt: { name: "DeWitt", rate: 7.2 },
    douglas: { name: "Douglas", rate: 7.0 }
  };

  var HOMESTEAD = {
    general: { none: 0, other: 6000, contiguous: 8000, cook: 10000 },
    senior: { none: 0, other: 5000, contiguous: 8000, cook: 8000 }
  };

  function round2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }
  function roundCents(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

  function isNum(x) { return typeof x === "number" && isFinite(x); }

  /** Certified cropland EAV per acre for a PI (integer table value, interpolated if fractional,
   *  Publication 122 step-down with statutory floor if below PI 82). Returns null if out of range. */
  function croplandEavPerAcre(pi) {
    if (!isNum(pi)) return null;
    if (pi > HIGHEST_PI) return null;
    if (pi >= LOWEST_PI) {
      var lo = Math.floor(pi), hi = Math.ceil(pi);
      if (lo === hi) return CERTIFIED_2026[lo];
      var f = pi - lo;
      return CERTIFIED_2026[lo] + (CERTIFIED_2026[hi] - CERTIFIED_2026[lo]) * f;
    }
    if (pi < 0) return null;
    // Steps 1-6: slope between PI 82 and PI 87, extended downward, floored at 1/3 of PI 82.
    var perPoint = (CERTIFIED_2026[LOWEST_PI + 5] - CERTIFIED_2026[LOWEST_PI]) / 5;
    var raw = CERTIFIED_2026[LOWEST_PI] - perPoint * (LOWEST_PI - pi);
    return Math.max(raw, CERTIFIED_2026[LOWEST_PI] / 3);
  }

  function pastureFloor() { return CERTIFIED_2026[LOWEST_PI] / 3; }
  function otherFloor() { return CERTIFIED_2026[LOWEST_PI] / 6; }

  /** EAV per acre for a land use at a given PI. */
  function eavPerAcre(pi, landUse) {
    if (!LAND_USES[landUse]) return null;
    if (landUse === "wasteland_noncontrib") return 0;
    if (landUse === "wasteland_contrib") return otherFloor();
    var crop = croplandEavPerAcre(pi);
    if (crop === null) return null;
    if (landUse === "cropland") return crop;
    if (landUse === "pasture") return Math.max(crop / 3, pastureFloor());
    if (landUse === "other") return Math.max(crop / 6, otherFloor());
    return null;
  }

  /**
   * rows: [{ parcel, soil, landUse, pi, acres }]
   * ratePct: composite tax rate as percent of EAV
   */
  function farmland(rows, ratePct) {
    var errors = [];
    var out = [];
    var totalAcres = 0, totalEav = 0, piAcreSum = 0, piAcres = 0;
    var byUse = {};
    Object.keys(LAND_USES).forEach(function (k) { byUse[k] = { acres: 0, eav: 0 }; });
    var parcels = {};

    (rows || []).forEach(function (r, i) {
      var n = i + 1;
      var acres = Number(r.acres);
      var use = r.landUse || "cropland";
      var needsPi = use !== "wasteland_contrib" && use !== "wasteland_noncontrib";
      var pi = r.pi === "" || r.pi === null || r.pi === undefined ? NaN : Number(r.pi);
      var blank = (r.acres === "" || r.acres === null || r.acres === undefined) &&
                  (r.pi === "" || r.pi === null || r.pi === undefined);
      if (blank) return; // ignore empty rows
      if (!isFinite(acres) || acres <= 0) { errors.push("Row " + n + ": enter acres greater than 0."); return; }
      if (!LAND_USES[use]) { errors.push("Row " + n + ": unknown land use."); return; }
      if (needsPi) {
        if (!isFinite(pi)) { errors.push("Row " + n + ": enter the adjusted (debased) PI."); return; }
        if (pi > HIGHEST_PI) { errors.push("Row " + n + ": PI " + pi + " is above the highest certified PI (130)."); return; }
        if (pi < 0) { errors.push("Row " + n + ": PI cannot be negative."); return; }
      }
      var perAcre = eavPerAcre(needsPi ? pi : LOWEST_PI, use);
      var eav = perAcre * acres;
      var parcel = (r.parcel && String(r.parcel).trim()) || "Parcel 1";
      out.push({
        row: n, parcel: parcel, soil: r.soil || "", landUse: use, landUseLabel: LAND_USES[use].label,
        pi: needsPi ? pi : null, acres: acres, eavPerAcre: perAcre, eav: eav,
        belowTable: needsPi && pi < LOWEST_PI,
        floorApplied: (use === "pasture" && perAcre === pastureFloor() && croplandEavPerAcre(pi) / 3 < pastureFloor()) ||
                      (use === "other" && perAcre === otherFloor() && croplandEavPerAcre(pi) / 6 < otherFloor())
      });
      totalAcres += acres;
      totalEav += eav;
      byUse[use].acres += acres;
      byUse[use].eav += eav;
      if (needsPi) { piAcreSum += pi * acres; piAcres += acres; }
      if (!parcels[parcel]) parcels[parcel] = { parcel: parcel, acres: 0, eav: 0, piAcreSum: 0, piAcres: 0 };
      parcels[parcel].acres += acres;
      parcels[parcel].eav += eav;
      if (needsPi) { parcels[parcel].piAcreSum += pi * acres; parcels[parcel].piAcres += acres; }
    });

    var rate = Number(ratePct);
    var rateOk = isFinite(rate) && rate >= 0;
    if (!rateOk) errors.push("Enter a composite tax rate of 0% or more.");
    var tax = rateOk ? totalEav * rate / 100 : null;

    var parcelList = Object.keys(parcels).map(function (k) {
      var p = parcels[k];
      return {
        parcel: p.parcel, acres: p.acres, eav: p.eav,
        weightedPi: p.piAcres > 0 ? p.piAcreSum / p.piAcres : null,
        tax: rateOk ? p.eav * rate / 100 : null
      };
    });

    return {
      ok: errors.length === 0 && out.length > 0,
      errors: errors,
      rows: out,
      parcels: parcelList,
      totalAcres: totalAcres,
      totalEav: totalEav,
      weightedPi: piAcres > 0 ? piAcreSum / piAcres : null,
      byUse: byUse,
      ratePct: rateOk ? rate : null,
      tax: tax,
      taxPerAcre: tax !== null && totalAcres > 0 ? tax / totalAcres : null,
      eavPerAcre: totalAcres > 0 ? totalEav / totalAcres : null
    };
  }

  /**
   * input: { marketValue, general (key or number), senior (key or number), otherExemption, ratePct }
   */
  function residential(input) {
    input = input || {};
    var errors = [];
    var mv = Number(input.marketValue);
    if (!isFinite(mv) || mv <= 0) errors.push("Enter a market value greater than $0.");
    function exempt(v, table, name) {
      if (v === undefined || v === null || v === "") return 0;
      if (typeof v === "string" && Object.prototype.hasOwnProperty.call(table, v)) return table[v];
      var n = Number(v);
      if (!isFinite(n) || n < 0) { errors.push(name + " exemption must be $0 or more."); return 0; }
      return n;
    }
    var g = exempt(input.general, HOMESTEAD.general, "General homestead");
    var s = exempt(input.senior, HOMESTEAD.senior, "Senior homestead");
    var o = exempt(input.otherExemption, {}, "Other");
    var rate = Number(input.ratePct);
    if (!isFinite(rate) || rate < 0) errors.push("Enter a composite tax rate of 0% or more.");

    var eav = isFinite(mv) && mv > 0 ? mv * RESIDENTIAL_RATIO : 0;
    var exemptions = g + s + o;
    var taxable = Math.max(0, eav - exemptions);
    var annual = isFinite(rate) && rate >= 0 ? taxable * rate / 100 : null;
    return {
      ok: errors.length === 0,
      errors: errors,
      marketValue: mv,
      eav: eav,
      general: g, senior: s, other: o,
      exemptions: exemptions,
      exemptionsApplied: Math.min(exemptions, eav),
      taxableEav: taxable,
      ratePct: rate,
      annualTax: annual,
      monthlyTax: annual === null ? null : annual / 12,
      effectiveRatePct: annual !== null && mv > 0 ? annual / mv * 100 : null
    };
  }

  return {
    ASSESSMENT_YEAR: ASSESSMENT_YEAR,
    LOWEST_PI: LOWEST_PI,
    HIGHEST_PI: HIGHEST_PI,
    CAP_RATE_5YR: CAP_RATE_5YR,
    PI111_LIMIT_2026: PI111_LIMIT_2026,
    RESIDENTIAL_RATIO: RESIDENTIAL_RATIO,
    CERTIFIED_2026: CERTIFIED_2026,
    LAND_USES: LAND_USES,
    COUNTIES: COUNTIES,
    HOMESTEAD: HOMESTEAD,
    round2: round2,
    roundCents: roundCents,
    croplandEavPerAcre: croplandEavPerAcre,
    eavPerAcre: eavPerAcre,
    pastureFloor: pastureFloor,
    otherFloor: otherFloor,
    farmland: farmland,
    residential: residential
  };
});
