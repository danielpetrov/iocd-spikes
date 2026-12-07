# iocd-spikes

Performance spikes for io.Connect Desktop (io.CD) that run against **any io.CD you already have**: a Windows
installation, an io.CD CLI project or seed, or an unzipped build. io.CD itself is not part of the repo.

Windows only for now (starting io.CD is Windows-specific; macOS builds are `.app` bundles).

| spike | what it measures |
| --- | --- |
| [`spikes/price-ticker`](spikes/price-ticker/README.md) | 60 tabbed apps streaming prices and rewriting `document.title` every 30 ms: CPU per process group, main event loop, title-event delivery, memory. |

## Quick start

Node 22 or later.

```powershell
npm install
npm run iocd:use -- "$env:LOCALAPPDATA\io-connect-desktop" --license C:\path\to\license.key
npm run price-ticker:start
```

`iocd:use` remembers the io.CD and the licence key on this machine (in `iocd.local.json`, gitignored). Run it again
with another path to switch builds. `npm run iocd:use` alone shows what will be used and why.

## Pointing at an io.CD

Any of these works as the path:

| you have | path to give |
| --- | --- |
| io.CD installed on Windows | `%LOCALAPPDATA%\io-connect-desktop` (the newest `app-<version>` folder is used, also after an update) |
| an io.CD CLI project or seed | the project folder (its `components\iocd` is used) |
| an unzipped build or a component | the folder that holds `io-connect-desktop.exe` |

Where it comes from, the first one found wins:

1. `--iocd <path>` on any `price-ticker:*` command, for one run
2. the `IOCD_PATH` environment variable
3. `npm run iocd:use -- <path>`, saved for this machine
4. otherwise `iocd\components\iocd`, where `iocd:install` puts a build

No io.CD at hand? Install any published build, including `-dev` and `-nightly` pre-releases:

```powershell
npm run iocd:install -- 10.7.0-dev.261127T1445
```

This runs the official io.Connect Desktop CLI (`iocd components install`) into `iocd\` (gitignored) and prints the
build's branch and commit.

### Licence key

A packaged io.CD will not start without a licence key. The first one found wins:

1. `--license <file>`
2. `IOCD_LICENSE_KEY` (the key itself) or `IOCD_LICENSE_FILE` (a path)
3. `npm run iocd:use -- --license <file>`, saved for this machine
4. `iocd\config\iocd.license.key`
5. the build's own `resources\license.key`, if it ships one

Keys never go into git: `*.license.key`, `iocd\` and `iocd.local.json` are all ignored.

## Price-ticker spike

```powershell
npm run price-ticker:start
```

Starts the price server and io.CD with an isolated profile, and opens 60 price apps as tab groups over the primary
display. Nothing is measured. Ctrl+C stops the apps, io.CD and the server. Add `-- --count 30 --title-interval 1000`
to change the scenario.

```powershell
npm run price-ticker:bench -- --label baseline
```

The measurement: 3 runs of 10 s warm-up + 120 s recording, medians to `spikes\price-ticker\results\baseline.json` and
a row in `results\history.csv`. Takes about 8 minutes and owns the screen while it runs. Each result records which
io.CD build it measured. To compare another build:

```powershell
npm run price-ticker:bench -- --iocd <other io.CD> --label other --compare spikes/price-ticker/results/baseline.json
```

To compare results you already have, without measuring again (the first is the baseline):

```powershell
npm run price-ticker:compare -- baseline other
```

The same comparison as charts in the browser:

```powershell
npm run price-ticker:chart -- baseline other
```

Options, metrics, the charts and the CSV export are in [the spike's README](spikes/price-ticker/README.md). The ones you will use
most: `--runs 1`, `--count 120`, `--title-interval 1000`, `--duration 60`, `--profile`, `--keep-open`.

Before measuring: close every other io.CD (single-instance lock), run on mains, and keep the machine quiet. The bench
records Windows' power mode with each result and flags a run as noisy when the machine was over 15 % busy before
io.CD started. Compare only results from the same machine. `results\` is gitignored because results carry this
machine's paths and specs.

## Layout

```
lib/iocd.js              finds the io.CD and licence key (lookup order above)
scripts/use-iocd.js      npm run iocd:use
scripts/install-iocd.js  npm run iocd:install
config/apps/             app definitions the spikes register with io.CD
spikes/<name>/           one folder per spike
```
