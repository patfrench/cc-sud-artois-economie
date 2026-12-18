(() => {
  "use strict";

  const state = {
    year: 2025,
    metric: "solde",
    selectedCode: null,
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
    detailEmpty: document.getElementById("detail-empty"),
    detailContent: document.getElementById("detail-content"),
    detailNom: document.getElementById("detail-nom"),
    detailMeta: document.getElementById("detail-meta"),
    detailYear: document.getElementById("detail-year"),
    detailClose: document.getElementById("detail-close"),
    statActifs: document.getElementById("stat-actifs"),
    statSolde: document.getElementById("stat-solde"),
    statOuvertures: document.getElementById("stat-ouvertures"),
    statFermetures: document.getElementById("stat-fermetures"),
    statEvol: document.getElementById("stat-evol"),
    statAcTotal: document.getElementById("stat-ac-total"),
    statAcRatio: document.getElementById("stat-ac-ratio"),
    acMissingMsg: document.getElementById("ac-missing-msg"),
    yearSlider: document.getElementById("year-slider"),
    yearDisplay: document.getElementById("selected-year-display"),
    playBtn: document.getElementById("play-btn"),
    playIcon: document.getElementById("play-icon"),
    playLabel: document.getElementById("play-label"),
    chartCanvas: document.getElementById("commune-chart"),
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

    // Échelles divergentes rouge -> gris -> vert (solde, évolution, évolution %)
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

    state.polygonsByCode.forEach((layer, code) => {
      const val = getMetricValue(code, state.year, state.metric);
      const color = getMetricColor(val, state.metric);
      const isSelected = state.selectedCode === code;
      layer.setStyle({
        color: isSelected ? "#0f172a" : "#475569",
        weight: isSelected ? 2.5 : 1,
        fillColor: color,
        fillOpacity: isSelected ? 0.35 : 0.18,
      });
    });

    state.markersByCode.forEach((marker, code) => {
      const val = getMetricValue(code, state.year, state.metric);
      const color = getMetricColor(val, state.metric);
      const radius = getMarkerRadius(code, state.year, state.metric);
      marker.setStyle({
        radius,
        fillColor: color,
        color: state.selectedCode === code ? "#0f172a" : "#ffffff",
        weight: state.selectedCode === code ? 2.5 : 1.5,
        fillOpacity: 0.9,
      });
      marker.setTooltipContent(formatMetricTooltip(code, state.year, state.metric));
    });

    updateLegend();
  }

  function renderCommuneChart(code) {
    const c = state.data.communes[code];
    const years = state.data.meta.annees;
    const actifsSeries = years.map((y) => c.series[String(y)].a);

    const pointColors = years.map((y) => (y === state.year ? "#b91c1c" : "#1d4ed8"));
    const pointRadii = years.map((y) => (y === state.year ? 6 : 2.5));

    if (state.chart) {
      state.chart.data.labels = years;
      state.chart.data.datasets[0].data = actifsSeries;
      state.chart.data.datasets[0].pointBackgroundColor = pointColors;
      state.chart.data.datasets[0].pointRadius = pointRadii;
      state.chart.update("none");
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
            borderColor: "#1d4ed8",
            backgroundColor: "rgba(29, 78, 216, 0.1)",
            fill: true,
            tension: 0.25,
            pointBackgroundColor: pointColors,
            pointRadius: pointRadii,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `${ctx.parsed.y} établissements actifs`,
            },
          },
        },
        scales: {
          x: {
            ticks: { maxTicksLimit: 7, font: { size: 11 } },
          },
          y: {
            beginAtZero: true,
            ticks: { precision: 0, font: { size: 11 } },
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

    renderCommuneChart(state.selectedCode);
  }

  function selectCommune(code) {
    state.selectedCode = code;
    updateMapStyles();
    updateDetailPanel();
  }

  function setYear(year) {
    state.year = Number(year);
    els.yearSlider.value = String(state.year);
    els.yearDisplay.textContent = String(state.year);
    updateKPIs();
    updateMapStyles();
    updateDetailPanel();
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
        layer.on("click", () => selectCommune(code));
      },
    }).addTo(state.map);

    state.markerLayer = L.layerGroup().addTo(state.map);

    for (const [code, commune] of Object.entries(state.data.communes)) {
      const marker = L.circleMarker(commune.centroid, {
        radius: 8,
        fillOpacity: 0.9,
      });
      marker.bindTooltip("", { direction: "top", offset: [0, -6] });
      marker.on("click", () => selectCommune(code));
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
  }

  init().catch((err) => {
    console.error("Erreur lors du chargement de l'application :", err);
    els.modeBadge.textContent = "Erreur de chargement";
  });
})();
