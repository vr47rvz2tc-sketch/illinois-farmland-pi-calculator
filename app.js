/* UI for the Illinois Farmland PI & Property Tax Calculator. Depends on calc-core.js. */
(function () {
  "use strict";
  var C = window.ILFarmCalc;
  if (!C) return;

  var $ = function (id) { return document.getElementById(id); };
  var usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var num2 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var num1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 1 });

  function money(n) { return n === null || n === undefined || !isFinite(n) ? "\u2014" : usd.format(n); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /* ---------- Tabs ---------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll('[role="tab"]'));
  function selectTab(tab, focus) {
    tabs.forEach(function (t) {
      var on = t === tab;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      var panel = $(t.getAttribute("aria-controls"));
      if (panel) panel.hidden = !on;
    });
    if (focus) tab.focus();
  }
  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { selectTab(t, false); });
    t.addEventListener("keydown", function (e) {
      var j = null;
      if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
      if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
      if (e.key === "Home") j = 0;
      if (e.key === "End") j = tabs.length - 1;
      if (j !== null) { e.preventDefault(); selectTab(tabs[j], true); }
    });
  });
  if (location.hash === "#residential") selectTab($("tab-residential"), false);

  /* ---------- Soil rows ---------- */
  var rowsEl = $("soil-rows");
  var tpl = $("soil-row-template");
  var rowSeq = 0;

  function renumber() {
    var rows = rowsEl.querySelectorAll(".soil-row");
    Array.prototype.forEach.call(rows, function (row, i) {
      var n = i + 1;
      row.querySelector(".row-num").textContent = "Row " + n;
      [[".in-parcel", "Parcel, row "], [".in-soil", "Soil ID, row "], [".in-use", "Land use, row "], [".in-pi", "Adjusted PI, row "], [".in-acres", "Acres, row "]].forEach(function (p) {
        row.querySelector(p[0]).setAttribute("aria-label", p[1] + n);
      });
      row.querySelector(".remove-row").setAttribute("aria-label", "Remove soil row " + n);
    });
    var removeBtns = rowsEl.querySelectorAll(".remove-row");
    Array.prototype.forEach.call(removeBtns, function (b) { b.disabled = rows.length <= 1; });
  }

  function addRow(data) {
    rowSeq++;
    var frag = tpl.content.cloneNode(true);
    var row = frag.querySelector(".soil-row");
    row.dataset.rowId = String(rowSeq);
    if (data) {
      if (data.parcel) row.querySelector(".in-parcel").value = data.parcel;
      if (data.soil) row.querySelector(".in-soil").value = data.soil;
      if (data.landUse) row.querySelector(".in-use").value = data.landUse;
      if (data.pi !== undefined && data.pi !== null) row.querySelector(".in-pi").value = data.pi;
      if (data.acres !== undefined && data.acres !== null) row.querySelector(".in-acres").value = data.acres;
    }
    rowsEl.appendChild(frag);
    syncPiDisabled(row);
    renumber();
    return row;
  }

  function syncPiDisabled(row) {
    var use = row.querySelector(".in-use").value;
    var pi = row.querySelector(".in-pi");
    var waste = use === "wasteland_contrib" || use === "wasteland_noncontrib";
    pi.disabled = waste;
    pi.placeholder = waste ? "n/a" : "82\u2013130";
  }

  function readRows() {
    return Array.prototype.map.call(rowsEl.querySelectorAll(".soil-row"), function (row) {
      return {
        parcel: row.querySelector(".in-parcel").value,
        soil: row.querySelector(".in-soil").value,
        landUse: row.querySelector(".in-use").value,
        pi: row.querySelector(".in-pi").value,
        acres: row.querySelector(".in-acres").value
      };
    });
  }

  rowsEl.addEventListener("click", function (e) {
    var btn = e.target.closest(".remove-row");
    if (!btn) return;
    if (rowsEl.querySelectorAll(".soil-row").length <= 1) return;
    btn.closest(".soil-row").remove();
    renumber();
    calculateFarm(false);
  });
  rowsEl.addEventListener("change", function (e) {
    if (e.target.classList.contains("in-use")) syncPiDisabled(e.target.closest(".soil-row"));
  });

  $("add-row").addEventListener("click", function () {
    var rows = rowsEl.querySelectorAll(".soil-row");
    var last = rows[rows.length - 1];
    var row = addRow({ parcel: last ? last.querySelector(".in-parcel").value : "" });
    row.querySelector(".in-pi").focus();
  });

  // Example adapted from the IDOR Publication 122 individual soil weighting example (2026 certified values).
  var EXAMPLE = [
    { parcel: "Parcel A", soil: "17", landUse: "cropland", pi: 105, acres: 28 },
    { parcel: "Parcel A", soil: "43", landUse: "cropland", pi: 126, acres: 35 },
    { parcel: "Parcel A", soil: "119D", landUse: "cropland", pi: 93, acres: 1 },
    { parcel: "Parcel A", soil: "280B", landUse: "cropland", pi: 107, acres: 14 },
    { parcel: "Parcel A", soil: "280C2", landUse: "cropland", pi: 100, acres: 5 },
    { parcel: "Parcel A", soil: "43", landUse: "pasture", pi: 126, acres: 1 },
    { parcel: "Parcel A", soil: "74", landUse: "pasture", pi: 120, acres: 12 },
    { parcel: "Parcel A", soil: "8F", landUse: "pasture", pi: 58, acres: 4 },
    { parcel: "Parcel B", soil: "43", landUse: "other", pi: 126, acres: 4 },
    { parcel: "Parcel B", soil: "280C2", landUse: "other", pi: 100, acres: 3 }
  ];
  $("load-example").addEventListener("click", function () {
    rowsEl.innerHTML = "";
    EXAMPLE.forEach(addRow);
    calculateFarm(true);
  });
  $("clear-rows").addEventListener("click", function () {
    rowsEl.innerHTML = "";
    addRow();
    $("farm-results").hidden = true;
    $("farm-errors").hidden = true;
  });

  /* ---------- County quick-fill ---------- */
  function wireCounty(selectId, rateId, recalc) {
    var sel = $(selectId), rate = $(rateId);
    sel.addEventListener("change", function () {
      var c = C.COUNTIES[sel.value];
      if (c) { rate.value = c.rate.toFixed(1); recalc(); }
      else if (sel.value === "custom") { rate.focus(); rate.select(); }
    });
    rate.addEventListener("input", function () {
      var c = C.COUNTIES[sel.value];
      if (c && Number(rate.value) !== c.rate) sel.value = "custom";
      if (!sel.value && rate.value !== "") sel.value = "custom";
    });
  }

  /* ---------- Farmland calculation ---------- */
  function showErrors(el, errors) {
    if (!errors.length) { el.hidden = true; el.innerHTML = ""; return; }
    el.innerHTML = "<ul>" + errors.map(function (m) { return "<li>" + esc(m) + "</li>"; }).join("") + "</ul>";
    el.hidden = false;
  }

  function calculateFarm(showEmptyError) {
    var res = C.farmland(readRows(), $("farm-rate").value);
    var errors = res.errors.slice();
    if (!res.rows.length && !errors.length && showEmptyError) errors.push("Add at least one soil row with a PI and acres.");
    showErrors($("farm-errors"), errors);
    if (!res.rows.length || errors.length) { $("farm-results").hidden = true; return res; }

    $("farm-tax").textContent = money(res.tax);
    $("farm-eav").textContent = money(res.totalEav);
    $("farm-acres").textContent = num2.format(res.totalAcres);
    $("farm-wpi").textContent = res.weightedPi === null ? "\u2014" : num1.format(res.weightedPi);
    $("farm-tax-acre").textContent = money(res.taxPerAcre);
    $("farm-eav-acre").textContent = money(res.eavPerAcre);

    var notes = [];
    $("farm-breakdown-body").innerHTML = res.rows.map(function (r) {
      var flags = "";
      if (r.belowTable) { flags = ' <span class="small muted">(below PI 82)</span>'; }
      if (r.floorApplied) { flags += ' <span class="small muted">(minimum)</span>'; }
      return "<tr><td>" + esc(r.parcel) + "</td><td class=\"col-soil\">" + esc(r.soil || "\u2014") + "</td><td>" + esc(r.landUseLabel) + flags + "</td><td class=\"num\">" +
        (r.pi === null ? "\u2014" : num1.format(r.pi)) + "</td><td class=\"num\">" + num2.format(r.acres) + "</td><td class=\"num col-peracre\">" + money(r.eavPerAcre) + "</td><td class=\"num\">" + money(r.eav) + "</td></tr>";
    }).join("");
    $("farm-foot-acres").textContent = num2.format(res.totalAcres);
    var foot = document.querySelector("#farm-breakdown .foot-label");
    if (foot) foot.colSpan = window.matchMedia("(max-width: 639px)").matches ? 3 : 4;
    $("farm-foot-eav").textContent = money(res.totalEav);

    var pw = $("farm-parcels-wrap");
    if (res.parcels.length > 1) {
      $("farm-parcels-body").innerHTML = res.parcels.map(function (p) {
        return "<tr><td>" + esc(p.parcel) + "</td><td class=\"num\">" + num2.format(p.acres) + "</td><td class=\"num col-wpi\">" + (p.weightedPi === null ? "\u2014" : num1.format(p.weightedPi)) +
          "</td><td class=\"num\">" + money(p.eav) + "</td><td class=\"num\">" + money(p.tax) + "</td></tr>";
      }).join("");
      pw.hidden = false;
    } else { pw.hidden = true; }

    $("farm-byuse-body").innerHTML = Object.keys(C.LAND_USES).filter(function (k) { return res.byUse[k].acres > 0; }).map(function (k) {
      return "<tr><td>" + esc(C.LAND_USES[k].label) + "</td><td class=\"num\">" + num2.format(res.byUse[k].acres) + "</td><td class=\"num\">" + money(res.byUse[k].eav) + "</td></tr>";
    }).join("");

    notes.push("Tax = total EAV \u00d7 " + num2.format(res.ratePct) + "% composite rate.");
    if (res.rows.some(function (r) { return r.belowTable; })) notes.push("Rows with a PI below 82 use the IDOR Publication 122 step-down method, with the statutory minimum.");
    notes.push("Weighted average PI is weighted by acres across rows that use a PI. Farm buildings, homesites, and roads are not included here; use the homesite tab for a residence.");
    notes.push("Estimate only, based on 2026 certified values (assessment year 2026 taxes are generally billed in 2027).");
    $("farm-notes").textContent = notes.join(" ");
    $("farm-results").hidden = false;
    return res;
  }

  $("farm-form").addEventListener("submit", function (e) { e.preventDefault(); calculateFarm(true); });
  wireCounty("farm-county", "farm-rate", function () { calculateFarm(false); });

  /* ---------- Residential ---------- */
  function calculateRes() {
    var res = C.residential({
      marketValue: $("res-market").value,
      general: $("res-general").value,
      senior: $("res-senior").value,
      otherExemption: $("res-other").value,
      ratePct: $("res-rate").value
    });
    showErrors($("res-errors"), res.errors);
    if (!res.ok) { $("res-results").hidden = true; return res; }
    $("res-annual").textContent = money(res.annualTax);
    $("res-monthly").textContent = money(res.monthlyTax);
    $("res-eav").textContent = money(res.eav);
    $("res-exemptions").textContent = money(res.exemptionsApplied);
    $("res-taxable").textContent = money(res.taxableEav);
    $("res-effective").textContent = res.effectiveRatePct === null ? "\u2014" : res.effectiveRatePct.toFixed(2) + "%";
    $("res-results").hidden = false;
    return res;
  }
  $("res-form").addEventListener("submit", function (e) { e.preventDefault(); calculateRes(); });
  wireCounty("res-county", "res-rate", function () { if ($("res-market").value !== "") calculateRes(); });

  /* ---------- PI lookup table ---------- */
  function buildPiTables() {
    var host = $("pi-tables");
    var pis = Object.keys(C.CERTIFIED_2026).map(Number).sort(function (a, b) { return a - b; });
    // One column on phones/tablets; two side-by-side columns on wide screens so every column fits.
    var wide = window.matchMedia("(min-width: 900px)").matches;
    var groups = wide ? [pis.slice(0, 25), pis.slice(25)] : [pis];
    host.innerHTML = groups.map(function (g) {
      return '<div class="table-scroll"><table class="pi-table"><thead><tr><th class="num">PI</th><th class="num">Cropland EAV/acre</th><th class="num">Pasture (1/3)</th><th class="num">Other (1/6)</th></tr></thead><tbody>' +
        g.map(function (pi) {
          return '<tr data-pi="' + pi + '"><td class="num">' + pi + (pi === 111 ? ' <span class="small">(median)</span>' : "") + '</td><td class="num">' + money(C.CERTIFIED_2026[pi]) +
            '</td><td class="num">' + money(C.eavPerAcre(pi, "pasture")) + '</td><td class="num">' + money(C.eavPerAcre(pi, "other")) + "</td></tr>";
        }).join("") + "</tbody></table></div>";
    }).join("");
  }
  function filterPi() {
    var v = $("pi-search").value.trim();
    var rows = document.querySelectorAll("#pi-tables tr[data-pi]");
    var match = null;
    Array.prototype.forEach.call(rows, function (tr) {
      var hit = v !== "" && tr.dataset.pi === String(Number(v));
      tr.classList.toggle("hl", hit);
      if (hit) match = tr;
    });
    var status = $("pi-search-status");
    if (v === "") { status.textContent = ""; return; }
    if (match) {
      var pi = Number(v);
      status.textContent = "PI " + pi + ": cropland " + money(C.CERTIFIED_2026[pi]) + ", pasture " + money(C.eavPerAcre(pi, "pasture")) + ", other farmland " + money(C.eavPerAcre(pi, "other")) + " per acre.";
      $("pi-lookup-details").open = true;
    } else {
      status.textContent = "No certified 2026 value is listed for PI " + v + ". The certified table covers PI 82 through 130.";
    }
  }
  buildPiTables();
  var piMq = window.matchMedia("(min-width: 900px)");
  var onPiMq = function () { buildPiTables(); filterPi(); };
  if (piMq.addEventListener) piMq.addEventListener("change", onPiMq); else if (piMq.addListener) piMq.addListener(onPiMq);
  $("pi-search").addEventListener("input", filterPi);
  $("pi-search-clear").addEventListener("click", function () { $("pi-search").value = ""; filterPi(); $("pi-search").focus(); });

  /* ---------- init ---------- */
  addRow({ landUse: "cropland" });
  addRow({ landUse: "cropland" });
})();
