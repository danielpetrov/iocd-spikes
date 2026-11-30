// Finds the io.CD build a spike runs against, and its licence key.
//
// io.CD, first match wins:
//   1. --iocd <path>             flag on bench.js / start.js
//   2. IOCD_PATH                 environment variable
//   3. iocd.local.json           written by `npm run iocd:use -- <path>` (gitignored, this machine only)
//   4. iocd/components/iocd      where `npm run iocd:install -- <version>` puts a build
//
// The path can be any of:
//   - the folder that holds io-connect-desktop.exe (an installed component, an unzipped build)
//   - io-connect-desktop.exe itself
//   - an io.CD CLI project or seed (uses its components/iocd)
//   - a Windows installation, e.g. %LOCALAPPDATA%\io-connect-desktop (uses its newest app-<version> folder, since
//     the exe at its root is only a launcher stub)
//
// Licence key, first match wins: --license <file>, IOCD_LICENSE_KEY (the key itself), IOCD_LICENSE_FILE,
// iocd.local.json, iocd/config/iocd.license.key, and finally the build's own resources/license.key (io.CD reads that
// one itself). A packaged io.CD has no development-mode bypass and will not start without a key.

"use strict";

const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const LOCAL = path.join(REPO, "iocd.local.json");
const EXE = "io-connect-desktop.exe";
const DEFAULT_DIR = path.join(REPO, "iocd", "components", "iocd");
const DEFAULT_KEY = path.join(REPO, "iocd", "config", "iocd.license.key");

function readLocal() {
    try {
        return JSON.parse(fs.readFileSync(LOCAL, "utf8"));
    } catch {
        return {};
    }
}

function writeLocal(settings) {
    if (!settings || (!settings.iocd && !settings.license)) {
        fs.rmSync(LOCAL, { force: true });
        return;
    }
    fs.writeFileSync(LOCAL, JSON.stringify(settings, null, 2) + "\n");
}

const hasExe = (dir) => fs.existsSync(path.join(dir, EXE));

// Whatever the user pointed at -> the folder that holds the real io-connect-desktop.exe.
function buildDir(p) {
    let dir = path.resolve(p);
    if (!fs.existsSync(dir)) {
        throw new Error(`${dir} does not exist`);
    }
    if (fs.statSync(dir).isFile()) {
        dir = path.dirname(dir);
    }
    // Windows installation: launcher stub + Update.exe next to app-<version> folders; take the newest
    if (fs.existsSync(path.join(dir, "Update.exe"))) {
        const apps = fs.readdirSync(dir)
            .filter((n) => n.startsWith("app-") && hasExe(path.join(dir, n)))
            .sort((a, b) => fs.statSync(path.join(dir, b)).mtimeMs - fs.statSync(path.join(dir, a)).mtimeMs);
        if (apps.length) {
            return path.join(dir, apps[0]);
        }
    }
    if (hasExe(dir)) {
        return dir;
    }
    const component = path.join(dir, "components", "iocd");
    if (hasExe(component)) {
        return component;
    }
    throw new Error(`no ${EXE} in ${dir}, its components/iocd or its app-* folders`);
}

function buildInfo(dir) {
    try {
        const meta = JSON.parse(fs.readFileSync(path.join(dir, "resources", "metadata.json"), "utf8"));
        const b = meta.buildInfo || {};
        return { version: b.version || meta.version, electron: meta.electronVersion, buildDate: meta.buildDate, type: b.type, branch: b.branch, commit: b.commit };
    } catch {
        const m = /^app-(.+)$/.exec(path.basename(dir));
        return m ? { version: m[1] } : undefined;
    }
}

function keyFile(file, source) {
    const f = path.resolve(file);
    if (!fs.existsSync(f)) {
        throw new Error(`licence key file from ${source} does not exist: ${f}`);
    }
    return { key: fs.readFileSync(f, "utf8").trim(), file: f, source };
}

function resolveLicense(dir, licenseFlag, local) {
    if (licenseFlag) {
        return keyFile(licenseFlag, "--license");
    }
    if (process.env.IOCD_LICENSE_KEY) {
        return { key: process.env.IOCD_LICENSE_KEY.trim(), source: "IOCD_LICENSE_KEY" };
    }
    if (process.env.IOCD_LICENSE_FILE) {
        return keyFile(process.env.IOCD_LICENSE_FILE, "IOCD_LICENSE_FILE");
    }
    if (local.license) {
        return keyFile(local.license, "iocd.local.json");
    }
    if (fs.existsSync(DEFAULT_KEY)) {
        return keyFile(DEFAULT_KEY, "iocd/config/iocd.license.key");
    }
    if (dir && fs.existsSync(path.join(dir, "resources", "license.key"))) {
        return { key: undefined, file: path.join(dir, "resources", "license.key"), source: "the build's resources/license.key" };
    }
    return undefined;
}

// Returns { dir, exe, systemConfig, source, given, build, license } or undefined when nothing is configured and
// iocd/components/iocd is empty. Throws when a configured path does not lead to an io.CD.
function resolveIocd({ flag, licenseFlag } = {}) {
    const local = readLocal();
    const candidates = [
        [flag, "--iocd"],
        [process.env.IOCD_PATH, "IOCD_PATH"],
        [local.iocd, "iocd.local.json (npm run iocd:use)"]
    ];
    if (flag === true) {
        throw new Error("--iocd needs a path");
    }
    if (licenseFlag === true) {
        throw new Error("--license needs a key file");
    }
    let found;
    for (const [given, source] of candidates) {
        if (given) {
            try {
                found = { dir: buildDir(given), source, given };
            } catch (e) {
                throw new Error(`io.CD from ${source}: ${e.message}`);
            }
            break;
        }
    }
    if (!found && hasExe(DEFAULT_DIR)) {
        found = { dir: DEFAULT_DIR, source: "iocd/ (npm run iocd:install)", given: DEFAULT_DIR };
    }
    if (!found) {
        return undefined;
    }
    const systemConfig = path.join(found.dir, "config", "system.json");
    if (!fs.existsSync(systemConfig)) {
        throw new Error(`io.CD at ${found.dir} has no config/system.json`);
    }
    return { ...found, exe: path.join(found.dir, EXE), systemConfig, build: buildInfo(found.dir), license: resolveLicense(found.dir, licenseFlag, local) };
}

// For spawning io.CD: no ELECTRON_RUN_AS_NODE, and the key in IOCD_LICENSE_KEY when it came from a file or the env.
function iocdEnv(iocd) {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    if (iocd.license && iocd.license.key) {
        env.IOCD_LICENSE_KEY = iocd.license.key;
    }
    return env;
}

function describe(iocd) {
    const b = iocd.build || {};
    const what = [b.version || "unknown version", b.branch && `branch ${b.branch}`, b.commit && `@ ${b.commit.slice(0, 10)}`].filter(Boolean).join(", ");
    return `io.CD ${what}\n  at      ${iocd.dir}\n  from    ${iocd.source}${iocd.given !== iocd.dir ? ` (${iocd.given})` : ""}\n  licence ${iocd.license ? iocd.license.source : "NONE - io.CD will not start"}`;
}

// The single check bench.js and start.js run before starting io.CD.
function requireIocd(args) {
    if (process.platform !== "win32") {
        throw new Error("starting io.CD is Windows-only here (a macOS build is an .app bundle)");
    }
    const iocd = resolveIocd({ flag: args.iocd, licenseFlag: args.license });
    if (!iocd) {
        throw new Error("no io.CD configured. Either\n  npm run iocd:use -- <path to an io.CD>      e.g. %LOCALAPPDATA%\\io-connect-desktop\n  npm run iocd:install -- <version>           e.g. 10.7.0-dev.261127T1445");
    }
    if (!iocd.license) {
        throw new Error(`${describe(iocd)}\nno licence key: npm run iocd:use -- --license <file>, set IOCD_LICENSE_KEY, or put it in iocd/config/iocd.license.key`);
    }
    return iocd;
}

module.exports = { REPO, LOCAL, resolveIocd, requireIocd, buildDir, readLocal, writeLocal, iocdEnv, describe };
