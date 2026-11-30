#!/usr/bin/env node
// Manual run of the price-ticker spike: price server + io.CD with an isolated profile that holds only the spike's
// apps. The launcher service starts with io.CD and opens the apps; nothing is measured. Ctrl+C stops the apps,
// io.CD and the server.
//
//   node spikes/price-ticker/start.js [--iocd <dir>] [--license <file>] [--count 60] [--group 3]
//                                     [--title-interval 30] [--echo true] [--port 8787] [--rdp-port 9223]
//                                     [--inspect-port 9339]
//
// Which io.CD and key: `npm run iocd:use -- <path>` once, or --iocd / --license per run (lookup order in lib/iocd.js).
// While it runs, the price server takes {cmd:"launch", settings:{...}} and {cmd:"stop"} on POST /control, e.g.
//   curl -X POST http://127.0.0.1:8787/control -H "content-type: application/json" -d "{\"cmd\":\"launch\",\"settings\":{\"count\":30}}"
// --rdp-port opens Chromium's remote debugging port for diag.js. --inspect-port opens the main-process inspector, so
// bench.js --attach (same --count/--group) can measure this io.CD without starting its own.

"use strict";

const { spawn, execFile } = require("child_process");
const fs = require("fs");
const http = require("http");
const path = require("path");

const REPO = path.resolve(__dirname, "../..");
const { requireIocd, iocdEnv, describe } = require("../../lib/iocd");
const args = {};
for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a.startsWith("--")) {
        const next = process.argv[i + 1];
        args[a.slice(2)] = next === undefined || next.startsWith("--") ? true : (i++, next);
    }
}
const opt = {
    count: Number(args.count ?? 60),
    group: Number(args.group ?? 3),
    titleIntervalMs: Number(args["title-interval"] ?? 30),
    echo: String(args.echo ?? "true") !== "false",
    port: Number(args.port ?? 8787),
    rdpPort: args["rdp-port"] ? Number(args["rdp-port"]) : undefined,
    inspectPort: args["inspect-port"] ? Number(args["inspect-port"]) : undefined
};
let iocd;
try {
    iocd = requireIocd(args);
} catch (e) {
    console.error(e.message);
    process.exit(2);
}

// isolated profile: the spike's apps only, absolute file URLs, the scenario in the launcher service's context
const root = path.join(__dirname, ".bench", "manual");
const apps = path.join(root, "apps");
fs.mkdirSync(apps, { recursive: true });
const spikeUrl = "file:///" + __dirname.replace(/\\/g, "/") + "/";
const defs = JSON.parse(fs.readFileSync(path.join(REPO, "config", "apps", "spike-price-ticker.json"), "utf8"));
for (const d of defs) {
    d.details.url = d.details.url.replace("file:///../spikes/price-ticker/", spikeUrl);
    if (d.name === "spike-price-ticker-launcher") {
        d.details.context = { count: opt.count, groupSize: opt.group, titleIntervalMs: opt.titleIntervalMs, echo: opt.echo, wsUrl: `ws://127.0.0.1:${opt.port}`, autoLaunch: true };
    }
}
fs.writeFileSync(path.join(apps, "spike-price-ticker.json"), JSON.stringify(defs, null, 4));
const overrideFile = path.join(root, "system.override.json");
fs.writeFileSync(overrideFile, JSON.stringify({
    appStores: [{ type: "path", details: { path: apps } }],
    folders: { userData: path.join(root, "userdata") },
    shutdownOnEmptyAppList: false
}, null, 2));

const post = (p, body) => new Promise((resolve) => {
    const req = http.request({ host: "127.0.0.1", port: opt.port, path: p, method: "POST", headers: { "content-type": "application/json" } }, (res) => {
        res.resume();
        res.on("end", resolve);
    });
    req.on("error", resolve);
    req.end(JSON.stringify(body || {}));
});

const server = spawn(process.execPath, [path.join(__dirname, "server.js"), "--port", String(opt.port)], { stdio: ["ignore", "inherit", "inherit"] });
const rdp = opt.rdpPort ? [`--remote-debugging-port=${opt.rdpPort}`] : [];
const inspect = opt.inspectPort ? [`--inspect=${opt.inspectPort}`] : [];
const iocdArgs = [...inspect, ...rdp, `--config=${iocd.systemConfig}`, "--configOverrides", `--config0=${overrideFile}`];
console.log(`[start] ${describe(iocd).replace(/\n/g, "\n[start] ")}`);
console.log(`[start] ${opt.count} apps in tab groups of ${opt.group}, title every ${opt.titleIntervalMs}ms; Ctrl+C to stop`);
const proc = spawn(iocd.exe, iocdArgs, { cwd: iocd.dir, env: iocdEnv(iocd), stdio: "ignore", windowsHide: false });

let stopping = false;
async function stop(code) {
    if (stopping) {
        return;
    }
    stopping = true;
    console.log("[start] stopping");
    await Promise.race([post("/control", { cmd: "stop" }), new Promise((r) => setTimeout(r, 3000))]);
    await new Promise((r) => execFile("taskkill", ["/T", "/F", "/PID", String(proc.pid)], () => r()));
    server.kill();
    process.exit(code);
}
proc.on("exit", (code) => {
    console.log(`[start] io.CD exited (${code})`);
    stop(0);
});
process.on("SIGINT", () => stop(0));
