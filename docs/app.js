(() => {
  "use strict";

  const MAX_COMPARE = 3;
  const COMPARE_COLORS = ["#1d4ed8", "#d97706", "#7c3aed"];

  const state = {
    year: 2025,
    metric: "solde",
    panelMode: "detail", // "detail" | "compare"
    selectedCode: null,
    compareCodes: [],
    detailChartMode: "both", // "both" | "ratio"
    compareChartMode: "abs", // "abs" | "idx" | "ac"
    playing: false,
    playTimer: null,
    geojson: null,
    data: null,
    map: null,
    polygonLayer: null,
    markerLayer: null,
    markersByCode: new Map(),
    polygonsByCode: new Map(),
    chart: null,
    compareChart: null,
  };

  const els = {
    modeBadge: document.getElementById("data-mode-badge"),
    kpiActifs: document.getElementById("kpi-actifs"),
    kpiOuvertures: document.getElementById("kpi-ouvertures"),
    kpiFermetures: document.getElementById("kpi-fermetures"),
    kpiSolde: document.getElementById("kpi-solde"),
    kpiEvol: document.getElementById("kpi-evol"),
    metricSelect: document.getElementById("metric-select"),
    acNotice: document.getElementById("ac-notice"),
    legend: document.getElementById("legend"),
    // Onglets panneau
    tabDetail: document.getElementById("tab-detail"),
    tabCompare: document.getElementById("tab-compare"),
    compareCountBadge: document.getElementById("compare-count-badge"),
    viewDetail: document.getElementById("view-detail"),
    viewCompare: document.getElementById("view-compare"),
    // Vue détail
    detailEmpty: document.getElementById("detail-empty"),
    detailContent: document.getElementById("detail-content"),
    detailNom: document.getElementById("detail-nom"),
    detailMeta: document.getElementById("detail-meta"),
    detailYear: document.getElementById("detail-year"),
    detailClose: document.getElementById("detail-close"),
    btnAddToCompare: document.getElementById("btn-add-to-compare"),
    statActifs: document.getElementById("stat-actifs"),
    statSolde: document.getElementById("stat-solde"),
    statOuvertures: document.getElementById("stat-ouvertures"),
    statFermetures: document.getElementById("stat-fermetures"),
    statEvol: document.getElementById("stat-evol"),
    statAcTotal: document.getElementById("stat-ac-total"),
    statAcRatio: document.getElementById("stat-ac-ratio"),
    acMissingMsg: document.getElementById("ac-missing-msg"),
    detailChartBoth: document.getElementById("detail-chart-both"),
    detailChartRatio: document.getElementById("detail-chart-ratio"),
    detailAcChartNote: document.getElementById("detail-ac-chart-note"),
    chartCanvas: document.getElementById("commune-chart"),
    // Vue comparaison
    compareClear: document.getElementById("compare-clear"),
    compareChips: document.getElementById("compare-chips"),
    comparePickerRow: document.getElementById("compare-picker-row"),
    compareSelect: document.getElementById("compare-select"),
    compareLimitMsg: document.getElementById("compare-limit-msg"),
    compareEmpty: document.getElementById("compare-empty"),
    compareResults: document.getElementById("compare-results"),
    compareYear: document.getElementById("compare-year"),
    compareThead: document.getElementById("compare-thead"),
    compareTbody: document.getElementById("compare-tbody"),
    chartModeAbs: document.getElementById("chart-mode-abs"),
    chartModeIdx: document.getElementById("chart-mode-idx"),
    chartModeAc: document.getElementById("chart-mode-ac"),
    compareAcChartNote: document.getElementById("compare-ac-chart-note"),
    compareChartCanvas: document.getElementById("compare-chart"),
    // Timeline
    yearSlider: document.getElementById("year-slider"),
    yearDisplay: document.getElementById("selected-year-display"),
    playBtn: document.getElementById("play-btn"),
    playIcon: document.getElementById("play-icon"),
    playLabel: document.getElementById("play-label"),
  };

  function fmtInt(n) {
    return new Intl.NumberFormat("fr-FR").format(Math.round(n));
  }

  function fmtSigned(n) {
    const rounded = Math.round(n);
    if (rounded > 0) return `+${fmtInt(rounded)}`;
    return fmtInt(rounded);
  }

  function fmtEuro(n) {
    return new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency: "EUR",
      maximumFractionDigits: 0,
    }).format(n);
  }

  function getCommuneYearStats(code, year) {
    const c = state.data.communes[code];
    if (!c) return null;
    const s = c.series[String(year)];
    const s2000 = c.series["2000"];
    const evolPct =
      s2000 && s2000.a > 0 ? Math.round(((s.a - s2000.a) / s2000.a) * 1000) / 10 : 0;
    const acRatio =
      c.ac_euros && s.a > 0 ? Math.round((c.ac_euros / s.a) * 100) / 100 : null;
    return {
      ...s,
      evolPct,
      acEuros: c.ac_euros || 0,
      acRatio,
    };
  }

  function getMetricValue(code, year, metric) {
    const st = getCommuneYearStats(code, year);
    if (!st) return null;
    switch (metric) {
      case "actifs":
        return st.a;
      case "solde":
        return st.s;
      case "evolution":
        return st.e;
      case "evolution_pct":
        return st.evolPct;
      case "ac_ratio":
        return st.acRatio;
      default:
        return st.s;
    }
  }

  function getMetricColor(val, metric) {
    if (val === null || val === undefined) return "#94a3b8";

    if (metric === "actifs") {
      if (val >= 100) return "#15803d";
      if (val >= 40) return "#22c55e";
      if (val >= 15) return "#3b82f6";
      return "#64748b";
    }

    if (metric === "ac_ratio") {
      if (val >= 1000) return "#15803d";
      if (val >= 300) return "#22c55e";
      if (val > 0) return "#eab308";
      if (val < 0) return "#dc2626";
      return "#94a3b8";
    }

    const thresholdHigh = metric === "evolution_pct" ? 25 : metric === "evolution" ? 10 : 3;
    const thresholdLow = metric === "evolution_pct" ? 5 : metric === "evolution" ? 2 : 1;

    if (val >= thresholdHigh) return "#15803d";
    if (val >= thresholdLow) return "#22c55e";
    if (val <= -thresholdHigh) return "#b91c1c";
    if (val <= -thresholdLow) return "#ef4444";
    return "#94a3b8";
  }

  function getMarkerRadius(code, year, metric) {
    const st = getCommuneYearStats(code, year);
    if (!st) return 6;
    if (metric === "ac_ratio") {
      if (!st.acRatio) return 6;
      return Math.min(18, Math.max(6, 5 + Math.sqrt(Math.abs(st.acRatio)) * 0.25));
    }
    if (metric === "actifs") {
      return Math.min(20, Math.max(5, 4 + Math.sqrt(st.a) * 0.85));
    }
    const val = Math.abs(getMetricValue(code, year, metric) || 0);
    return Math.min(18, Math.max(6, 5 + Math.sqrt(val) * 1.4));
  }

  function formatMetricTooltip(code, year, metric) {
    const c = state.data.communes[code];
    const st = getCommuneYearStats(code, year);
    if (!c || !st) return "";

    let line = "";
    if (metric === "actifs") line = `${fmtInt(st.a)} établissements actifs`;
    else if (metric === "solde") line = `Solde ${year} : ${fmtSigned(st.s)} (+${st.o} / −${st.f})`;
    else if (metric === "evolution") line = `Évol. 2000–${year} : ${fmtSigned(st.e)} (${fmtSigned(st.evolPct)} %)`;
    else if (metric === "evolution_pct") line = `Évol. 2000–${year} : ${fmtSigned(st.evolPct)} % (${fmtSigned(st.e)})`;
    else if (metric === "ac_ratio") {
      line =
        st.acRatio !== null
          ? `AC / entreprise : ${fmtEuro(st.acRatio)} (AC : ${fmtEuro(st.acEuros)})`
          : `AC non renseignée · ${fmtInt(st.a)} actifs`;
    }

    return `<strong>${c.nom}</strong><br>${line}`;
  }

  function updateLegend() {
    const m = state.metric;
    let items = [];
    let title = "";

    if (m === "actifs") {
      title = "Établissements actifs";
      items = [
        { color: "#15803d", label: "100 et plus" },
        { color: "#22c55e", label: "40 à 99" },
        { color: "#3b82f6", label: "15 à 39" },
        { color: "#64748b", label: "Moins de 15" },
      ];
    } else if (m === "ac_ratio") {
      title = "AC (€) / entreprise active";
      items = [
        { color: "#15803d", label: "≥ 1 000 € / ent." },
        { color: "#22c55e", label: "300 à 999 € / ent." },
        { color: "#eab308", label: "1 à 299 € / ent." },
        { color: "#94a3b8", label: "0 € / non renseigné" },
        { color: "#dc2626", label: "AC négative" },
      ];
    } else if (m === "evolution_pct") {
      title = "Évolution depuis 2000 (%)";
      items = [
        { color: "#15803d", label: "Forte hausse (≥ +25 %)" },
        { color: "#22c55e", label: "Hausse (+5 % à +24 %)" },
        { color: "#94a3b8", label: "Stable (−4 % à +4 %)" },
        { color: "#ef4444", label: "Baisse (−5 % à −24 %)" },
        { color: "#b91c1c", label: "Forte baisse (≤ −25 %)" },
      ];
    } else {
      title = m === "solde" ? "Solde annuel (ouvertures − fermetures)" : "Évolution nette depuis 2000";
      items = [
        { color: "#15803d", label: "Forte croissance" },
        { color: "#22c55e", label: "Croissance modérée" },
        { color: "#94a3b8", label: "Neutre (autour de 0)" },
        { color: "#ef4444", label: "Baisse modérée" },
        { color: "#b91c1c", label: "Forte baisse" },
      ];
    }

    els.legend.innerHTML =
      `<div class="legend-title">${title}</div>` +
      items
        .map(
          (it) =>
            `<div class="legend-item"><span class="legend-swatch" style="background:${it.color}"></span><span>${it.label}</span></div>`
        )
        .join("");
  }

  function updateKPIs() {
    let actifs = 0;
    let ouvertures = 0;
    let fermetures = 0;
    let actifs2000 = 0;

    for (const code of Object.keys(state.data.communes)) {
      const s = state.data.communes[code].series[String(state.year)];
      const s0 = state.data.communes[code].series["2000"];
      actifs += s.a;
      ouvertures += s.o;
      fermetures += s.f;
      actifs2000 += s0.a;
    }

    const solde = ouvertures - fermetures;
    const evol = actifs - actifs2000;
    const evolPct = actifs2000 > 0 ? Math.round((evol / actifs2000) * 1000) / 10 : 0;

    document.querySelectorAll(".kpi-year").forEach((el) => {
      el.textContent = state.year;
    });

    els.kpiActifs.textContent = fmtInt(actifs);
    els.kpiOuvertures.textContent = `+${fmtInt(ouvertures)}`;
    els.kpiFermetures.textContent = `−${fmtInt(fermetures)}`;
    els.kpiSolde.textContent = fmtSigned(solde);
    els.kpiSolde.className = `kpi-value ${solde > 0 ? "text-green" : solde < 0 ? "text-red" : ""}`;
    els.kpiEvol.textContent = `${fmtSigned(evol)} (${fmtSigned(evolPct)} %)`;
    els.kpiEvol.className = `kpi-value ${evol > 0 ? "text-green" : evol < 0 ? "text-red" : ""}`;
  }

  function updateMapStyles() {
    const showAcNotice = state.metric === "ac_ratio" && !state.data.meta.has_ac;
    els.acNotice.classList.toggle("hidden", !showAcNotice);

    const compareMode = state.panelMode === "compare";

    state.polygonsByCode.forEach((layer, code) => {
      const val = getMetricValue(code, state.year, state.metric);
      const color = getMetricColor(val, state.metric);
      const cmpIdx = state.compareCodes.indexOf(code);
      const isCompared = compareMode && cmpIdx !== -1;
      const isSelected = !compareMode && state.selectedCode === code;

      let strokeColor = "#475569";
      let weight = 1;
      let fillOpacity = 0.18;

      if (isCompared) {
        strokeColor = COMPARE_COLORS[cmpIdx];
        weight = 3;
        fillOpacity = 0.34;
        layer.bringToFront();
      } else if (isSelected) {
        strokeColor = "#0f172a";
        weight = 2.5;
        fillOpacity = 0.35;
        layer.bringToFront();
      }

      layer.setStyle({
        color: strokeColor,
        weight,
        fillColor: color,
        fillOpacity,
      });
    });

    state.markersByCode.forEach((marker, code) => {
      const val = getMetricValue(code, state.year, state.metric);
      const color = getMetricColor(val, state.metric);
      const radius = getMarkerRadius(code, state.year, state.metric);
      const cmpIdx = state.compareCodes.indexOf(code);
      const isCompared = compareMode && cmpIdx !== -1;
      const isSelected = !compareMode && state.selectedCode === code;

      marker.setStyle({
        radius,
        fillColor: color,
        color: isCompared ? COMPARE_COLORS[cmpIdx] : isSelected ? "#0f172a" : "#ffffff",
        weight: isCompared ? 3 : isSelected ? 2.5 : 1.5,
        fillOpacity: 0.9,
      });
      marker.setTooltipContent(formatMetricTooltip(code, state.year, state.metric));
    });

    updateLegend();
  }

  function renderCommuneChart(code) {
    const c = state.data.communes[code];
    const years = state.data.meta.annees;
    const acEuros = c.ac_euros || 0;
    const actifsSeries = years.map((y) => c.series[String(y)].a);
    const acFlatSeries = years.map(() => acEuros);
    const acRatioSeries = years.map((y) => {
      const a = c.series[String(y)].a;
      return a > 0 ? Math.round((acEuros / a) * 100) / 100 : 0;
    });

    els.detailAcChartNote.classList.toggle("hidden", acEuros !== 0);

    if (state.chart) {
      state.chart.destroy();
      state.chart = null;
    }

    const isRatio = state.detailChartMode === "ratio";

    if (isRatio) {
      state.chart = new Chart(els.chartCanvas, {
        type: "line",
        data: {
          labels: years,
          datasets: [
            {
              label: "AC / entreprise active (€)",
              data: acRatioSeries,
              borderColor: "#d97706",
              backgroundColor: "rgba(217, 119, 6, 0.12)",
              fill: true,
              tension: 0.25,
              pointBackgroundColor: years.map((y) => (y === state.year ? "#b91c1c" : "#d97706")),
              pointRadius: years.map((y) => (y === state.year ? 6 : 2.5)),
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          plugins: {
            legend: {
              position: "bottom",
              labels: { boxWidth: 10, font: { size: 11 } },
            },
            tooltip: {
              callbacks: {
                label: (ctx) =>
                  `${fmtEuro(ctx.parsed.y)} / ent. (AC fixe : ${fmtEuro(acEuros)})`,
              },
            },
          },
          scales: {
            x: { ticks: { maxTicksLimit: 7, font: { size: 11 } } },
            y: {
              beginAtZero: true,
              ticks: {
                font: { size: 11 },
                callback: (v) => `${fmtInt(v)} €`,
              },
            },
          },
        },
      });
      return;
    }

    state.chart = new Chart(els.chartCanvas, {
      type: "line",
      data: {
        labels: years,
        datasets: [
          {
            label: "Établissements actifs",
            data: actifsSeries,
            yAxisID: "y",
            borderColor: "#1d4ed8",
            backgroundColor: "rgba(29, 78, 216, 0.1)",
            fill: true,
            tension: 0.25,
            pointBackgroundColor: years.map((y) => (y === state.year ? "#b91c1c" : "#1d4ed8")),
            pointRadius: years.map((y) => (y === state.year ? 6 : 2.5)),
          },
          {
            label: "AC annuelle figée (€)",
            data: acFlatSeries,
            yAxisID: "y1",
            borderColor: "#d97706",
            backgroundColor: "#d97706",
            borderDash: [6, 4],
            borderWidth: 2,
            fill: false,
            pointRadius: 0,
            pointHoverRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            position: "bottom",
            labels: { boxWidth: 12, font: { size: 11 } },
          },
          tooltip: {
            callbacks: {
              label: (ctx) =>
                ctx.dataset.yAxisID === "y1"
                  ? `AC annuelle : ${fmtEuro(ctx.parsed.y)}`
                  : `${ctx.parsed.y} établissements actifs`,
            },
          },
        },
        scales: {
          x: {
            ticks: { maxTicksLimit: 7, font: { size: 11 } },
          },
          y: {
            type: "linear",
            position: "left",
            beginAtZero: true,
            ticks: { precision: 0, font: { size: 11 }, color: "#1d4ed8" },
          },
          y1: {
            type: "linear",
            position: "right",
            beginAtZero: true,
            grid: { drawOnChartArea: false },
            ticks: {
              font: { size: 10 },
              color: "#b45309",
              callback: (v) => `${fmtInt(v)} €`,
            },
          },
        },
      },
    });
  }

  function updateDetailPanel() {
    if (!state.selectedCode) {
      els.detailEmpty.classList.remove("hidden");
      els.detailContent.classList.add("hidden");
      return;
    }

    const c = state.data.communes[state.selectedCode];
    const st = getCommuneYearStats(state.selectedCode, state.year);
    if (!c || !st) return;

    els.detailEmpty.classList.add("hidden");
    els.detailContent.classList.remove("hidden");

    els.detailNom.textContent = c.nom;
    els.detailMeta.textContent = `Code INSEE ${state.selectedCode} · ${fmtInt(c.population || 0)} hab.`;
    els.detailYear.textContent = state.year;

    const inCompare = state.compareCodes.includes(state.selectedCode);
    if (inCompare) {
      els.btnAddToCompare.textContent = `Voir dans le comparateur (${state.compareCodes.length}/${MAX_COMPARE})`;
      els.btnAddToCompare.classList.add("is-added");
    } else if (state.compareCodes.length >= MAX_COMPARE) {
      els.btnAddToCompare.textContent = `Comparateur plein (${MAX_COMPARE}/${MAX_COMPARE}) — Ouvrir`;
      els.btnAddToCompare.classList.add("is-added");
    } else {
      els.btnAddToCompare.textContent = "+ Comparer cette commune";
      els.btnAddToCompare.classList.remove("is-added");
    }

    els.statActifs.textContent = fmtInt(st.a);
    els.statSolde.textContent = fmtSigned(st.s);
    els.statSolde.className = `stat-value ${st.s > 0 ? "text-green" : st.s < 0 ? "text-red" : ""}`;
    els.statOuvertures.textContent = `+${fmtInt(st.o)}`;
    els.statFermetures.textContent = `−${fmtInt(st.f)}`;
    els.statEvol.textContent = `${fmtSigned(st.e)} (${fmtSigned(st.evolPct)} %)`;
    els.statEvol.className = `stat-value ${st.e > 0 ? "text-green" : st.e < 0 ? "text-red" : ""}`;

    if (st.acEuros !== 0) {
      els.statAcTotal.textContent = fmtEuro(st.acEuros);
      els.statAcRatio.textContent =
        st.acRatio !== null ? `${fmtEuro(st.acRatio)} / entreprise` : "—";
      els.acMissingMsg.classList.add("hidden");
    } else {
      els.statAcTotal.textContent = "0 €";
      els.statAcRatio.textContent = "—";
      els.acMissingMsg.classList.remove("hidden");
    }

    if (state.panelMode === "detail") {
      renderCommuneChart(state.selectedCode);
    }
  }

  function populateCompareSelect() {
    const sorted = Object.entries(state.data.communes).sort((a, b) =>
      a[1].nom.localeCompare(b[1].nom, "fr")
    );
    const options = ['<option value="">+ Ajouter une commune…</option>'];
    for (const [code, c] of sorted) {
      if (state.compareCodes.includes(code)) continue;
      options.push(`<option value="${code}">${c.nom}</option>`);
    }
    els.compareSelect.innerHTML = options.join("");
  }

  function renderCompareChart() {
    const years = state.data.meta.annees;
    const mode = state.compareChartMode; // "abs" | "idx" | "ac"
    const isIdx = mode === "idx";
    const isAc = mode === "ac";

    const anyAc = state.compareCodes.some(
      (code) => (state.data.communes[code].ac_euros || 0) !== 0
    );
    els.compareAcChartNote.classList.toggle("hidden", !isAc || anyAc);

    const datasets = state.compareCodes.map((code, idx) => {
      const c = state.data.communes[code];
      const base = c.series["2000"].a || 1;
      const acEuros = c.ac_euros || 0;
      const color = COMPARE_COLORS[idx];
      const series = years.map((y) => {
        const val = c.series[String(y)].a;
        if (isIdx) return Math.round((val / base) * 1000) / 10;
        if (isAc) return val > 0 ? Math.round((acEuros / val) * 100) / 100 : 0;
        return val;
      });
      return {
        label: c.nom,
        data: series,
        borderColor: color,
        backgroundColor: color,
        fill: false,
        tension: 0.25,
        pointRadius: years.map((y) => (y === state.year ? 5.5 : 2)),
        pointBackgroundColor: color,
        borderWidth: 2.2,
      };
    });

    if (state.compareChart) {
      state.compareChart.destroy();
      state.compareChart = null;
    }

    state.compareChart = new Chart(els.compareChartCanvas, {
      type: "line",
      data: { labels: years, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            position: "bottom",
            labels: { boxWidth: 10, font: { size: 11 } },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                if (isIdx) return `${ctx.dataset.label} : indice ${ctx.parsed.y}`;
                if (isAc) {
                  const code = state.compareCodes[ctx.datasetIndex];
                  const ac = state.data.communes[code].ac_euros || 0;
                  return `${ctx.dataset.label} : ${fmtEuro(ctx.parsed.y)} / ent. (AC : ${fmtEuro(ac)})`;
                }
                return `${ctx.dataset.label} : ${ctx.parsed.y} actifs`;
              },
            },
          },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 7, font: { size: 11 } } },
          y: {
            beginAtZero: !isIdx,
            ticks: {
              precision: 0,
              font: { size: 11 },
              callback: (v) => (isAc ? `${fmtInt(v)} €` : fmtInt(v)),
            },
          },
        },
      },
    });
  }

  function updateComparePanel() {
    const count = state.compareCodes.length;
    els.compareCountBadge.textContent = `${count}/${MAX_COMPARE}`;
    els.compareClear.classList.toggle("hidden", count === 0);

    // Chips
    els.compareChips.innerHTML = state.compareCodes
      .map((code, idx) => {
        const c = state.data.communes[code];
        const color = COMPARE_COLORS[idx];
        return `
          <span class="compare-chip" style="border-color:${color}">
            <span class="chip-dot" style="background:${color}"></span>
            <span>${c.nom}</span>
            <button class="chip-remove" type="button" data-code="${code}" title="Retirer ${c.nom}" aria-label="Retirer ${c.nom}">✕</button>
          </span>`;
      })
      .join("");

    els.compareChips.querySelectorAll(".chip-remove").forEach((btn) => {
      btn.addEventListener("click", () => removeCompareCommune(btn.dataset.code));
    });

    const isFull = count >= MAX_COMPARE;
    els.comparePickerRow.classList.toggle("hidden", isFull);
    els.compareLimitMsg.classList.toggle("hidden", !isFull);
    if (!isFull) {
      populateCompareSelect();
    }

    const ready = count >= 2;
    els.compareEmpty.classList.toggle("hidden", ready);
    els.compareResults.classList.toggle("hidden", !ready);

    if (!ready) return;

    els.compareYear.textContent = state.year;

    // En-tête du tableau
    els.compareThead.innerHTML =
      `<tr><th>Indicateur</th>` +
      state.compareCodes
        .map((code, idx) => {
          const c = state.data.communes[code];
          const color = COMPARE_COLORS[idx];
          return `<th><span class="th-commune"><span class="chip-dot" style="background:${color}"></span>${c.nom}</span></th>`;
        })
        .join("") +
      `</tr>`;

    const statsList = state.compareCodes.map((code) => ({
      commune: state.data.communes[code],
      st: getCommuneYearStats(code, state.year),
    }));

    const rows = [
      {
        label: `Actifs (${state.year})`,
        cells: statsList.map(({ st }) => `<strong>${fmtInt(st.a)}</strong>`),
      },
      {
        label: "Ouvertures",
        cells: statsList.map(({ st }) => `<span class="text-green">+${fmtInt(st.o)}</span>`),
      },
      {
        label: "Fermetures",
        cells: statsList.map(({ st }) => `<span class="text-red">−${fmtInt(st.f)}</span>`),
      },
      {
        label: "Solde annuel",
        cells: statsList.map(({ st }) => {
          const cls = st.s > 0 ? "text-green" : st.s < 0 ? "text-red" : "";
          return `<strong class="${cls}">${fmtSigned(st.s)}</strong>`;
        }),
      },
      {
        label: "Évol. 2000 (net)",
        cells: statsList.map(({ st }) => {
          const cls = st.e > 0 ? "text-green" : st.e < 0 ? "text-red" : "";
          return `<strong class="${cls}">${fmtSigned(st.e)}</strong>`;
        }),
      },
      {
        label: "Évol. 2000 (%)",
        cells: statsList.map(({ st }) => {
          const cls = st.evolPct > 0 ? "text-green" : st.evolPct < 0 ? "text-red" : "";
          return `<strong class="${cls}">${fmtSigned(st.evolPct)} %</strong>`;
        }),
      },
      {
        label: "Population",
        cells: statsList.map(({ commune }) => fmtInt(commune.population || 0)),
      },
      {
        label: "AC annuelle",
        cells: statsList.map(({ st }) => (st.acEuros !== 0 ? fmtEuro(st.acEuros) : "0 €")),
      },
      {
        label: "AC / entreprise",
        cells: statsList.map(({ st }) => (st.acRatio !== null ? fmtEuro(st.acRatio) : "—")),
      },
    ];

    els.compareTbody.innerHTML = rows
      .map(
        (r) =>
          `<tr><td>${r.label}</td>${r.cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`
      )
      .join("");

    if (state.panelMode === "compare") {
      renderCompareChart();
    }
  }

  function addCompareCommune(code) {
    if (!code || state.compareCodes.includes(code)) return;
    if (state.compareCodes.length >= MAX_COMPARE) return;
    state.compareCodes.push(code);
    updateComparePanel();
    updateDetailPanel();
    updateMapStyles();
  }

  function removeCompareCommune(code) {
    state.compareCodes = state.compareCodes.filter((c) => c !== code);
    updateComparePanel();
    updateDetailPanel();
    updateMapStyles();
  }

  function toggleCompareCommune(code) {
    if (state.compareCodes.includes(code)) {
      removeCompareCommune(code);
    } else {
      addCompareCommune(code);
    }
  }

  function setPanelMode(mode) {
    state.panelMode = mode;
    const isCompare = mode === "compare";
    els.tabDetail.classList.toggle("active", !isCompare);
    els.tabDetail.setAttribute("aria-selected", String(!isCompare));
    els.tabCompare.classList.toggle("active", isCompare);
    els.tabCompare.setAttribute("aria-selected", String(isCompare));
    els.viewDetail.classList.toggle("hidden", isCompare);
    els.viewCompare.classList.toggle("hidden", !isCompare);

    updateMapStyles();
    if (isCompare) {
      updateComparePanel();
    } else {
      updateDetailPanel();
    }
  }

  function handleCommuneClick(code) {
    if (state.panelMode === "compare") {
      toggleCompareCommune(code);
    } else {
      state.selectedCode = code;
      updateMapStyles();
      updateDetailPanel();
    }
  }

  function setYear(year) {
    state.year = Number(year);
    els.yearSlider.value = String(state.year);
    els.yearDisplay.textContent = String(state.year);
    updateKPIs();
    updateMapStyles();
    updateDetailPanel();
    if (state.compareCodes.length >= 2) {
      updateComparePanel();
    }
  }

  function stopPlayback() {
    state.playing = false;
    if (state.playTimer) {
      clearInterval(state.playTimer);
      state.playTimer = null;
    }
    els.playIcon.textContent = "▶";
    els.playLabel.textContent = "Lecture";
  }

  function togglePlayback() {
    if (state.playing) {
      stopPlayback();
      return;
    }
    state.playing = true;
    els.playIcon.textContent = "⏸";
    els.playLabel.textContent = "Pause";

    if (state.year >= 2025) {
      setYear(2000);
    }

    state.playTimer = setInterval(() => {
      if (state.year >= 2025) {
        stopPlayback();
      } else {
        setYear(state.year + 1);
      }
    }, 650);
  }

  function initMap() {
    state.map = L.map("map", { zoomControl: true }).setView([50.103, 2.851], 11);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(state.map);

    state.polygonLayer = L.geoJSON(state.geojson, {
      onEachFeature: (feature, layer) => {
        const code = feature.properties.code;
        state.polygonsByCode.set(code, layer);
        layer.on("click", () => handleCommuneClick(code));
      },
    }).addTo(state.map);

    state.markerLayer = L.layerGroup().addTo(state.map);

    for (const [code, commune] of Object.entries(state.data.communes)) {
      const marker = L.circleMarker(commune.centroid, {
        radius: 8,
        fillOpacity: 0.9,
      });
      marker.bindTooltip("", { direction: "top", offset: [0, -6] });
      marker.on("click", () => handleCommuneClick(code));
      marker.addTo(state.markerLayer);
      state.markersByCode.set(code, marker);
    }

    const bounds = state.polygonLayer.getBounds();
    if (bounds.isValid()) {
      state.map.fitBounds(bounds, { padding: [24, 24] });
    }

    setTimeout(() => {
      state.map.invalidateSize();
    }, 150);
    window.addEventListener("resize", () => state.map.invalidateSize());
  }

  async function init() {
    const [geojsonResp, dataResp] = await Promise.all([
      fetch("data/communes_contours.geojson"),
      fetch("data/donnees_sud_artois.json"),
    ]);

    state.geojson = await geojsonResp.json();
    state.data = await dataResp.json();

    if (state.data.meta.mode === "mock") {
      els.modeBadge.textContent = "Données simulées (--mock)";
      els.modeBadge.className = "badge badge-mock";
    } else {
      els.modeBadge.textContent = "Données Sirene (Insee)";
      els.modeBadge.className = "badge badge-real";
    }

    initMap();
    populateCompareSelect();
    setYear(2025);

    els.metricSelect.addEventListener("change", (e) => {
      state.metric = e.target.value;
      updateMapStyles();
    });

    els.yearSlider.addEventListener("input", (e) => {
      if (state.playing) stopPlayback();
      setYear(e.target.value);
    });

    els.playBtn.addEventListener("click", togglePlayback);

    els.detailClose.addEventListener("click", () => {
      state.selectedCode = null;
      updateMapStyles();
      updateDetailPanel();
    });

    els.tabDetail.addEventListener("click", () => setPanelMode("detail"));
    els.tabCompare.addEventListener("click", () => setPanelMode("compare"));

    els.btnAddToCompare.addEventListener("click", () => {
      if (state.selectedCode && !state.compareCodes.includes(state.selectedCode)) {
        addCompareCommune(state.selectedCode);
      }
      setPanelMode("compare");
    });

    els.compareSelect.addEventListener("change", (e) => {
      if (e.target.value) {
        addCompareCommune(e.target.value);
        e.target.value = "";
      }
    });

    els.compareClear.addEventListener("click", () => {
      state.compareCodes = [];
      updateComparePanel();
      updateDetailPanel();
      updateMapStyles();
    });

    els.detailChartBoth.addEventListener("click", () => {
      state.detailChartMode = "both";
      els.detailChartBoth.classList.add("active");
      els.detailChartRatio.classList.remove("active");
      if (state.selectedCode) renderCommuneChart(state.selectedCode);
    });

    els.detailChartRatio.addEventListener("click", () => {
      state.detailChartMode = "ratio";
      els.detailChartRatio.classList.add("active");
      els.detailChartBoth.classList.remove("active");
      if (state.selectedCode) renderCommuneChart(state.selectedCode);
    });

    function setCompareChartMode(mode) {
      state.compareChartMode = mode;
      els.chartModeAbs.classList.toggle("active", mode === "abs");
      els.chartModeIdx.classList.toggle("active", mode === "idx");
      els.chartModeAc.classList.toggle("active", mode === "ac");
      if (state.compareCodes.length >= 2) renderCompareChart();
    }

    els.chartModeAbs.addEventListener("click", () => setCompareChartMode("abs"));
    els.chartModeIdx.addEventListener("click", () => setCompareChartMode("idx"));
    els.chartModeAc.addEventListener("click", () => setCompareChartMode("ac"));
  }

  init().catch((err) => {
    console.error("Erreur lors du chargement de l'application :", err);
    els.modeBadge.textContent = "Erreur de chargement";
  });
})();
