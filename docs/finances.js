(() => {
  "use strict";

  const BASE_YEAR = 2010;

  const state = {
    data: null,
    selectedCode: null,
    ccTotalsByYear: {},
    ccAcByYear: {},
    sortKey: "ratio",
    sortDir: "desc",
    search: "",
    worksChart: null,
    gapChart: null,
  };

  const els = {
    select: document.getElementById("fin-commune-select"),
    title: document.getElementById("fin-commune-title"),
    sub: document.getElementById("fin-commune-sub"),
    mapLink: document.getElementById("fin-map-link"),
    ac2025: document.getElementById("fin-ac-2025"),
    acCumul: document.getElementById("fin-ac-cumul"),
    eqCumul: document.getElementById("fin-eq-cumul"),
    eq2025: document.getElementById("fin-eq-2025"),
    ratioPct: document.getElementById("fin-ratio-pct"),
    gap2025: document.getElementById("fin-gap-2025"),
    ent2025: document.getElementById("fin-ent-2025"),
    worksCanvas: document.getElementById("fin-chart-works"),
    gapCanvas: document.getElementById("fin-chart-gap"),
    search: document.getElementById("fin-search"),
    tbody: document.getElementById("fin-tbody"),
    tableHeaders: document.querySelectorAll("#fin-table thead th[data-sort]"),
  };

  function fmtInt(n) {
    return new Intl.NumberFormat("fr-FR").format(Math.round(n));
  }

  function fmtEuro(n) {
    return new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency: "EUR",
      maximumFractionDigits: 0,
    }).format(n);
  }

  function fmtSignedEuro(n) {
    const r = Math.round(n);
    return r > 0 ? `+${fmtEuro(r)}` : fmtEuro(r);
  }

  function fmtPct(n) {
    if (n === null || n === undefined) return "—";
    return `${n.toFixed(1).replace(".", ",")} %`;
  }

  function getCommuneMetrics(code) {
    const c = state.data.communes[code];
    const s2010 = c.series[String(BASE_YEAR)];
    const s2025 = c.series["2025"];
    const evolPct =
      s2010 && s2010.a > 0
        ? Math.round(((s2025.a - s2010.a) / s2010.a) * 1000) / 10
        : 0;
    const totCC2025 = state.ccTotalsByYear[2025] || 1;
    const totAc2025 = state.ccAcByYear[2025] || 0;
    const acTheo2025 = Math.round((s2025.a / totCC2025) * totAc2025);
    const gap2025 = Math.round((s2025.ac || 0) - acTheo2025);
    return {
      code,
      nom: c.nom,
      population: c.population || 0,
      actifs: s2025.a,
      evol_pct: evolPct,
      ac_2025: s2025.ac || 0,
      eq_2025: s2025.eq || 0,
      ac_cumul: c.ac_cumul_17_25 || 0,
      eq_cumul: c.eq_cumul_17_25 || 0,
      ratio: c.ac_sur_eq_pct !== null && c.ac_sur_eq_pct !== undefined ? c.ac_sur_eq_pct : -9999,
      ratioDisplay: c.ac_sur_eq_pct,
      acTheo2025,
      gap2025,
    };
  }

  function renderWorksChart(code) {
    const c = state.data.communes[code];
    const years = state.data.meta.annees;
    const eqSeries = years.map((y) => Math.round(c.series[String(y)].eq || 0));
    const acSeries = years.map((y) => Math.round(c.series[String(y)].ac || 0));

    if (state.worksChart) {
      state.worksChart.destroy();
    }

    state.worksChart = new Chart(els.worksCanvas, {
      data: {
        labels: years,
        datasets: [
          {
            type: "bar",
            label: "Dépenses de travaux (€)",
            data: eqSeries,
            backgroundColor: "rgba(59, 130, 246, 0.28)",
            borderColor: "#3b82f6",
            borderWidth: 1,
            borderRadius: 4,
            order: 2,
          },
          {
            type: "line",
            label: "AC annuelle DGFiP (€)",
            data: acSeries,
            borderColor: "#d97706",
            backgroundColor: "#d97706",
            borderWidth: 2.5,
            tension: 0.15,
            pointRadius: 3,
            order: 1,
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
              label: (ctx) => `${ctx.dataset.label} : ${fmtSignedEuro(ctx.parsed.y)}`,
            },
          },
        },
        scales: {
          x: { ticks: { font: { size: 11 } } },
          y: {
            ticks: {
              font: { size: 11 },
              callback: (v) => `${fmtInt(v)} €`,
            },
          },
        },
      },
    });
  }

  function renderGapChart(code) {
    const c = state.data.communes[code];
    const years = state.data.meta.annees;
    const acTheoSeries = years.map((y) => {
      const totCC = state.ccTotalsByYear[y] || 1;
      const totAc = state.ccAcByYear[y] || 0;
      if (totAc <= 0) return 0;
      return Math.round((c.series[String(y)].a / totCC) * totAc);
    });
    const acRealSeries = years.map((y) => Math.round(c.series[String(y)].ac || 0));

    if (state.gapChart) {
      state.gapChart.destroy();
    }

    state.gapChart = new Chart(els.gapCanvas, {
      type: "line",
      data: {
        labels: years,
        datasets: [
          {
            label: "AC proportionnelle (poids éco)",
            data: acTheoSeries,
            borderColor: "#1d4ed8",
            backgroundColor: "rgba(29, 78, 216, 0.08)",
            fill: {
              target: 1,
              above: "rgba(220, 38, 38, 0.18)",
              below: "rgba(21, 128, 61, 0.18)",
            },
            tension: 0.25,
            borderWidth: 2.2,
            pointRadius: 2.5,
          },
          {
            label: "AC réelle DGFiP (€)",
            data: acRealSeries,
            borderColor: "#d97706",
            backgroundColor: "#d97706",
            borderDash: [6, 4],
            borderWidth: 2.2,
            fill: false,
            pointRadius: 2.5,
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
              label: (ctx) => `${ctx.dataset.label} : ${fmtSignedEuro(ctx.parsed.y)}`,
              afterBody: (items) => {
                if (items.length >= 2) {
                  const diff = items[1].parsed.y - items[0].parsed.y;
                  return `Écart (réelle − poids éco) : ${fmtSignedEuro(diff)} / an`;
                }
                return "";
              },
            },
          },
        },
        scales: {
          x: { ticks: { font: { size: 11 } } },
          y: {
            ticks: {
              font: { size: 11 },
              callback: (v) => `${fmtInt(v)} €`,
            },
          },
        },
      },
    });
  }

  function renderSelectedCommune() {
    const m = getCommuneMetrics(state.selectedCode);
    els.select.value = state.selectedCode;
    els.title.textContent = m.nom;
    els.sub.textContent = `Code INSEE ${m.code} · ${fmtInt(m.population)} hab. · ${fmtInt(m.actifs)} établissements actifs en 2025 (${m.evol_pct >= 0 ? "+" : ""}${m.evol_pct} % depuis 2010)`;
    els.mapLink.href = `index.html?commune=${m.code}`;

    els.ac2025.textContent = fmtSignedEuro(m.ac_2025);
    els.ac2025.className = `fin-kpi-value ${m.ac_2025 > 0 ? "text-green" : m.ac_2025 < 0 ? "text-red" : ""}`;
    els.acCumul.textContent = `Cumul 2017–2025 : ${fmtSignedEuro(m.ac_cumul)}`;

    els.eqCumul.textContent = fmtEuro(m.eq_cumul);
    els.eq2025.textContent = `En 2025 : ${fmtEuro(m.eq_2025)}`;

    els.ratioPct.textContent = fmtPct(m.ratioDisplay);
    els.ratioPct.className = `fin-kpi-value ${m.ratioDisplay > 0 ? "text-green" : m.ratioDisplay < 0 ? "text-red" : ""}`;

    els.gap2025.textContent = `${fmtSignedEuro(m.gap2025)} / an`;
    els.gap2025.className = `fin-kpi-value ${m.gap2025 > 0 ? "text-green" : m.gap2025 < 0 ? "text-red" : ""}`;
    els.ent2025.textContent = `AC théorique poids éco : ${fmtEuro(m.acTheo2025)}`;

    renderWorksChart(state.selectedCode);
    renderGapChart(state.selectedCode);
    renderTable();
  }

  function renderTable() {
    const q = state.search.trim().toLowerCase();
    const rows = Object.keys(state.data.communes)
      .map(getCommuneMetrics)
      .filter((r) => !q || r.nom.toLowerCase().includes(q));

    const dir = state.sortDir === "asc" ? 1 : -1;
    rows.sort((a, b) => {
      if (state.sortKey === "nom") return a.nom.localeCompare(b.nom, "fr") * dir;
      return ((a[state.sortKey] || 0) - (b[state.sortKey] || 0)) * dir;
    });

    els.tableHeaders.forEach((th) => {
      const key = th.dataset.sort;
      const baseText = th.textContent.replace(/ [↑↓]$/, "");
      if (key === state.sortKey) {
        th.classList.add("active-sort");
        th.textContent = `${baseText} ${state.sortDir === "asc" ? "↑" : "↓"}`;
      } else {
        th.classList.remove("active-sort");
        th.textContent = baseText;
      }
    });

    els.tbody.innerHTML = rows
      .map((r) => {
        const isSel = r.code === state.selectedCode;
        const evolCls = r.evol_pct > 0 ? "text-green" : r.evol_pct < 0 ? "text-red" : "";
        const acCls = r.ac_2025 > 0 ? "text-green" : r.ac_2025 < 0 ? "text-red" : "";
        const ratioCls = r.ratioDisplay > 0 ? "text-green" : r.ratioDisplay < 0 ? "text-red" : "";
        return `
          <tr data-code="${r.code}" class="${isSel ? "selected-row" : ""}">
            <td>${r.nom}</td>
            <td class="num">${fmtInt(r.actifs)}</td>
            <td class="num ${evolCls}">${r.evol_pct > 0 ? "+" : ""}${r.evol_pct} %</td>
            <td class="num ${acCls}">${fmtSignedEuro(r.ac_2025)}</td>
            <td class="num">${fmtSignedEuro(r.ac_cumul)}</td>
            <td class="num">${fmtEuro(r.eq_cumul)}</td>
            <td class="num ${ratioCls}"><strong>${fmtPct(r.ratioDisplay)}</strong></td>
          </tr>`;
      })
      .join("");

    els.tbody.querySelectorAll("tr").forEach((tr) => {
      tr.addEventListener("click", () => {
        state.selectedCode = tr.dataset.code;
        renderSelectedCommune();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  async function init() {
    const resp = await fetch("data/donnees_sud_artois.json");
    state.data = await resp.json();

    for (const y of state.data.meta.annees) {
      let sumA = 0;
      let sumAc = 0;
      for (const c of Object.values(state.data.communes)) {
        sumA += c.series[String(y)].a;
        sumAc += c.series[String(y)].ac || 0;
      }
      state.ccTotalsByYear[y] = sumA;
      state.ccAcByYear[y] = sumAc;
    }

    const sorted = Object.entries(state.data.communes).sort((a, b) =>
      a[1].nom.localeCompare(b[1].nom, "fr")
    );
    els.select.innerHTML = sorted
      .map(([code, c]) => `<option value="${code}">${c.nom}</option>`)
      .join("");

    const params = new URLSearchParams(window.location.search);
    const paramCode = params.get("commune");
    if (paramCode && state.data.communes[paramCode]) {
      state.selectedCode = paramCode;
    } else if (state.data.communes["62080"]) {
      state.selectedCode = "62080"; // Bapaume par défaut
    } else {
      state.selectedCode = sorted[0][0];
    }

    els.select.addEventListener("change", (e) => {
      state.selectedCode = e.target.value;
      renderSelectedCommune();
    });

    els.search.addEventListener("input", (e) => {
      state.search = e.target.value;
      renderTable();
    });

    els.tableHeaders.forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "desc" ? "asc" : "desc";
        } else {
          state.sortKey = key;
          state.sortDir = key === "nom" ? "asc" : "desc";
        }
        renderTable();
      });
    });

    renderSelectedCommune();
  }

  init().catch((err) => {
    console.error("Erreur lors du chargement de la page finances :", err);
    els.sub.textContent = "Erreur de chargement des données.";
  });
})();
