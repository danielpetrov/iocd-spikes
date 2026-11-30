#!/usr/bin/env node
// Remembers which io.CD the spikes run against, on this machine only (iocd.local.json, gitignored).
//
//   npm run iocd:use -- <path> [--license <file>]   use this io.CD (and key) from now on
//   npm run iocd:use -- --license <file>            only set the key
//   npm run iocd:use                                show what bench/start will use, and why
//   npm run iocd:use -- --reset                     forget both
//
// <path> can be the folder with io-connect-desktop.exe, the exe, an io.CD CLI project or seed, or a Windows
// installation such as %LOCALAPPDATA%\io-connect-desktop (its newest app-<version> is used, also after updates).

"use strict";

const fs = require("fs");
const path = require("path");
const { resolveIocd, buildDir, readLocal, writeLocal, describe, LOCAL } = require("../lib/iocd");

const argv = process.argv.slice(2);
const flag = (name) => {
    const i = argv.indexOf(name);
    if (i < 0) {
        return undefined;
    }
    const v = argv[i + 1];
    argv.splice(i, v === undefined || v.startsWith("--") ? 1 : 2);
    return v === undefined || v.startsWith("--") ? true : v;
};
const reset = flag("--reset");
const license = flag("--license");
const target = argv.find((a) => !a.startsWith("--"));

try {
    if (reset) {
        writeLocal(undefined);
        console.log(`forgot the io.CD setting (${path.basename(LOCAL)} removed)`);
    } else if (target || license) {
        const settings = readLocal();
        if (target) {
            buildDir(target); // throws with a clear message if there is no io.CD there
            settings.iocd = path.resolve(target);
        }
        if (license) {
            if (license === true || !fs.existsSync(license)) {
                throw new Error(`--license needs an existing key file${license === true ? "" : `: ${path.resolve(license)}`}`);
            }
            settings.license = path.resolve(license);
        }
        writeLocal(settings);
        console.log(`saved to ${path.basename(LOCAL)}`);
    }
    const iocd = resolveIocd();
    if (!iocd) {
        console.log("no io.CD configured yet:\n  npm run iocd:use -- <path to an io.CD>\n  npm run iocd:install -- <version>");
        process.exit(1);
    }
    console.log(describe(iocd));
    process.exit(iocd.license ? 0 : 1);
} catch (e) {
    console.error(e.message);
    process.exit(2);
}
