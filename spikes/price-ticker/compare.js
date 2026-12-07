#!/usr/bin/env node
// Compares bench results that already exist, without measuring again: the same table the bench prints with --compare.
//
//   node spikes/price-ticker/compare.js ws messagePort          messagePort against ws (the first is the baseline)
//   node spikes/price-ticker/compare.js base a b                a against base, then b against base
//   node spikes/price-ticker/compare.js C:\other\ws.json mp     a results file from anywhere, e.g. another machine
//   node spikes/price-ticker/compare.js                         the two newest results in results/
//
// A name is results/<name>.json; anything ending in .json is a path.

"use strict";

const { printSummary, comparability, loadResults } = require("./report");

const names = process.argv.slice(2);
const bad = names.find((n) => n.startsWith("--"));
if (bad) {
    console.error(`[compare] unknown option ${bad} - give two or more labels or .json files, the first is the baseline`);
    process.exit(1);
}
if (names.length === 1) {
    console.error("[compare] give two or more labels or .json files, the first is the baseline");
    process.exit(1);
}

let list = loadResults(names, "[compare]");
if (!names.length) {
    list = list.slice(-2);
}
if (list.length < 2) {
    console.error(`[compare] need two results, found ${list.length} - run the bench first (npm run price-ticker:bench -- --label <name>)`);
    process.exit(1);
}

const [baseline, ...others] = list;
const warnings = comparability(list);
if (warnings.length) {
    console.log("[compare] not measured the same way - read the deltas with that in mind:");
    for (const w of warnings) console.log(`  - ${w}`);
}
for (const r of others) {
    printSummary(r, baseline, "[compare]");
}
