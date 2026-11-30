#!/usr/bin/env node
// Installs an io.CD build into iocd/components/iocd with the io.Connect Desktop CLI (`iocd components install`).
//
//   npm run iocd:install -- <version>        e.g. 10.7.0-dev.261127T1445, 10.7.0-nightly.261129T2220, 10.6.0
//
// Builds come from the interopio/iocd-components GitHub releases; -dev and -nightly builds are pre-releases there,
// so usePrereleases is on. iocd/ is gitignored: the build, the CLI's own state and your licence key
// (iocd/config/iocd.license.key) stay on this machine. The CLI rewrites iocd/config/iocd.cli.config.json itself.

"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
    console.error("usage: npm run iocd:install -- <version>   e.g. 10.7.0-dev.261127T1445");
    process.exit(2);
}

const dir = path.resolve(__dirname, "..", "iocd");
fs.mkdirSync(path.join(dir, "config"), { recursive: true });
const pkg = path.join(dir, "package.json");
if (!fs.existsSync(pkg)) {
    fs.writeFileSync(pkg, JSON.stringify({ name: "iocd-spikes-iocd", version: "1.0.0", private: true }, null, 2) + "\n");
}
fs.writeFileSync(path.join(dir, "config", "iocd.cli.config.json"), JSON.stringify({
    components: {
        store: { github: { repo: "interopio/iocd-components/releases", usePrereleases: true } },
        list: { iocd: version }
    }
}, null, 4) + "\n");

console.log(`installing iocd@${version} into ${path.join(dir, "components", "iocd")}`);
const cli = spawn("npx", ["--yes", "--package=@interopio/iocd-cli@latest", "iocd", "components", "install", `iocd@${version}`], { cwd: dir, stdio: "inherit", shell: true });
cli.on("exit", (code) => {
    if (code !== 0) {
        process.exit(code ?? 1);
    }
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, "components", "iocd", "resources", "metadata.json"), "utf8"));
        const b = meta.buildInfo || {};
        console.log(`installed ${b.version || meta.version} (Electron ${meta.electronVersion}${b.branch ? `, branch ${b.branch}` : ""}${b.commit ? ` @ ${b.commit.slice(0, 10)}` : ""})`);
    } catch {
        console.log("installed (no resources/metadata.json to report the build from)");
    }
    if (!fs.existsSync(path.join(dir, "config", "iocd.license.key"))) {
        console.log("next: put your io.CD licence key in iocd/config/iocd.license.key (a packaged io.CD will not start without one)");
    }
    const { readLocal } = require("../lib/iocd");
    if (process.env.IOCD_PATH || readLocal().iocd) {
        console.log(`note: the spikes still use ${process.env.IOCD_PATH ? "IOCD_PATH" : "the io.CD set with iocd:use"}; switch with: npm run iocd:use -- --reset`);
    }
});
