# Project Overview

## Summary

**API & Website Performance Tester** is a local Next.js application for running bounded HTTP and browser performance tests against APIs and web applications that the user owns or is authorized to test.

The project provides:

- A classic test dashboard for one-off requests and common load patterns.
- A version 2 **Workload Studio** for realistic, repeatable HTTP journeys and browser checks.
- Live metrics, pause/resume/stop controls, reports, exports, and local result history.
- A CLI runner with baseline comparison and CI-style exit codes.
- Local safety checks that reduce accidental testing of public or sensitive targets.

The application runs on port **4004** by default and keeps reports and workload history on the local machine.

## Live Deployment

The hosted application is available at:

**https://api-website-performance-tester.onrender.com/**

- Classic dashboard: https://api-website-performance-tester.onrender.com/
- Workload Studio: https://api-website-performance-tester.onrender.com/workloads

The live deployment may sleep when inactive because it is hosted on Render. Initial access may take additional time while the service starts.

## Two Testing Experiences

### Classic Dashboard

The classic dashboard is available at `http://localhost:4004`.

It supports:

- Single Request with DNS, TCP, TLS, TTFB, transfer, and total timing.
- Load testing with concurrency, request count, duration, ramping, and target RPS.
- Stress testing through stepped concurrency levels.
- Spike testing with normal, spike, and recovery phases.
- Endurance or soak testing with sustained traffic.
- Rate-limit testing, including HTTP 429 behavior.
- Breakpoint testing with burst, concurrency, and abort conditions.
- Website and scenario-oriented test types.
- Independent live tabs and result tabs for multiple simultaneous classic runs.
- Pause, resume, stop, live logs, metrics charts, observations, and JSON/CSV/HTML export.

Classic test state is intentionally held in browser memory. Refreshing the page does not restore previous dashboard tabs or run IDs.

### Workload Studio

The version 2 Workload Studio is available at `http://localhost:4004/workloads`.

A workload is a versioned JSON document that describes:

- An environment origin.
- A traffic unit: HTTP requests, journey arrivals, or persistent sessions.
- A traffic profile: steady, ramp, stepped, spike, or endurance.
- Scheduled rate, duration, maximum count, and session ceiling.
- A machine budget for workers, in-flight work, CPU, and memory.
- One or more weighted user journeys.
- Ordered HTTP steps, assertions, extractors, and think time.
- Optional Playwright browser actions.
- Pass/fail thresholds.

The Workload Studio can open, edit, save, and run workload JSON. It can:

- Run up to four workloads concurrently.
- Keep active-run reports separate.
- Reopen saved v2 reports and legacy JSON reports.
- Compare a run with a baseline workload report.
- Export v2 reports as JSON, CSV, or HTML.
- Pause, resume, or stop an active run.
- Store completed results under `.data/results` or `PERF_RESULTS_DIR`.

## Core Architecture

The project uses **Next.js 14 App Router**, **React 18**, **TypeScript**, and **Tailwind CSS**.

| Area | Responsibility |
|---|---|
| `src/app/page.tsx` | Classic test dashboard |
| `src/app/workloads/page.tsx` | Workload Studio |
| `src/app/api/tests/` | Classic run creation, control, streaming, reports, and export |
| `src/app/api/workloads/route.ts` | v2 workload start, control, history, and report API |
| `src/app/api/request/route.ts` | One-off HTTP request execution |
| `src/app/api/agents/` | Remote agent registry and calibration |
| `src/lib/engine/` | Classic run orchestration, load splitting, and agents |
| `src/lib/v2/runner.ts` | Version 2 workload scheduler and run lifecycle |
| `src/lib/v2/workload.ts` | Workload validation and parsing |
| `src/lib/v2/result.ts` | Result comparison and JSON/CSV/HTML export |
| `src/lib/v2/history.ts` | Local report persistence |
| `src/lib/v2/browser.ts` | Playwright browser journey execution |
| `src/workers/load-worker.js` | Classic HTTP load worker |
| `src/workers/journey-worker.cjs` | Stateful v2 HTTP journey worker |
| `src/workers/remote-agent.js` | Remote distributed-agent worker |
| `scripts/perf.cjs` | CLI entry point |
| `examples/` | Local fixture and sample workload |
| `tests/` | Gate and v2 verification suites |

## Runner and Measurement Model

### Classic Runner

The classic orchestrator starts a `worker_threads` worker for the selected test type. The worker produces live measurements and terminal outcomes. The orchestrator aggregates latency, status-code totals, throughput, concurrency, time series, and attempt accounting.

The classic runner tracks:

- Scheduled attempts
- Physical starts
- Setup failures
- In-flight operations
- Completed responses
- Transport failures
- Burst and drain periods
- Live and final metrics

The dashboard and report distinguish requested load from observed delivery. In normal targets, origin receipt counts remain unknown unless the target provides independent logs.

### Version 2 Runner

The v2 runner uses deterministic workload scheduling and separate HTTP worker lanes. It supports weighted journeys and persistent session state, with each session retaining isolated cookies and extracted variables.

The v2 report accounts for:

- Scheduled, admitted, and missed units
- Physical HTTP starts and terminal outcomes
- HTTP responses and successes
- HTTP failures and transport failures
- Assertion and extraction failures
- Setup failures and unresolved work
- Journey and step totals
- Peak in-flight work and active sessions
- CPU and memory samples
- Browser actions and browser failures

Missed work records a reason such as a pause, resource limit, concurrency ceiling, rate limit, or late scheduling.

## Machine and Concurrency Limits

The local v2 runner has conservative machine ceilings:

- At most **50 scheduled units per second**
- At most **32 in-flight HTTP operations**
- At most **4 HTTP worker threads**
- At most **1 browser context**
- At most **4 workloads at the same time**

Budgets can be conservative, balanced, or custom. Combined running workloads must fit the same global ceilings. These values are scheduler and process budgets, not measurements of target server capacity.

CPU thresholds are calculated as a percentage of available logical CPU capacity. Sustained CPU or memory breaches may skip due work and record the active limiting reason.

## Safety and Target Approval

The system is designed for authorized local or staging targets.

Safety behavior includes:

- Blocking private, loopback, or cloud-metadata destinations when appropriate.
- Requiring explicit local testing approval for classic local testing.
- A confirmation step before a load test.
- Requiring non-local v2 origins to be listed in `PERF_TEST_ORIGINS`.
- Rejecting URL credentials and credentials embedded in saved workload content.
- Supporting environment references such as `{{env.PERF_SECRET_TEST_KEY}}`.
- Avoiding secrets in saved workloads and exported reports.
- Blocking unsupported request headers and unsafe workload paths.

These controls do not make testing a target authorized. The operator remains responsible for target approval and server or gateway configuration.

## Running the Project

### Install and Start

```powershell
npm install
npm run dev
```

Open:

- Classic dashboard: `http://localhost:4004`
- Workload Studio: `http://localhost:4004/workloads`

### Run the Local Fixture

```powershell
node examples/local-fixture.cjs
npm run perf -- examples/checkout.workload.json --out .data/sample-report.json
```

For browser checks, install Chromium:

```powershell
npx playwright install chromium
```

An existing Chromium executable can be supplied with `PERF_CHROMIUM_PATH`.

### CLI

```powershell
npm run perf -- path/to/workload.json --out report.json --baseline previous-report.json
```

CLI exit codes:

- `0`: every threshold passes.
- `1`: the run failed a threshold or was stopped.
- `2`: invalid workload input or runner setup failure.

## Verification

Available checks:

```powershell
npm run test:gate0
npm run test:v2
npm run build
```

The project includes a deterministic local fixture and regression suites for terminal outcomes, pacing, 429 handling, mixed journeys, browser journeys, local history, exports, and CI behavior.

According to the release plan, Gate 0 and the v2 verification suite pass locally. Verified coverage does not imply that every production environment, distributed agent, long-duration soak, or target-server condition has been benchmarked.

## Known Limitations

- Normal classic runs do not have target-side receipt logs unless the target supplies them.
- Origin capacity, connection counts, and bottlenecks should not be inferred without matching generator and target telemetry.
- Remote-agent stop propagation and incomplete distributed results need more production verification.
- Browser refresh does not restore the in-memory classic dashboard state.
- A recovery claim requires evidence that the target returned to a defined baseline.
- Published hardware benchmarks and a full set of simultaneous classic modes remain unverified.
- The project does not yet include a database-backed project registry or hosted report sharing.

## Product Status

The version 2 workload runner, browser journey support, local file history, report comparison, exports, safety validation, and CI CLI are implemented.

The broader backlog in `ROADMAP.md` includes:

- UI virtualization and state-management improvements.
- A persistent project registry and health monitor.
- SDK-based project registration and scenario discovery.
- AI-assisted analysis and test generation.
- Additional protocols and browser metrics.
- Database, infrastructure, and resource-correlation testing.
- Scheduled tests, alerting, JUnit or K6 exports, and advanced CI automation.
