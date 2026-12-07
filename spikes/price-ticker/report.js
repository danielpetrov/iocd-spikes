// The headline metrics and the console tables the bench prints, shared by bench.js, compare.js and chart.js.

"use strict";

const fs = require("fs");
const path = require("path");

const RESULTS = path.join(__dirname, "results");

// [path, label, lowerIsBetter]. Memory rows follow the --mem-at snapshots a result has: the process-tree totals at
// every snapshot, and the breakdown by process type at the last one.
function keyMetrics(memKeys) {
    const keys = [...memKeys].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    const last = keys[keys.length - 1];
    const at = (k) => k.slice(1);
    return [
        ["cpu.total", "CPU io.CD tree (% of 1 core)", true],
        ["throughput.titleWritesPerSec", "Title writes / s, all apps (demand)", null],
        ["throughput.titleEventsDeliveredPerSec", "Title events delivered / s, all apps", false],
        ["throughput.deliveredShare", "Share of title writes delivered", false],
        ["efficiency.cpuSecPer1kEvents", "CPU-s per 1,000 delivered title events", true],
        ["throughput.priceMsgsPerSec", "Price messages received / s, all apps", false],
        ["cpu.main", "CPU main", true],
        ["cpu.gpu", "CPU GPU", true],
        ["cpu.priceApps", "CPU price-app renderers", true],
        ["cpu.webGroupFrames", "CPU web-group frames", true],
        ["cpu.gateway", "CPU gateway", true],
        ["machineCpuPct", "Machine CPU (% all cores)", true],
        ["main.jsBusyPct", "Main JS busy % (profile runs only)", true],
        ["cpu.utility", "CPU utility processes", true],
        ["cpu.otherRenderers", "CPU other renderers", true],
        ["machineBusyBeforePct", "Machine CPU before io.CD (noise)", null],
        ["main.eldP99", "Main event-loop delay p99 ms", true],
        ["main.eldMax", "Main event-loop delay max ms", true],
        ["main.titleEventsPerSec", "page-title-updated / s (main)", null],
        ...keys.map((k) => [`mem.${k}.privateMB.total`, `Memory @${at(k)}s private MB (tree)`, true]),
        ...keys.map((k) => [`mem.${k}.workingSetMB.total`, `Memory @${at(k)}s working set MB (tree)`, true]),
        ...(last ? [
            [`mem.${last}.privateMB.main`, `Memory @${at(last)}s private MB main`, true],
            [`mem.${last}.privateMB.gateway`, `Memory @${at(last)}s private MB gateway`, true],
            [`mem.${last}.privateMB.webGroupFrames`, `Memory @${at(last)}s private MB web-group frames`, true],
            [`mem.${last}.privateMB.priceApps`, `Memory @${at(last)}s private MB price apps`, true],
            [`mem.${last}.processes`, `Processes in io.CD tree @${at(last)}s`, null]
        ] : []),
        ["selected.priceLatP95", "Selected: price latency p95 ms", true],
        ["selected.paintLatP95", "Selected: price->frame p95 ms", true],
        ["selected.titleWritesPerAppSec", "Selected: title writes / app / s", false],
        ["selected.titleFreshP50", "Selected: title freshness p50 ms", true],
        ["selected.titleFreshP95", "Selected: title freshness p95 ms", true],
        ["background.titleFreshP95", "Background: title freshness p95 ms", true],
        ["selected.titleEchoLatP50", "Selected: title echo p50 ms", true],
        ["selected.titleEchoLatP95", "Selected: title echo p95 ms", true],
        ["selected.titleEchoRatio", "Selected: title echo ratio", false],
        ["background.priceLatP95", "Background: price latency p95 ms", true],
        ["background.titleWritesPerAppSec", "Background: title writes / app / s", null],
        ["background.titleEchoLatP95", "Background: title echo p95 ms", true],
        ["gateway.privGrowthMBPerMin", "Gateway private MB growth / min", true],
        ["gateway.privPeakMB", "Gateway private MB peak", true],
        ["launchMs", "Launch all apps ms", true]
    ];
}

// The default snapshots (--mem-at 45,90). history.csv's columns are these, so they stay fixed whatever --mem-at was.
const KEY_METRICS = keyMetrics(["s45", "s90"]);

function memKeysOf(...metrics) {
    return [...new Set(metrics.flatMap((m) => Object.keys((m && m.mem) || {})))];
}

function printRun(m) {
    const rows = keyMetrics(memKeysOf(m)).map(([p, label]) => [label, fmt(get(m, p))]);
    console.table(Object.fromEntries(rows));
}

// The median of each headline metric with its runs and spread; against a baseline, the change and whether it is
// better, worse or within the run-to-run noise of either side.
function printSummary(result, baseline, prefix = "[bench]") {
    console.log(`\n${prefix} ${result.label} - median of ${result.runs.length} run(s)${baseline ? ` vs ${baseline.label}` : ""}`);
    const table = {};
    for (const [p, label, lowerIsBetter] of keyMetrics(memKeysOf(result.median, baseline && baseline.median))) {
        const v = get(result.median, p);
        const spread = result.runs.map((r) => get(r.metrics, p)).filter((x) => typeof x === "number");
        const row = { value: fmt(v), runs: spread.map(fmt).join(" / "), spread: fmtSpread(get(result.spreadPct, p)) };
        if (baseline) {
            const b = get(baseline.median, p);
            row.baseline = fmt(b);
            if (typeof v === "number" && typeof b === "number" && b !== 0) {
                const d = ((v - b) / Math.abs(b)) * 100;
                const noise = Math.max(get(result.spreadPct, p) || 0, get(baseline.spreadPct || {}, p) || 0);
                const verdict = Math.abs(d) <= noise ? " within noise" : lowerIsBetter === null ? "" : (lowerIsBetter ? d < 0 : d > 0) ? " better" : " worse";
                row.delta = `${d > 0 ? "+" : ""}${d.toFixed(1)}%${verdict}`;
            }
        }
        table[label] = row;
    }
    console.table(table);
}

// Why two results may not be comparable: a different scenario, machine or power state, single or noisy runs.
function comparability(list) {
    const out = [];
    const opt = (r) => r.options || {};
    const scenario = { count: "apps", group: "tabs per group", titleIntervalMs: "title interval ms", echo: "echo", warmup: "warm-up s", duration: "recording s" };
    for (const k of Object.keys(scenario)) {
        if (new Set(list.map((r) => String(opt(r)[k]))).size > 1) {
            out.push(`${scenario[k]} differs: ${list.map((r) => `${r.label} ${opt(r)[k]}`).join(", ")}`);
        }
    }
    const cpu = (r) => (r.machine && r.machine.cpuModel) || "?";
    if (new Set(list.map(cpu)).size > 1) {
        out.push(`measured on different machines: ${list.map((r) => `${r.label} ${cpu(r)}`).join(", ")}`);
    }
    const power = (r) => (r.machine && r.machine.power ? `${r.machine.power.mode}${r.machine.power.onAC ? "" : " on battery"}` : "?");
    if (new Set(list.map(power)).size > 1) {
        out.push(`different power modes: ${list.map((r) => `${r.label} ${power(r)}`).join(", ")}`);
    }
    for (const r of list) {
        if (r.runs.length < 2) out.push(`${r.label} has a single run: no spread, so a small change cannot be told from noise`);
        const noisy = r.runs.filter((x) => x.metrics && x.metrics.noisy).length;
        if (noisy) out.push(`${r.label}: ${noisy} of ${r.runs.length} run(s) started on a busy machine`);
    }
    return out;
}

// Results by label (results/<label>.json) or by path to any .json; with no names, every results/*.json oldest first.
function loadResults(names, prefix = "[report]") {
    let files;
    if (names.length) {
        files = names.map((n) => {
            const f = /\.json$/i.test(n) ? path.resolve(n) : path.join(RESULTS, `${n}.json`);
            if (!fs.existsSync(f)) {
                console.error(`${prefix} no results file ${f}`);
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
            console.log(`${prefix} skipping ${path.basename(f)}: ${e.message}`);
            continue;
        }
        if (r && r.label && r.median && Array.isArray(r.runs)) {
            list.push(r);
        } else if (names.length) {
            console.log(`${prefix} skipping ${path.basename(f)}: not a bench results file`);
        }
    }
    return names.length ? list : list.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function fmtSpread(s) {
    return typeof s === "number" ? `±${(s / 2).toFixed(1)}%` : "-";
}

function get(o, p) {
    return p.split(".").reduce((a, k) => (a == null ? undefined : a[k]), o);
}

function fmt(v) {
    return typeof v === "number" ? (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 100) / 100) : v === undefined ? "-" : String(v);
}

module.exports = { RESULTS, KEY_METRICS, keyMetrics, printRun, printSummary, comparability, loadResults, get, fmt };
