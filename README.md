# API & Website Performance Tester

A local dashboard and CLI for bounded tests against your own API or web app. Reports and workload files stay on the machine. The v2 workload runner uses JSON files and has no database requirement.

## Live

- **Live application:** https://api-website-performance-tester.onrender.com/
- Classic dashboard: https://api-website-performance-tester.onrender.com/
- Workload Studio: https://api-website-performance-tester.onrender.com/workloads

The Render service may sleep when inactive, so the first request can take longer while it starts.

## Start

```powershell
npm install
npm run dev
```

Open `http://localhost:4004/workloads` for v2 workloads. The classic single request, load, stress, spike, endurance, rate limit and breakpoint controls remain at `http://localhost:4004`. On the classic screen, start a test, select another Test Type, and start it too. The seven result tabs retain separate live metrics, controls and reports for as long as the page stays open. The dashboard does not put test settings or run IDs in the URL, localStorage or sessionStorage.

Run the instrumented sample on localhost in another terminal.

```powershell
node examples/local-fixture.cjs
npm run perf -- examples/checkout.workload.json --out .data/sample-report.json
```

The sample uses two persistent HTTP sessions and one separate Chromium browser context. Install the matching Playwright Chromium browser if it is absent.

```powershell
npx playwright install chromium
```

You can set `PERF_CHROMIUM_PATH` to a Chromium executable instead. The v2 dashboard can open or save a version 2 workload, reopen saved reports, and compare a result with a baseline. It also opens legacy JSON reports with unknown measurements labeled as such. Workload history is stored in `.data/results`, or in `PERF_RESULTS_DIR` when set.

## Traffic and results

A workload declares its environment origin, traffic unit, profile, peak scheduling rate, duration, count, machine budget, journeys, optional browser steps, and CI thresholds. The supported profiles are steady, ramp, stepped, spike and endurance. Units are HTTP requests, journey arrivals or persistent sessions. Each journey has a weight, ordered steps, extractors, assertions, think time and a stop or continue policy.

The local v2 runner caps each workload at 50 scheduled units per second, 32 in-flight HTTP operations, four HTTP worker threads, and one browser context. Up to four workloads can run together from the Workload Studio or local API; their combined requested budgets must fit those same ceilings. Select an active run to view or control its separate report. The report shows scheduled, admitted and missed units, physical HTTP starts, responses, failures, assertions, session counts, resource samples and browser steps. CPU is reported as a percentage of available logical CPU capacity. A cap or sustained CPU or memory threshold skips due work and records the reason.

```powershell
npm run perf -- path/to/workload.json --out report.json --baseline previous-report.json
```

The CLI exits with `0` when every check passes, `1` when a run fails a threshold or is stopped, and `2` for invalid input or setup. The CLI and dashboard use the same runner and report checks.

## Testing an app that rejects load traffic

These are actual HTTP requests. The browser journey uses Chromium. A target can respond with HTTP 429, 403, 5xx or a transport error, and the report records each outcome. The classic traffic controls show a per-slot delay and a rate ceiling. Both display zero as off. HTTP 429 pauses new starts according to `Retry-After` when supplied.

For an app you control, configure a staging environment and approve the test at the server or gateway. A dedicated header can carry a test credential. Store its value locally in an environment variable, then reference it in the workload.

```json
{
  "headers": {
    "X-Load-Test-Key": "{{env.PERF_SECRET_TEST_KEY}}"
  }
}
```

Set `PERF_SECRET_TEST_KEY` in the runner environment and configure the staging server to accept that value. The saved workload and result contain the reference, while the worker resolves the value when sending each request. The fixture's `/protected` endpoint and v2 test suite demonstrate an accepted request and a rejected request. For a non-local staging origin, set `PERF_TEST_ORIGINS` to an exact comma-separated list of approved origins.

## Verification and limits

```powershell
npm run test:gate0
npm run test:v2
npm run build
```

The [v2 release plan](V2-PLAN.md) records fixture results and outstanding release checks. Client starts establish what the generator attempted. The origin's receipt count is known only when the target supplies its own log. Capacity and bottleneck claims require matching generator, network and target evidence. The browser run is separately budgeted and its page failures appear apart from HTTP journey failures.
