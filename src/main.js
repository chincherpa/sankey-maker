"use strict";

/* ================= Farb-Tokens (validierte Palette, hell/dunkel) ================= */

const PALETTE = {
  light: {
    series: ["#2a78d6", "#1baf7a", "#eda100", "#008300", "#4a3aa7", "#e34948", "#e87ba4", "#eb6834"],
    budget: "#52514e",
    ink: "#0b0b0b",
    ink2: "#52514e",
    muted: "#898781",
    surface: "#fcfcfb",
    border: "rgba(11,11,11,0.10)",
  },
  dark: {
    series: ["#3987e5", "#199e70", "#c98500", "#008300", "#9085e9", "#e66767", "#d55181", "#d95926"],
    budget: "#c3c2b7",
    ink: "#ffffff",
    ink2: "#c3c2b7",
    muted: "#898781",
    surface: "#1a1a19",
    border: "rgba(255,255,255,0.10)",
  },
};

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
const colors = () => (darkQuery.matches ? PALETTE.dark : PALETTE.light);

const fmtEUR = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const fmtEURShort = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/* ================= Zustand ================= */

const state = {
  rows: [], // { typ, beschreibung, kategorie, betrag, datum }
  fileName: null,
  catIndex: new Map(), // Kategorie -> Paletten-Slot (stabil, folgt der Entität)
  filter: { search: "", typ: "alle", kategorien: null }, // kategorien: null = alle, sonst Set
  sort: { key: null, dir: 1 },
};

let chart = null;

const $ = (id) => document.getElementById(id);

/* ================= Daten laden ================= */

const tauri = window.__TAURI__;

function applyResult(result, fileName) {
  state.rows = result.entries;
  state.fileName = fileName;
  state.filter = { search: "", typ: "alle", kategorien: null };
  state.sort = { key: null, dir: 1 };

  // Paletten-Slots in Reihenfolge des ersten Auftretens vergeben — die Farbe
  // bleibt so bei Filterwechseln an der Kategorie hängen.
  state.catIndex = new Map();
  for (const row of state.rows) {
    if (!state.catIndex.has(row.kategorie)) {
      state.catIndex.set(row.kategorie, state.catIndex.size);
    }
  }

  $("file-chip").textContent = `📄 ${fileName}`;
  $("file-chip").hidden = false;
  $("filter-search").value = "";
  for (const btn of document.querySelectorAll(".seg-btn")) {
    btn.classList.toggle("active", btn.dataset.typ === "alle");
  }
  $("empty-state").hidden = true;
  $("content").hidden = false;

  hideBanner();
  if (result.warnings && result.warnings.length) {
    const shown = result.warnings.slice(0, 8);
    if (result.warnings.length > shown.length) {
      shown.push(`… und ${result.warnings.length - shown.length} weitere Hinweise.`);
    }
    showBanner("warning", shown.join("\n"));
  }

  buildCategoryPanel();
  renderAll();
}

async function loadPath(path) {
  try {
    const result = await tauri.core.invoke("parse_file", { path });
    const name = path.split(/[\\/]/).pop();
    applyResult(result, name);
  } catch (err) {
    showBanner("error", String(err));
  }
}

async function openFileDialog() {
  if (tauri?.dialog) {
    const path = await tauri.dialog.open({
      multiple: false,
      filters: [{ name: "Tabellen (CSV, Excel)", extensions: ["csv", "txt", "xlsx", "xlsm", "xls", "ods"] }],
    });
    if (path) await loadPath(path);
  } else {
    $("file-input").click(); // Browser-Fallback (nur CSV)
  }
}

/* ================= Farben & Kategorien ================= */

function catColor(kategorie) {
  const idx = state.catIndex.get(kategorie) ?? 0;
  return colors().series[idx % colors().series.length];
}

/* ================= Filter & Sortierung ================= */

function filteredRows() {
  const search = state.filter.search.trim().toLowerCase();
  return state.rows.filter((row) => {
    if (state.filter.typ !== "alle" && row.typ !== state.filter.typ) return false;
    if (state.filter.kategorien && !state.filter.kategorien.has(row.kategorie)) return false;
    if (search) {
      const haystack = `${row.beschreibung} ${row.kategorie} ${row.typ} ${row.datum ?? ""}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

function dateKey(datum) {
  if (!datum) return "";
  const de = datum.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})/); // 14.06.2026
  if (de) {
    const year = de[3].length === 2 ? `20${de[3]}` : de[3];
    return `${year}-${de[2].padStart(2, "0")}-${de[1].padStart(2, "0")}`;
  }
  return datum; // ISO sortiert als Text korrekt
}

function sortedRows(rows) {
  const { key, dir } = state.sort;
  if (!key) return rows;
  const value = (row) => {
    switch (key) {
      case "betrag":
        return row.typ === "Ausgang" ? -row.betrag : row.betrag;
      case "datum":
        return dateKey(row.datum);
      default:
        return String(row[key]).toLowerCase();
    }
  };
  return [...rows].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    const cmp = typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "de");
    return cmp * dir;
  });
}

function anyFilterActive() {
  return state.filter.search.trim() !== "" || state.filter.typ !== "alle" || state.filter.kategorien !== null;
}

/* ================= Rendern ================= */

function renderAll() {
  const rows = filteredRows();
  renderStats(rows);
  renderChart(rows);
  renderTable(rows);
  $("btn-reset").hidden = !anyFilterActive();
  const total = state.rows.length;
  $("row-count").textContent =
    rows.length === total ? `${total} Buchungen` : `${rows.length} von ${total} Buchungen`;
}

function renderStats(rows) {
  let totalIn = 0;
  let totalOut = 0;
  let countIn = 0;
  let countOut = 0;
  for (const row of rows) {
    if (row.typ === "Eingang") {
      totalIn += row.betrag;
      countIn++;
    } else {
      totalOut += row.betrag;
      countOut++;
    }
  }
  const saldo = totalIn - totalOut;
  $("stat-in").textContent = fmtEUR.format(totalIn);
  $("stat-out").textContent = fmtEUR.format(totalOut);
  $("stat-saldo").textContent = `${saldo > 0 ? "+" : ""}${fmtEUR.format(saldo)}`;
  $("stat-saldo").style.color = saldo < 0 ? "var(--bad)" : "var(--good)";
  $("stat-in-sub").textContent = `${countIn} Buchung${countIn === 1 ? "" : "en"}`;
  $("stat-out-sub").textContent = `${countOut} Buchung${countOut === 1 ? "" : "en"}`;
  $("stat-saldo-sub").textContent = saldo >= 0 ? "verbleibt im Budget" : "mehr ausgegeben als eingenommen";
}

/* ---------- Sankey ---------- */

function buildSankey(rows) {
  // Aggregation: Quelle→Kategorie→Budget→Kategorie→Ziel
  const inLeaf = new Map(); // "besch|kat" -> Summe
  const outLeaf = new Map();
  const inKat = new Map(); // Kategorie -> Summe
  const outKat = new Map();
  const add = (map, key, value) => map.set(key, (map.get(key) ?? 0) + value);

  for (const row of rows) {
    if (row.typ === "Eingang") {
      add(inLeaf, `${row.beschreibung}|${row.kategorie}`, row.betrag);
      add(inKat, row.kategorie, row.betrag);
    } else {
      add(outLeaf, `${row.beschreibung}|${row.kategorie}`, row.betrag);
      add(outKat, row.kategorie, row.betrag);
    }
  }

  const c = colors();
  const nodes = [];
  const links = [];
  const withAlpha = (hex, alpha) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
  };

  const totalIn = [...inKat.values()].reduce((a, b) => a + b, 0);
  const totalOut = [...outKat.values()].reduce((a, b) => a + b, 0);

  nodes.push({
    name: "budget",
    display: "Budget",
    total: Math.max(totalIn, totalOut),
    depth: 2,
    itemStyle: { color: c.budget, borderColor: "transparent" },
  });

  for (const [kat, sum] of inKat) {
    nodes.push({
      name: `ik:${kat}`,
      display: kat,
      total: sum,
      depth: 1,
      itemStyle: { color: catColor(kat), borderColor: "transparent" },
    });
    links.push({ source: `ik:${kat}`, target: "budget", value: sum });
  }
  for (const [key, sum] of inLeaf) {
    const [besch, kat] = key.split("|");
    nodes.push({
      name: `iq:${key}`,
      display: besch,
      total: sum,
      depth: 0,
      itemStyle: { color: withAlpha(catColor(kat), 0.72), borderColor: "transparent" },
    });
    links.push({ source: `iq:${key}`, target: `ik:${kat}`, value: sum });
  }
  for (const [kat, sum] of outKat) {
    nodes.push({
      name: `ok:${kat}`,
      display: kat,
      total: sum,
      depth: 3,
      itemStyle: { color: catColor(kat), borderColor: "transparent" },
    });
    links.push({ source: "budget", target: `ok:${kat}`, value: sum });
  }
  for (const [key, sum] of outLeaf) {
    const [besch, kat] = key.split("|");
    nodes.push({
      name: `oz:${key}`,
      display: besch,
      total: sum,
      depth: 4,
      itemStyle: { color: withAlpha(catColor(kat), 0.72), borderColor: "transparent" },
      label: { position: "left" },
    });
    links.push({ source: `ok:${kat}`, target: `oz:${key}`, value: sum });
  }

  // Nur Eingänge oder nur Ausgänge gefiltert: Tiefen zusammenschieben,
  // damit das Diagramm die Breite nutzt.
  if (inKat.size === 0) for (const node of nodes) node.depth = Math.max(0, node.depth - 2);
  if (outKat.size === 0 && inKat.size > 0) {
    /* Budget rückt automatisch an den rechten Rand */
    for (const node of nodes) if (node.name === "budget") node.label = { position: "left" };
  }

  return { nodes, links };
}

function chartOption(rows) {
  const c = colors();
  const { nodes, links } = buildSankey(rows);
  return {
    backgroundColor: "transparent",
    tooltip: {
      trigger: "item",
      backgroundColor: c.surface,
      borderColor: c.border,
      textStyle: { color: c.ink, fontSize: 13 },
      formatter(params) {
        if (params.dataType === "edge") {
          const src = nodes.find((n) => n.name === params.data.source);
          const dst = nodes.find((n) => n.name === params.data.target);
          return `${src?.display ?? ""} → ${dst?.display ?? ""}<br/><strong>${fmtEUR.format(params.value)}</strong>`;
        }
        return `${params.data.display}<br/><strong>${fmtEUR.format(params.data.total)}</strong>`;
      },
    },
    series: [
      {
        type: "sankey",
        left: 10,
        right: 10,
        top: 16,
        bottom: 16,
        nodeWidth: 14,
        nodeGap: 16,
        layoutIterations: 64,
        emphasis: { focus: "adjacency" },
        lineStyle: { color: "gradient", curveness: 0.5, opacity: 0.32 },
        label: {
          color: c.ink,
          fontSize: 12.5,
          formatter: (params) => `{n|${params.data.display}}  {v|${fmtEURShort.format(params.data.total)}}`,
          rich: {
            n: { color: c.ink, fontSize: 12.5 },
            v: { color: c.muted, fontSize: 11.5 },
          },
        },
        data: nodes,
        links,
      },
    ],
  };
}

function renderChart(rows) {
  const el = $("chart");
  $("chart-empty").hidden = rows.length > 0;
  if (!chart) chart = echarts.init(el);
  if (rows.length === 0) {
    chart.clear();
    return;
  }
  chart.setOption(chartOption(rows), { notMerge: true });
}

/* ---------- Tabelle ---------- */

function renderTable(rows) {
  const sorted = sortedRows(rows);
  const body = $("table-body");
  body.textContent = "";
  const frag = document.createDocumentFragment();
  for (const row of sorted) {
    const tr = document.createElement("tr");

    const tdDatum = document.createElement("td");
    tdDatum.textContent = row.datum ?? "–";
    if (!row.datum) tdDatum.className = "muted";

    const tdBesch = document.createElement("td");
    tdBesch.textContent = row.beschreibung;

    const tdKat = document.createElement("td");
    const katWrap = document.createElement("span");
    katWrap.className = "kat-cell";
    const dot = document.createElement("span");
    dot.className = "cat-dot";
    dot.style.background = catColor(row.kategorie);
    katWrap.append(dot, document.createTextNode(row.kategorie));
    tdKat.append(katWrap);

    const tdTyp = document.createElement("td");
    const badge = document.createElement("span");
    const isIn = row.typ === "Eingang";
    badge.className = `typ-badge ${isIn ? "eingang" : "ausgang"}`;
    badge.textContent = `${isIn ? "▲" : "▼"} ${row.typ}`;
    tdTyp.append(badge);

    const tdBetrag = document.createElement("td");
    tdBetrag.className = "num";
    const amount = document.createElement("span");
    amount.className = isIn ? "amount-in" : "amount-out";
    amount.textContent = `${isIn ? "+" : "−"}${fmtEUR.format(row.betrag)}`;
    tdBetrag.append(amount);

    tr.append(tdDatum, tdBesch, tdKat, tdTyp, tdBetrag);
    frag.append(tr);
  }
  body.append(frag);

  for (const th of document.querySelectorAll("th.sortable")) {
    const arrow = th.querySelector(".sort-arrow");
    arrow.textContent = th.dataset.key === state.sort.key ? (state.sort.dir === 1 ? "▲" : "▼") : "";
  }
}

/* ---------- Kategorie-Dropdown ---------- */

function buildCategoryPanel() {
  const panel = $("cat-panel");
  panel.textContent = "";

  const toolbar = document.createElement("div");
  toolbar.className = "cat-toolbar";
  const btnAll = document.createElement("button");
  btnAll.type = "button";
  btnAll.textContent = "Alle";
  btnAll.addEventListener("click", () => {
    state.filter.kategorien = null;
    buildCategoryPanel();
    renderAll();
  });
  const btnNone = document.createElement("button");
  btnNone.type = "button";
  btnNone.textContent = "Keine";
  btnNone.addEventListener("click", () => {
    state.filter.kategorien = new Set();
    buildCategoryPanel();
    renderAll();
  });
  toolbar.append(btnAll, btnNone);
  panel.append(toolbar);

  const sums = new Map();
  for (const row of state.rows) {
    sums.set(row.kategorie, (sums.get(row.kategorie) ?? 0) + row.betrag);
  }

  for (const kat of state.catIndex.keys()) {
    const label = document.createElement("label");
    label.className = "cat-option";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.filter.kategorien === null || state.filter.kategorien.has(kat);
    checkbox.addEventListener("change", () => {
      let set = state.filter.kategorien;
      if (set === null) set = new Set(state.catIndex.keys());
      if (checkbox.checked) set.add(kat);
      else set.delete(kat);
      state.filter.kategorien = set.size === state.catIndex.size ? null : set;
      updateCatBadge();
      renderAll();
    });
    const dot = document.createElement("span");
    dot.className = "cat-dot";
    dot.style.background = catColor(kat);
    const name = document.createElement("span");
    name.className = "cat-name";
    name.textContent = kat;
    const sum = document.createElement("span");
    sum.className = "cat-sum";
    sum.textContent = fmtEURShort.format(sums.get(kat) ?? 0);
    label.append(checkbox, dot, name, sum);
    panel.append(label);
  }
  updateCatBadge();
}

function updateCatBadge() {
  const badge = $("cat-count");
  if (state.filter.kategorien === null) {
    badge.hidden = true;
  } else {
    badge.hidden = false;
    badge.textContent = state.filter.kategorien.size;
  }
}

/* ---------- Banner ---------- */

function showBanner(kind, text) {
  const banner = $("banner");
  banner.className = `banner ${kind}`;
  banner.hidden = false;
  $("banner-icon").textContent = kind === "error" ? "⛔" : "⚠️";
  $("banner-text").textContent = text;
}

function hideBanner() {
  $("banner").hidden = true;
}

/* ================= Browser-Fallback: CSV in JavaScript =================
   Läuft nur außerhalb von Tauri (z. B. beim Entwickeln im Browser). In der
   App übernimmt der Rust-Parser auch XLSX/XLSM. */

function parseCsvText(text) {
  text = text.replace(/^﻿/, "");
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = [";", ",", "\t", "|"].reduce((a, b) =>
    firstLine.split(a).length >= firstLine.split(b).length ? a : b
  );

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === delimiter) {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }

  const matchHeader = (cell) => {
    const name = cell.trim().toLowerCase();
    const starts = (keys) => keys.some((k) => name.startsWith(k));
    if (starts(["betrag", "amount", "wert", "summe", "value", "eur", "euro"])) return "betrag";
    if (starts(["kategorie", "category", "gruppe", "bereich"])) return "kategorie";
    if (starts(["beschreibung", "bezeichnung", "name", "quelle", "posten", "text", "verwendungszweck", "description", "label"])) return "beschreibung";
    if (["typ", "art", "type", "richtung"].includes(name)) return "typ";
    if (starts(["datum", "date", "buchungstag"])) return "datum";
    return null;
  };

  let headerIdx = -1;
  let columns = null;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const map = {};
    rows[i].forEach((cell, idx) => {
      const role = matchHeader(cell);
      if (role && !(role in map)) map[role] = idx;
    });
    if ("betrag" in map && ("beschreibung" in map || "kategorie" in map)) {
      headerIdx = i;
      columns = map;
      break;
    }
  }
  if (!columns) {
    throw new Error(
      "Keine Kopfzeile gefunden. Die Datei braucht eine Zeile mit den Spalten „Beschreibung“, „Kategorie“ und „Betrag“."
    );
  }

  const parseAmount = (raw) => {
    let s = raw.replace(/[\s€$£]|EUR/gi, "");
    if (!s) return null;
    let negative = false;
    if (s.startsWith("(") && s.endsWith(")")) {
      negative = true;
      s = s.slice(1, -1);
    }
    if (s.endsWith("-")) {
      negative = true;
      s = s.slice(0, -1);
    }
    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");
    if (lastComma > -1 && lastDot > -1) {
      s = lastComma > lastDot ? s.replaceAll(".", "").replace(",", ".") : s.replaceAll(",", "");
    } else if (lastComma > -1) {
      const decimals = s.length - lastComma - 1;
      s = decimals === 3 && s.split(",").length === 2 && lastComma > 0 ? s.replaceAll(",", "") : s.replace(",", ".");
    } else if (lastDot > -1) {
      const decimals = s.length - lastDot - 1;
      if (decimals === 3 && s.split(".").length === 2) s = s.replaceAll(".", "");
    }
    const value = Number(s);
    if (Number.isNaN(value)) return null;
    return negative ? -value : value;
  };

  const entries = [];
  const warnings = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const cells = rows[i];
    if (cells.every((cell) => cell.trim() === "")) continue;
    const get = (role) => (role in columns ? (cells[columns[role]] ?? "").trim() : "");
    const betrag = parseAmount(get("betrag"));
    if (betrag === null || betrag === 0) {
      warnings.push(`Zeile ${i + 1} übersprungen: Betrag „${get("betrag")}“ ist keine auswertbare Zahl.`);
      continue;
    }
    const typText = get("typ").toLowerCase();
    const typ = typText
      ? typText.startsWith("aus") || typText.startsWith("exp") || typText === "out" || typText === "-"
        ? "Ausgang"
        : "Eingang"
      : betrag < 0
        ? "Ausgang"
        : "Eingang";
    entries.push({
      typ,
      beschreibung: get("beschreibung") || "Unbenannt",
      kategorie: get("kategorie") || "Sonstiges",
      betrag: Math.abs(betrag),
      datum: get("datum") || null,
    });
  }
  if (!entries.length) throw new Error("Die Datei enthält keine auswertbaren Datenzeilen.");
  return { entries, warnings };
}

function loadBrowserFile(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      applyResult(parseCsvText(String(reader.result)), file.name);
    } catch (err) {
      showBanner("error", err.message);
    }
  };
  reader.readAsText(file);
}

/* ================= Beispieldaten ================= */

const DEMO_CSV = `Datum;Beschreibung;Kategorie;Betrag;Typ
2026-06-14;Saftstand;Sommerfest;50,00;Eingang
2026-06-14;Spende;Sommerfest;20,00;Eingang
2026-06-14;Kuchenverkauf;Sommerfest;84,50;Eingang
2026-06-21;Ebayverkauf;Eigenes;10,00;Eingang
2026-06-28;Flohmarkt;Eigenes;36,00;Eingang
2026-07-01;Mitgliedsbeiträge;Beiträge;120,00;Eingang
2026-07-03;Zuschuss Gemeinde;Förderung;200,00;Eingang
2026-07-05;Bastelmaterial;Material;45,90;Ausgang
2026-07-05;Farben & Pinsel;Material;22,40;Ausgang
2026-07-08;Pizza Abschlussfeier;Feste;95,00;Ausgang
2026-07-08;Getränke;Feste;38,50;Ausgang
2026-07-10;Ausflug Bustickets;Ausflug;140,00;Ausgang
2026-07-10;Eintritt Museum;Ausflug;60,00;Ausgang
2026-07-12;Druckerpapier;Büro;8,99;Ausgang`;

function loadDemo() {
  applyResult(parseCsvText(DEMO_CSV), "Beispieldaten");
}

/* ================= Ereignisse ================= */

function setupEvents() {
  $("btn-open").addEventListener("click", openFileDialog);
  $("btn-open-2").addEventListener("click", openFileDialog);
  $("btn-demo").addEventListener("click", loadDemo);
  $("btn-demo-2").addEventListener("click", loadDemo);
  $("banner-close").addEventListener("click", hideBanner);

  $("file-input").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (file) loadBrowserFile(file);
    event.target.value = "";
  });

  $("filter-search").addEventListener("input", (event) => {
    state.filter.search = event.target.value;
    renderAll();
  });

  for (const btn of document.querySelectorAll(".seg-btn")) {
    btn.addEventListener("click", () => {
      state.filter.typ = btn.dataset.typ;
      for (const other of document.querySelectorAll(".seg-btn")) {
        other.classList.toggle("active", other === btn);
      }
      renderAll();
    });
  }

  $("btn-reset").addEventListener("click", () => {
    state.filter = { search: "", typ: "alle", kategorien: null };
    $("filter-search").value = "";
    for (const btn of document.querySelectorAll(".seg-btn")) {
      btn.classList.toggle("active", btn.dataset.typ === "alle");
    }
    buildCategoryPanel();
    renderAll();
  });

  $("cat-btn").addEventListener("click", (event) => {
    event.stopPropagation();
    const panel = $("cat-panel");
    panel.hidden = !panel.hidden;
    $("cat-btn").setAttribute("aria-expanded", String(!panel.hidden));
  });
  document.addEventListener("click", (event) => {
    if (!$("cat-dropdown").contains(event.target)) {
      $("cat-panel").hidden = true;
      $("cat-btn").setAttribute("aria-expanded", "false");
    }
  });

  for (const th of document.querySelectorAll("th.sortable")) {
    th.addEventListener("click", () => {
      const key = th.dataset.key;
      if (state.sort.key === key) {
        state.sort.dir = -state.sort.dir;
      } else {
        state.sort = { key, dir: 1 };
      }
      renderTable(filteredRows());
    });
  }

  window.addEventListener("resize", () => chart?.resize());
  darkQuery.addEventListener("change", () => {
    if (chart) {
      chart.dispose();
      chart = null;
    }
    if (!$("content").hidden) renderAll();
  });

  // Drag & Drop: In Tauri kommen Dateipfade über Fenster-Ereignisse.
  if (tauri?.event) {
    const overlay = $("drop-overlay");
    tauri.event.listen("tauri://drag-enter", () => (overlay.hidden = false));
    tauri.event.listen("tauri://drag-leave", () => (overlay.hidden = true));
    tauri.event.listen("tauri://drag-drop", (event) => {
      overlay.hidden = true;
      const path = event.payload?.paths?.[0];
      if (path) loadPath(path);
    });
  } else {
    // Browser-Fallback
    const overlay = $("drop-overlay");
    window.addEventListener("dragover", (event) => {
      event.preventDefault();
      overlay.hidden = false;
    });
    window.addEventListener("dragleave", (event) => {
      if (event.relatedTarget === null) overlay.hidden = true;
    });
    window.addEventListener("drop", (event) => {
      event.preventDefault();
      overlay.hidden = true;
      const file = event.dataTransfer?.files?.[0];
      if (file) loadBrowserFile(file);
    });
  }
}

setupEvents();
