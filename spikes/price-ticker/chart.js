#!/usr/bin/env node
// Charts the bench results: one self-contained HTML page (no internet, no dependencies) comparing results/<label>.json.
//
//   node spikes/price-ticker/chart.js                     every results/*.json, oldest first
//   node spikes/price-ticker/chart.js ws messagePort      just these labels, in this order (the first is the baseline)
//   node spikes/price-ticker/chart.js C:\other\ws.json    a results file from anywhere, e.g. copied from another machine
//
// Options:
//   --out <file>    where to write the page          default: results/chart.html
//   --no-open       do not open it in the browser
//
// The page has: what was measured per label (io.CD build, gateway transport, scenario, machine) with a warning when
// the labels were not measured the same way, a headline table (median, run-to-run spread, change against the first
// label), CPU and memory per process type, gateway memory through the recording window, and latency.

"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const RESULTS = path.join(__dirname, "results");
const MAX_LABELS = 8; // the categorical palette has eight validated slots; a ninth label would need a generated hue

function main() {
    const args = parseArgs(process.argv.slice(2));
    const out = path.resolve(args.out || path.join(RESULTS, "chart.html"));

    const results = loadResults(args._);
    if (!results.length) {
        console.error("[chart] no results to chart - run the bench first (npm run price-ticker:bench -- --label <name>)");
        process.exit(1);
    }
    if (results.length > MAX_LABELS) {
        console.log(`[chart] ${results.length} results, charting the last ${MAX_LABELS} - name the labels to pick others`);
        results.splice(0, results.length - MAX_LABELS);
    }

    const data = results.map(summarize);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, page(data));
    const rel = path.relative(process.cwd(), out);
    console.log(`[chart] ${data.map((d) => d.label).join(", ")} -> ${rel && !rel.startsWith("..") ? rel : out}`);
    if (!args["no-open"]) {
        openFile(out);
    }
}

// ---------------------------------------------------------------- input

function loadResults(names) {
    let files;
    if (names.length) {
        files = names.map((n) => {
            const f = /\.json$/i.test(n) ? path.resolve(n) : path.join(RESULTS, `${n}.json`);
            if (!fs.existsSync(f)) {
                console.error(`[chart] no results file ${f}`);
                process.exit(1);
            }
            return f;
        });
    } else {
        files = fs.existsSync(RESULTS) ? fs.readdirSync(RESULTS).filter((f) => f.endsWith(".json")).map((f) => path.join(RESULTS, f)) : [];
    }
    const list = [];
    for (const f of files) {
        let r;
        try {
            r = JSON.parse(fs.readFileSync(f, "utf8"));
        } catch (e) {
            console.log(`[chart] skipping ${path.basename(f)}: ${e.message}`);
            continue;
        }
        if (r && r.label && r.median && Array.isArray(r.runs)) {
            list.push(r);
        } else if (names.length) {
            console.log(`[chart] skipping ${path.basename(f)}: not a bench results file`);
        }
    }
    return names.length ? list : list.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

// What the page needs from one results file.
function summarize(r) {
    const o = r.options || {};
    const b = (r.iocd && r.iocd.build) || {};
    return {
        label: r.label,
        at: r.at,
        build: b.version ? `${b.version}${b.branch ? ` (${b.branch})` : ""}` : (r.git && r.git.head) || "unknown",
        electron: b.electron,
        transport: o.gwTransport || "build default",
        scenario: { count: o.count, group: o.group, titleIntervalMs: o.titleIntervalMs, echo: o.echo, warmup: o.warmup, duration: o.duration },
        runs: r.runs.length,
        noisyRuns: r.runs.filter((x) => x.metrics && x.metrics.noisy).length,
        gatewayDied: r.runs.some((x) => x.metrics && x.metrics.gateway && x.metrics.gateway.alive === false),
        machine: r.machine ? { cpu: r.machine.cpuModel, cores: r.machine.cpus, memGB: r.machine.totalMemGB, power: r.machine.power } : {},
        median: r.median,
        spread: r.spreadPct || {},
        gatewaySeries: gatewaySeries(r.runs)
    };
}

// The gateway's private MB every 5 s through the recording window, median across runs at each point.
function gatewaySeries(runs) {
    const byT = new Map();
    for (const x of runs) {
        const s = x.metrics && x.metrics.gateway && x.metrics.gateway.series;
        if (!s) continue;
        for (const pt of s.split(" ")) {
            const [t, mb] = pt.split(":").map(Number);
            if (Number.isFinite(t) && Number.isFinite(mb)) {
                if (!byT.has(t)) byT.set(t, []);
                byT.get(t).push(mb);
            }
        }
    }
    return [...byT.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => [t, median(v)]);
}

function median(v) {
    const s = [...v].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---------------------------------------------------------------- output

function page(list) {
    const json = JSON.stringify(list).replace(/</g, "\\u003c");
    const title = `Price-ticker bench: ${list.map((d) => d.label).join(" vs ")}`;
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${CSS}</style>
</head>
<body>
<main class="viz-root">
  <header>
    <h1>Price-ticker bench</h1>
    <p class="sub" id="subtitle"></p>
    <div class="theme"><button data-set="light">Light</button><button data-set="dark">Dark</button><button data-set="">System</button></div>
  </header>
  <section id="warnings"></section>
  <section><h2>What was measured</h2><div class="scroll"><table id="measured"></table></div></section>
  <section><h2>Headline numbers</h2><p class="note" id="headline-note"></p><div class="scroll"><table id="headline"></table></div></section>
  <div id="charts"></div>
</main>
<div id="tip" role="tooltip" hidden></div>
<script>
const DATA = ${json};
${CLIENT}
</script>
</body>
</html>
`;
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]));
}

function openFile(file) {
    const [cmd, cmdArgs] = process.platform === "win32" ? ["explorer.exe", [file]] : process.platform === "darwin" ? ["open", [file]] : ["xdg-open", [file]];
    try {
        const p = spawn(cmd, cmdArgs, { detached: true, stdio: "ignore" });
        p.on("error", () => console.log(`[chart] open it yourself: ${file}`));
        p.unref();
    } catch {
        console.log(`[chart] open it yourself: ${file}`);
    }
}

function parseArgs(argv) {
    const o = { _: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--no-open") {
            o["no-open"] = true;
        } else if (a === "--out") {
            o.out = argv[++i];
            if (!o.out) {
                console.error("[chart] --out needs a file");
                process.exit(1);
            }
        } else if (a.startsWith("--")) {
            console.error(`[chart] unknown option ${a}`);
            process.exit(1);
        } else {
            o._.push(a);
        }
    }
    return o;
}

// ---------------------------------------------------------------- page assets

const CSS = `
.viz-root {
  color-scheme: light;
  --surface-1: #ffffff; --page: #f9f9f9; --text-primary: #191919; --text-secondary: #666666;
  --grid: #e7e7e7; --axis: #c2c2c2; --border: rgba(11,11,11,0.10);
  --good: #006c10; --bad: #dc3c3d; --warn-bg: #fff6e0; --warn-ink: #6b4a00;
  --s1: #257de0; --s2: #f47230; --s3: #00b894; --s4: #f2a600; --s5: #ee7fac; --s6: #008a17; --s7: #6a4ce2; --s8: #ec4647;
}
@media (prefers-color-scheme: dark) {
  :root:where(:not([data-theme="light"])) .viz-root {
    color-scheme: dark;
    --surface-1: #191919; --page: #0b0b0b; --text-primary: #efefef; --text-secondary: #9c9c9c;
    --grid: #303030; --axis: #474747; --border: rgba(255,255,255,0.10);
    --good: #53c556; --bad: #eb6263; --warn-bg: #2e2510; --warn-ink: #f5d48a;
    --s1: #338ced; --s2: #e76624; --s3: #00a888; --s4: #d28e05; --s5: #e24d8b; --s6: #0aac23; --s7: #9887ef; --s8: #eb6263;
  }
}
:root[data-theme="dark"] .viz-root {
  color-scheme: dark;
  --surface-1: #191919; --page: #0b0b0b; --text-primary: #efefef; --text-secondary: #9c9c9c;
  --grid: #303030; --axis: #474747; --border: rgba(255,255,255,0.10);
  --good: #53c556; --bad: #eb6263; --warn-bg: #2e2510; --warn-ink: #f5d48a;
  --s1: #338ced; --s2: #e76624; --s3: #00a888; --s4: #d28e05; --s5: #e24d8b; --s6: #0aac23; --s7: #9887ef; --s8: #eb6263;
}
html, body { margin: 0; }
body { font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; }
.viz-root { background: var(--page); color: var(--text-primary); min-height: 100vh; padding: 24px clamp(12px, 3vw, 40px) 48px; box-sizing: border-box; }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin-bottom: 16px; }
h1 { font-size: 22px; margin: 0; font-weight: 600; }
h2 { font-size: 16px; margin: 0 0 4px; font-weight: 600; }
.sub, .note { color: var(--text-secondary); margin: 0; }
.note { margin-bottom: 8px; font-size: 13px; }
.theme { margin-left: auto; display: flex; gap: 4px; }
.theme button { font: inherit; font-size: 12px; color: var(--text-secondary); background: var(--surface-1); border: 1px solid var(--border); border-radius: 6px; padding: 2px 8px; cursor: pointer; }
.theme button[aria-pressed="true"] { color: var(--text-primary); border-color: var(--axis); }
section, .card { background: var(--surface-1); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 16px; }
#warnings:empty { display: none; }
#warnings { background: var(--warn-bg); color: var(--warn-ink); }
#warnings ul { margin: 4px 0 0; padding-left: 20px; }
.scroll { overflow-x: auto; }
table { border-collapse: collapse; font-size: 13px; }
th, td { padding: 4px 10px; text-align: right; border-bottom: 1px solid var(--grid); white-space: nowrap; font-variant-numeric: tabular-nums; }
th:first-child, td:first-child { text-align: left; }
thead th { color: var(--text-secondary); font-weight: 500; border-bottom-color: var(--axis); }
tr.group td { color: var(--text-secondary); font-weight: 600; padding-top: 12px; border-bottom: none; }
.spread { color: var(--text-secondary); font-size: 11px; margin-left: 4px; }
.better { color: var(--good); } .worse { color: var(--bad); } .same { color: var(--text-secondary); }
.sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
#charts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); gap: 16px; }
.card { margin: 0; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--text-secondary); font-size: 12px; margin: 6px 0 4px; }
svg { display: block; width: 100%; height: auto; overflow: visible; }
svg text { fill: var(--text-secondary); font-size: 11px; }
svg text.cat { fill: var(--text-primary); font-size: 12px; }
svg text.val { fill: var(--text-primary); font-size: 11px; font-variant-numeric: tabular-nums; }
svg .grid { stroke: var(--grid); stroke-width: 1; shape-rendering: crispEdges; }
svg .axis { stroke: var(--axis); stroke-width: 1; shape-rendering: crispEdges; }
svg .hit { fill: transparent; }
svg .hit:hover { fill: var(--grid); fill-opacity: 0.5; }
svg .cross { stroke: var(--axis); stroke-width: 1; }
details { margin-top: 8px; font-size: 12px; color: var(--text-secondary); }
details table { margin-top: 6px; }
#tip { position: fixed; z-index: 10; pointer-events: none; background: var(--surface-1, #fff); color: var(--text-primary, #191919); border: 1px solid var(--border, #ddd); border-radius: 8px; padding: 6px 10px; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; box-shadow: 0 4px 16px rgba(0,0,0,0.15); white-space: nowrap; }
#tip .row { display: flex; align-items: center; gap: 6px; }
#tip b { font-weight: 600; }
`;

// Runs in the page. Plain DOM + SVG, no libraries.
const CLIENT = String.raw`
const NS = "http://www.w3.org/2000/svg";
const root = document.querySelector(".viz-root");
const tip = document.getElementById("tip");
tip.classList.add("viz-root");
tip.style.minHeight = "0"; tip.style.padding = "6px 10px";
const color = (i) => "var(--s" + (i + 1) + ")";
const base = DATA[0];

// ---------- theme toggle
for (const b of document.querySelectorAll(".theme button")) {
  b.addEventListener("click", () => {
    if (b.dataset.set) document.documentElement.dataset.theme = b.dataset.set; else delete document.documentElement.dataset.theme;
    markTheme();
  });
}
function markTheme() {
  const t = document.documentElement.dataset.theme || "";
  for (const b of document.querySelectorAll(".theme button")) b.setAttribute("aria-pressed", String(b.dataset.set === t));
}
markTheme();

// ---------- helpers
function get(o, p) { return p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o); }
function fmt(v) {
  if (typeof v !== "number" || !isFinite(v)) return "-";
  const a = Math.abs(v);
  if (a >= 100) return Math.round(v).toLocaleString("en-US");
  if (a >= 10) return v.toFixed(1);
  return String(+v.toFixed(2));
}
function el(tag, attrs, text) {
  const e = document.createElement(tag);
  for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}
function svgEl(tag, attrs, text) {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}
function swatch(i) { const s = el("span", { class: "sw" }); s.style.background = color(i); return s; }
function legend() {
  const d = el("div", { class: "legend" });
  if (DATA.length < 2) return d;
  DATA.forEach((x, i) => { const s = el("span"); s.append(swatch(i), x.label); d.append(s); });
  return d;
}
function showTip(ev, rows, head) {
  tip.replaceChildren();
  if (head) tip.append(el("div", {}, head));
  for (const r of rows) {
    const row = el("div", { class: "row" });
    if (r.i != null) row.append(swatch(r.i));
    row.append(el("span", {}, r.name + ": "), el("b", {}, r.value));
    tip.append(row);
  }
  tip.hidden = false;
  const pad = 14, w = tip.offsetWidth, h = tip.offsetHeight;
  let x = ev.clientX + pad, y = ev.clientY + pad;
  if (x + w > innerWidth - 4) x = ev.clientX - w - pad;
  if (y + h > innerHeight - 4) y = ev.clientY - h - pad;
  tip.style.left = Math.max(4, x) + "px"; tip.style.top = Math.max(4, y) + "px";
}
function hideTip() { tip.hidden = true; }
function textWidth(s, size) { return String(s).length * (size || 11) * 0.6; }
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
function dataTable(cols, rows) {
  const d = el("details"); d.append(el("summary", {}, "Data"));
  const t = el("table"), th = el("thead"), tr = el("tr");
  cols.forEach((c) => tr.append(el("th", {}, c))); th.append(tr); t.append(th);
  const tb = el("tbody");
  rows.forEach((r) => { const row = el("tr"); r.forEach((c) => row.append(el("td", {}, c))); tb.append(row); });
  t.append(tb); d.append(t); return d;
}

// ---------- subtitle, comparability, what was measured
document.getElementById("subtitle").textContent = DATA.length > 1
  ? DATA.map((d) => d.label).join(" vs ") + " - medians across runs, change shown against " + base.label
  : base.label + " - medians across " + base.runs + " run(s)";

(function warnings() {
  const list = [];
  const keys = { count: "apps", group: "tabs per group", titleIntervalMs: "title interval ms", echo: "echo", warmup: "warm-up s", duration: "recording s" };
  for (const k in keys) {
    const vals = [...new Set(DATA.map((d) => String(d.scenario[k])))];
    if (vals.length > 1) list.push("Scenario differs: " + keys[k] + " is " + DATA.map((d) => d.label + " " + d.scenario[k]).join(", ") + ". Numbers that depend on it are not comparable.");
  }
  const cpus = [...new Set(DATA.map((d) => d.machine.cpu))];
  if (cpus.length > 1) list.push("Measured on different machines (" + cpus.join(" / ") + "). Compare only runs from the same machine.");
  const power = [...new Set(DATA.map((d) => d.machine.power ? d.machine.power.mode + (d.machine.power.onAC ? "" : " on battery") : "?"))];
  if (power.length > 1) list.push("Different power modes: " + DATA.map((d) => d.label + " " + (d.machine.power ? d.machine.power.mode : "?")).join(", ") + ".");
  for (const d of DATA) {
    if (d.runs < 2) list.push(d.label + " has a single run: no median and no run-to-run spread, so a small change cannot be told from noise.");
    if (d.noisyRuns) list.push(d.label + ": " + d.noisyRuns + " of " + d.runs + " run(s) started on a busy machine (over 15% CPU before io.CD).");
    if (d.gatewayDied) list.push(d.label + ": the gateway process died during a run.");
  }
  if (!list.length) return;
  const s = document.getElementById("warnings");
  s.append(el("h2", {}, "Read this first"));
  const ul = el("ul"); list.forEach((t) => ul.append(el("li", {}, t))); s.append(ul);
})();

(function measured() {
  const t = document.getElementById("measured");
  const head = el("thead"), hr = el("tr");
  ["", "io.CD", "Electron", "gateway transport", "runs", "apps", "title every", "recording", "machine", "measured"].forEach((h) => hr.append(el("th", {}, h)));
  head.append(hr); t.append(head);
  const tb = el("tbody");
  DATA.forEach((d, i) => {
    const r = el("tr"), name = el("td"); name.append(swatch(i), d.label);
    r.append(name);
    [d.build, d.electron || "-", d.transport, String(d.runs), String(d.scenario.count), d.scenario.titleIntervalMs + " ms", d.scenario.duration + " s",
      (d.machine.cpu || "?") + (d.machine.power ? ", " + d.machine.power.mode : ""), d.at ? d.at.replace("T", " ").slice(0, 16) : "-"]
      .forEach((c) => r.append(el("td", {}, c)));
    tb.append(r);
  });
  t.append(tb);
})();

// ---------- headline table
const memKeys = [...new Set(DATA.flatMap((d) => Object.keys((d.median && d.median.mem) || {})))]
  .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
const HEADLINE = [
  ["CPU (% of one core, averaged over the recording)"],
  ["cpu.total", "io.CD process tree", true],
  ["cpu.main", "main process", true],
  ["cpu.gpu", "GPU process", true],
  ["cpu.priceApps", "price-app renderers", true],
  ["cpu.webGroupFrames", "web-group frames", true],
  ["cpu.gateway", "gateway", true],
  ["machineCpuPct", "whole machine (% of all cores)", true],
  ["Throughput"],
  ["throughput.titleWritesPerSec", "title writes / s, all apps (the load)", null],
  ["throughput.titleEventsDeliveredPerSec", "title events delivered / s", false],
  ["throughput.deliveredShare", "share of title writes delivered", false],
  ["efficiency.cpuSecPer1kEvents", "CPU-s per 1,000 delivered title events", true],
  ["throughput.priceMsgsPerSec", "price messages received / s", false],
  ["Latency, p95 (ms)"],
  ["selected.priceLatP95", "visible tab: price message", true],
  ["selected.paintLatP95", "visible tab: price to painted frame", true],
  ["selected.titleEchoLatP95", "visible tab: title change echoed back", true],
  ["selected.titleFreshP95", "visible tab: title freshness", true],
  ["background.priceLatP95", "background tab: price message", true],
  ["background.titleEchoLatP95", "background tab: title change echoed back", true],
  ["Main process"],
  ["main.eldP99", "event-loop delay p99 ms", true],
  ["main.eldMax", "event-loop delay max ms", true],
  ["main.titleEventsPerSec", "page-title-updated events / s", null],
  ["Memory (MB)"],
  ...memKeys.flatMap((k) => [
    ["mem." + k + ".privateMB.total", "private, process tree @" + k.slice(1) + "s", true],
    ["mem." + k + ".workingSetMB.total", "working set, process tree @" + k.slice(1) + "s", true],
    ["mem." + k + ".processes", "processes in the tree @" + k.slice(1) + "s", null]
  ]),
  ["gateway.privPeakMB", "gateway private, peak", true],
  ["gateway.privGrowthMBPerMin", "gateway private, growth per minute", true],
  ["Startup and noise"],
  ["launchMs", "launch all apps ms", true],
  ["machineBusyBeforePct", "machine CPU before io.CD started (noise)", null]
];

(function headline() {
  document.getElementById("headline-note").textContent = DATA.length > 1
    ? "Median across runs; ± is half the run-to-run spread. A change smaller than the spread of either side is marked within noise."
    : "Median across runs; ± is half the run-to-run spread.";
  const t = document.getElementById("headline");
  const head = el("thead"), hr = el("tr");
  hr.append(el("th", {}, ""));
  DATA.forEach((d, i) => { const th = el("th"); th.append(swatch(i), d.label); hr.append(th); if (i > 0) hr.append(el("th", {}, "vs " + base.label)); });
  head.append(hr); t.append(head);
  const tb = el("tbody");
  for (const row of HEADLINE) {
    if (row.length === 1) {
      const r = el("tr", { class: "group" }); const td = el("td", { colspan: String(DATA.length * 2) }, row[0]); r.append(td); tb.append(r);
      continue;
    }
    const [p, name, lowerIsBetter] = row;
    if (DATA.every((d) => typeof get(d.median, p) !== "number")) continue;
    const r = el("tr"); r.append(el("td", {}, name));
    const bv = get(base.median, p);
    DATA.forEach((d, i) => {
      const v = get(d.median, p), s = get(d.spread, p);
      const td = el("td", {}, fmt(v));
      if (typeof s === "number" && d.runs > 1) td.append(el("span", { class: "spread" }, "±" + (s / 2).toFixed(1) + "%"));
      r.append(td);
      if (i === 0) return;
      const dc = el("td");
      if (typeof v === "number" && typeof bv === "number" && bv !== 0) {
        const delta = ((v - bv) / Math.abs(bv)) * 100;
        const noise = Math.max(get(d.spread, p) || 0, get(base.spread, p) || 0);
        let cls = "same", word = "";
        if (Math.abs(delta) <= noise) word = "within noise";
        else if (lowerIsBetter !== null) { const good = lowerIsBetter ? delta < 0 : delta > 0; cls = good ? "better" : "worse"; word = good ? "better" : "worse"; }
        dc.textContent = (delta > 0 ? "+" : "") + (Math.abs(delta) >= 100 ? Math.round(delta) : delta.toFixed(1)) + "%";
        if (word) { const w = el("span", { class: cls }, " " + word); dc.append(w); }
      } else dc.textContent = "-";
      r.append(dc);
    });
    tb.append(r);
  }
  t.append(tb);
})();

// ---------- charts
const charts = document.getElementById("charts");
function card(title, sub) {
  const c = el("div", { class: "card" });
  c.append(el("h2", {}, title));
  if (sub) c.append(el("p", { class: "note" }, sub));
  c.append(legend());
  charts.append(c);
  return c;
}

// Grouped horizontal bars: one row per item, one bar per label. log=true for values spanning orders of magnitude.
function barChart(c, items, opts) {
  const n = DATA.length, barH = Math.min(18, Math.max(10, Math.floor(42 / n))), gap = 2, rowGap = 14;
  const labelW = Math.max(...items.map((it) => textWidth(it.name, 12))) + 12;
  const values = items.flatMap((it) => DATA.map((d) => it.get(d))).filter((v) => typeof v === "number");
  const W = 640, valW = 64, plotW = W - labelW - valW, top = 8, axisH = 22;
  const rowH = n * barH + (n - 1) * gap;
  const H = top + items.length * (rowH + rowGap) + axisH;
  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": opts.title });
  let x, ticks;
  if (opts.log) {
    const lo = 1, hi = Math.max(10, ...values);
    const maxExp = Math.ceil(Math.log10(hi));
    x = (v) => labelW + (Math.log10(Math.max(lo, v)) / maxExp) * plotW;
    ticks = Array.from({ length: maxExp + 1 }, (_, i) => Math.pow(10, i));
  } else {
    const hi = niceMax(Math.max(0, ...values));
    x = (v) => labelW + (Math.max(0, v) / hi) * plotW;
    ticks = Array.from({ length: 5 }, (_, i) => (hi / 4) * i);
  }
  const plotBottom = H - axisH;
  for (const t of ticks) {
    const tx = Math.round(x(t)) + 0.5;
    svg.append(svgEl("line", { class: "grid", x1: tx, x2: tx, y1: top - 4, y2: plotBottom }));
    svg.append(svgEl("text", { x: tx, y: plotBottom + 15, "text-anchor": "middle" }, opts.tickFmt ? opts.tickFmt(t) : fmt(t)));
  }
  svg.append(svgEl("line", { class: "axis", x1: labelW + 0.5, x2: labelW + 0.5, y1: top - 4, y2: plotBottom }));
  items.forEach((it, r) => {
    const y0 = top + r * (rowH + rowGap);
    svg.append(svgEl("text", { class: "cat", x: labelW - 8, y: y0 + rowH / 2 + 4, "text-anchor": "end" }, it.name));
    DATA.forEach((d, i) => {
      const v = it.get(d), y = y0 + i * (barH + gap);
      if (typeof v !== "number") {
        svg.append(svgEl("text", { x: labelW + 6, y: y + barH / 2 + 4 }, "no data"));
        return;
      }
      const w = Math.max(1, x(v) - labelW), rr = Math.min(4, w / 2, barH / 2);
      // 4px rounded data end, square at the baseline
      svg.append(svgEl("path", { d: "M" + labelW + "," + y + "h" + (w - rr) + "a" + rr + "," + rr + " 0 0 1 " + rr + "," + rr + "v" + (barH - 2 * rr) + "a" + rr + "," + rr + " 0 0 1 " + (-rr) + "," + rr + "h" + (rr - w) + "z", fill: color(i) }));
      if (n <= 4) svg.append(svgEl("text", { class: "val", x: labelW + w + 4, y: y + barH / 2 + 4 }, fmt(v) + (opts.unit || "")));
    });
    const hit = svgEl("rect", { class: "hit", x: 0, y: y0 - rowGap / 2, width: W, height: rowH + rowGap });
    hit.addEventListener("mousemove", (ev) => showTip(ev, DATA.map((d, i) => ({ i, name: d.label, value: fmt(it.get(d)) + (opts.unit || "") })), it.name));
    hit.addEventListener("mouseleave", hideTip);
    svg.insertBefore(hit, svg.firstChild);
  });
  c.append(svg);
  c.append(dataTable(["", ...DATA.map((d) => d.label)], items.map((it) => [it.name, ...DATA.map((d) => fmt(it.get(d)))])));
}

// Line chart over the recording window with a crosshair tooltip.
function lineChart(c, seriesOf, opts) {
  const series = DATA.map((d) => seriesOf(d) || []);
  const all = series.flat();
  if (!all.length) { c.append(el("p", { class: "note" }, "No samples in these results.")); return; }
  const endText = (i) => DATA[i].label + " " + fmt(series[i][series[i].length - 1][1]);
  const directLabels = DATA.length <= 4;
  const R = directLabels ? Math.max(24, ...series.map((s, i) => (s.length ? textWidth(endText(i)) + 14 : 0))) : 24;
  const W = 640, H = 260, L = 48, T = 10, B = 28;
  const tMax = Math.max(...all.map((p) => p[0]), 1), vMax = niceMax(Math.max(...all.map((p) => p[1])) * 1.05);
  const x = (t) => L + (t / tMax) * (W - L - R), y = (v) => T + (1 - v / vMax) * (H - T - B);
  const svg = svgEl("svg", { viewBox: "0 0 " + W + " " + H, role: "img", "aria-label": opts.title });
  for (let i = 0; i <= 4; i++) {
    const v = (vMax / 4) * i, ty = Math.round(y(v)) + 0.5;
    svg.append(svgEl("line", { class: i ? "grid" : "axis", x1: L, x2: W - R, y1: ty, y2: ty }));
    svg.append(svgEl("text", { x: L - 6, y: ty + 4, "text-anchor": "end" }, fmt(v)));
  }
  const step = tMax > 120 ? 30 : tMax > 40 ? 15 : 5;
  for (let t = 0; t <= tMax; t += step) svg.append(svgEl("text", { x: x(t), y: H - 8, "text-anchor": "middle" }, t + "s"));
  const ends = [];
  series.forEach((s, i) => {
    if (!s.length) return;
    svg.append(svgEl("path", { d: s.map((p, k) => (k ? "L" : "M") + x(p[0]).toFixed(1) + "," + y(p[1]).toFixed(1)).join(""), fill: "none", stroke: color(i), "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    const last = s[s.length - 1];
    svg.append(svgEl("circle", { cx: x(last[0]), cy: y(last[1]), r: 4, fill: color(i), stroke: "var(--surface-1)", "stroke-width": 2 }));
    ends.push({ i, y: y(last[1]), x: x(last[0]), text: endText(i) });
  });
  if (directLabels) {
    ends.sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
    ends.forEach((e) => svg.append(svgEl("text", { class: "val", x: e.x + 8, y: e.y + 4 }, e.text)));
  }
  const cross = svgEl("line", { class: "cross", y1: T, y2: H - B, visibility: "hidden" });
  svg.append(cross);
  const hit = svgEl("rect", { class: "hit", x: L, y: T, width: W - L - R, height: H - T - B });
  hit.style.fill = "transparent";
  hit.addEventListener("mousemove", (ev) => {
    const box = svg.getBoundingClientRect(), sx = ((ev.clientX - box.left) / box.width) * W;
    const t = ((sx - L) / (W - L - R)) * tMax;
    const near = (s) => s.reduce((b, p) => (!b || Math.abs(p[0] - t) < Math.abs(b[0] - t) ? p : b), null);
    const pts = series.map(near);
    const at = (pts.find(Boolean) || [0])[0];
    cross.setAttribute("x1", x(at)); cross.setAttribute("x2", x(at)); cross.setAttribute("visibility", "visible");
    showTip(ev, DATA.map((d, i) => ({ i, name: d.label, value: pts[i] ? fmt(pts[i][1]) + (opts.unit || "") : "-" })), at + " s into the recording");
  });
  hit.addEventListener("mouseleave", () => { cross.setAttribute("visibility", "hidden"); hideTip(); });
  svg.append(hit);
  c.append(svg);
  const ts = [...new Set(all.map((p) => p[0]))].sort((a, b) => a - b);
  c.append(dataTable(["s", ...DATA.map((d) => d.label)], ts.map((t) => [String(t), ...series.map((s) => { const p = s.find((q) => q[0] === t); return p ? fmt(p[1]) : "-"; })])));
}

const CATS = [
  ["main", "main process"], ["gpu", "GPU process"], ["priceApps", "price-app renderers"], ["webGroupFrames", "web-group frames"],
  ["gateway", "gateway"], ["launcher", "launcher"], ["utility", "utility processes"], ["otherRenderers", "other renderers"]
];
const present = (p) => DATA.some((d) => typeof get(d.median, p) === "number");

barChart(card("CPU by process type", "% of one core, averaged over the recording. Median across runs."),
  CATS.filter(([k]) => present("cpu." + k)).map(([k, name]) => ({ name, get: (d) => get(d.median, "cpu." + k) })),
  { title: "CPU by process type", unit: "%" });

for (const k of memKeys) {
  barChart(card("Memory by process type @" + k.slice(1) + "s", "Private MB, " + k.slice(1) + " seconds into the recording. Median across runs."),
    CATS.filter(([c]) => present("mem." + k + ".privateMB." + c)).map(([c, name]) => ({ name, get: (d) => get(d.median, "mem." + k + ".privateMB." + c) })),
    { title: "Memory by process type", unit: " MB" });
}
if (!memKeys.length) card("Memory by process type", "No memory snapshot in these results: --mem-at was later than --duration.");

lineChart(card("Gateway memory through the recording", "Private MB every 5 s. Median across runs at each point."),
  (d) => d.gatewaySeries, { title: "Gateway memory", unit: " MB" });

barChart(card("Latency p95", "Milliseconds, log scale: one step is ten times longer. Median across runs."),
  [["selected.priceLatP95", "visible: price message"], ["selected.paintLatP95", "visible: price to frame"], ["selected.titleEchoLatP95", "visible: title echo"],
    ["selected.titleFreshP95", "visible: title freshness"], ["background.priceLatP95", "background: price message"], ["background.titleEchoLatP95", "background: title echo"]]
    .filter(([p]) => present(p)).map(([p, name]) => ({ name, get: (d) => get(d.median, p) })),
  { title: "Latency p95", unit: " ms", log: true, tickFmt: (t) => (t >= 1000 ? t / 1000 + "s" : t + "ms") });

barChart(card("Title events", "Per second, all apps. The load is what the apps write; delivered is what io.CD passed on."),
  [["throughput.titleWritesPerSec", "written (the load)"], ["throughput.titleEventsDeliveredPerSec", "delivered"]]
    .filter(([p]) => present(p)).map(([p, name]) => ({ name, get: (d) => get(d.median, p) })),
  { title: "Title events", unit: "/s" });
`;

main();
