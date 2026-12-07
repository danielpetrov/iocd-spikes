# Price-ticker performance spike

Measures how io.Connect Desktop (Universal mode) copes with many apps that stream prices and rewrite
`document.title` at a high rate.

| Piece | File | What it does |
| --- | --- | --- |
| Price server | `server.js` | WebSocket feed on `127.0.0.1:8787`: one price per app every 100 ms. Collects the apps' 1 s stats and aggregates them on `POST /record/stop`. |
| Price app | `app.html` | Shows symbol, price and sparkline. Writes `document.title = "<SYM> <price> #<seq>"` every 30 ms (every write changes it). Subscribes to its own window's `onTitleChanged` to time the echo. |
| Launcher | `launcher.html` | Service window. Opens the apps as tab groups (default 60 apps, 20 groups of 3), tiled in a grid over the primary display. First tab of each group is selected. |
| App definitions | `config/apps/spike-price-ticker.json` | `spike-price-ticker` (tab), `spike-price-ticker-launcher` (service, hidden), `spike-price-ticker-launcher-ui` (visible, for manual runs). |
| Harness | `bench.js` | Starts io.CD with the main process under `--inspect`, lets it auto-start the launcher, records, quits; repeats and reports medians. |
| Manual run | `start.js` | Price server + io.CD with the same isolated profile, apps open, nothing measured. Ctrl+C stops it all. |

## Run

From the repo root, once an io.CD and its licence key are set (`npm run iocd:use`, see the root README):

```sh
npm run price-ticker:start                            # watch it, no measurement
npm run price-ticker:bench -- --label baseline
npm run price-ticker:bench -- --label fix-x --compare spikes/price-ticker/results/baseline.json
```

`--iocd <path>` and `--license <file>` switch the io.CD and key for one run.

To compare results that already exist, without measuring again:

```sh
npm run price-ticker:compare -- ws messagePort     # messagePort against ws, the same table as --compare
npm run price-ticker:compare -- base a b           # a against base, then b against base
npm run price-ticker:compare                       # the two newest results
```

A name is `results/<name>.json`; anything ending in `.json` is a path, so a result copied from another machine works.
Before the table it lists what makes the two not comparable: a different scenario, machine or power mode, a single
run, or runs that started on a busy machine.

Close any running io.CD first (single-instance lock). The bench runs an **isolated profile**: the build's own
`config/system.json` plus an override whose only app store holds `config/apps/spike-price-ticker.json` (file URLs made
absolute, the scenario in the launcher's `details.context`) and whose user data lives in `spikes/price-ticker/.bench/`,
so the build's demo apps and restored layouts stay out of the numbers. Add `--profile` for a main-process CPU profile
(`results/<label>-run<n>-main.cpuprofile`, open in Chrome DevTools > Performance) and a top-self-time list.

io.CD is quit by killing its process tree: a packaged build's own shutdown flow is out of the inspector's reach, and
the profile is throwaway. Each result records the io.CD build it measured (version, branch, commit from the build's
`resources/metadata.json`).

`--attach` measures an io.CD that is already running: start it with `npm run price-ticker:start -- --inspect-port 9339`
and pass the same `--count` / `--group` to the bench.

## Visualize

```sh
npm run price-ticker:chart                         # every results/*.json, oldest first
npm run price-ticker:chart -- ws messagePort       # these labels in this order; the first is the baseline
npm run price-ticker:chart -- D:\from-laptop\ws.json messagePort   # a results file copied from elsewhere
```

writes `results/chart.html` and opens it: what each label measured (io.CD build, gateway transport, scenario,
machine), a warning when the labels were not measured the same way (scenario, machine, power mode, single runs, noisy
runs), the headline numbers with the change against the first label, and charts of CPU and memory by process type,
gateway memory through the recording, latency and title events. The page is a single file with no dependencies, so it
opens offline and can be sent as is. `--out <file>` writes it elsewhere, `--no-open` skips the browser. Up to 8 labels.

`npm run price-ticker:viz` turns every `results/<label>.json` into tidy CSVs in `results/viz/` (CPU and memory by
process group, gateway memory over the window, app-side latency, and a copy of `results/history.csv`), ready for any
charting tool.

## What is measured (recording window, default 120 s after 10 s warm-up)

- **CPU per process category** (% of one core, OS counters for the whole io.CD process tree): main, GPU,
  price-app renderers, web-group frames, gateway, total. Plus whole-machine CPU.
- **Main process**: event-loop utilization, event-loop delay p50/p95/p99/max, `page-title-updated` events/s.
- **Memory** (working set) per category.
- **Per app, split selected vs background tab**: price latency (server send -> app receive), price -> next frame,
  title writes/s actually achieved (timer throttling), title echo latency (`document.title` -> own window's
  `title-changed` event) and echo ratio (echo events / writes), long-task ms.

The selected/background split comes from each app's `isTabSelected` at report time.

- **Throughput and efficiency**: title writes/s across all apps (the demand), title events delivered/s (title-changed
  events that reached the app whose title changed) and their share, and **CPU-seconds per 1,000 delivered events**.
  Read every CPU change against these: a fix that delivers more work can raise total CPU and still be a win.
- **Noise**: each result stores `spreadPct` = (max - min) / median across its runs, per metric. `--compare` calls a
  change "within noise" when it is no larger than the bigger spread of the two measurements.
- **Power state**: Windows power mode, plan and mains/battery are recorded per measurement. The baseline is
  Balanced mode on mains; the bench warns when a run differs.
