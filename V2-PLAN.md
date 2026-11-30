# V2 release plan

V2 will let a team test its own APIs and web apps with realistic groups of users, choose how much of the test machine to use, and see whether the machine delivered the requested workload. Runs, comparisons, and CI checks will work locally without registration or a database.

## Release gate 0 — establish what v1 actually measures

Complete this audit and verify the counters on a small instrumented local endpoint before expanding the workload engine. The old confirmation screen describes a requested run. It cannot establish how many requests the target received.

| V1 screen or report | Source finding | V2 requirement |
|---|---|---|
| 100,000 VUs, 1 million RPS, five seconds | Preset inputs. The local breakpoint loop limits outstanding attempts and runs until its deadline. The RPS input does not pace that loop to the selected rate. | Label inputs as requested. Show an explicit rate ceiling for paced tests and verify it with timestamps. |
| 5,000 pool limit and achieved VUs | The local worker caps outstanding attempts at the lower of requested VUs and 5,000. Its peak counter increments before the HTTP operation finishes. It measures outstanding operations, which can differ from open sockets and distinct user sessions. | Report sessions, outstanding HTTP attempts, and observed connections as separate units. |
| 3,000 RPS capacity and 334 machines | Preflight has a default baseline. The machine-count explanation divides the requested rate by a hardcoded target-category estimate and rounds up. The CDN explanation even names a different website. | Remove unsupported host-specific diagnoses and machine-count promises. Show the source, scope, and timestamp of any estimate. |
| Calibrated RPS | Calibration sends HEAD requests. Responses of any status, errors, and timeouts all increment the same counter. Timeout and subsequent error events can count one attempt twice. The displayed rate has a floor of 100 RPS. | Record one terminal outcome per attempt, keep successes and failures separate, allow zero, and identify the method and measurement interval. |
| Peak achieved RPS | The orchestrator takes the highest sampled cumulative result count divided by elapsed time. Results include failures. The chart uses a separate five-second calculation. Neither value establishes peak successful requests in a one-second bucket. | Publish explicit window boundaries and separate starts, HTTP responses, successes, and transport errors. Use the same definitions in charts, summaries, and exports. |
| Recovery time | The report measures elapsed time from a breakpoint marker to finalization without checking whether the service returned to baseline. | Report recovery only when post-load observations satisfy a defined baseline criterion. Otherwise show “recovery unverified.” |

**Evidence in this checkout:** [preflight display](src/components/BreakpointSection.tsx), [calibration](src/app/api/agents/calibrate/route.ts), [local worker](src/workers/load-worker.js), [metrics](src/lib/metrics.ts), and [report aggregation](src/lib/engine/orchestrator.ts).

**Gate acceptance:** Give each physical attempt a unique ID. On the local fixture, reconcile client starts with server receipts and terminal outcomes for a successful response, a 429, a pre-connection failure, and a response that completes after the measurement window. Verify zero successful RPS for an all-failure run. The UI must identify server receipts as unavailable when no target-side evidence exists. Preserve this fixture and its expected counts as a regression check.

### Regression case from the November 26 v1 report

Use the supplied aggregate values as an offline report fixture. The configured burst was five seconds at one million RPS. Over roughly 35 seconds including drain, the report recorded 714 outcomes: 195 successful responses, 28 HTTP 5xx responses, and 491 connection failures. It recorded zero timeouts. The minimum recorded latency was 5.45 seconds. The report labeled 5,000 outstanding operations as users, displayed 24 RPS as peak delivered, and returned a green survival verdict.

The v2 report must meet these checks:

- Display “Requested load unverified” and show 223 observed HTTP responses, 491 connection failures, and 72.69% failed outcomes. Origin receipts and the cause of connection failures remain unknown.
- Show burst and drain durations separately. Evaluate final outcomes even when the live abort monitor had too few completed samples to evaluate during the burst.
- Report starts, outstanding work at burst end, completions during drain, and unresolved attempts at finalization. For imported v1 data, show missing counts as unknown. Keep the configured concurrency curve distinct from measured in-flight operations.
- Preserve small nonzero ratios. The legacy throughput figures give 24 / 1,000,000 = 0.0024%. Label that as a comparison of reported rates only. Require measured starts inside the requested window before certifying delivered load.
- Withhold a capacity verdict when load delivery is unverified or accounting is incomplete. Attribute bottlenecks only when supported by generator, network, or target telemetry.

### Gate 0 implementation and verification

Run `npm run test:gate0` from the repository root. The regression suite uses the production worker, orchestrator, measurement functions and export writers. Its HTTP fixtures bind ephemeral ports on `127.0.0.1`. The November 26 case reads recorded aggregates from [the offline fixture](tests/november-26.json).

| Case | Verified evidence |
|---|---|
| November 26 | **Requested load unverified · 72.69% of recorded outcomes failed.** The 195 successes and 28 HTTP 5xx responses give 223 completed HTTP responses. There were 491 connection failures. The legacy rate comparison is 0.0024%. Origin receipts, dispatch timestamps, measured burst and drain lengths, late outcomes and unresolved starts are unknown. |
| Instrumented burst | Four scheduled attempts and four HTTP starts matched four receipt IDs. The fixture returned an immediate 200, a 503, a 429 and a delayed 200. Peak in-flight was one. One attempt was outstanding at the 600 ms boundary and finished during drain. Zero remained unresolved. The final error rate exceeded the fixture’s configured limit even though the live abort monitor had fewer than ten samples. |
| Pre-connection refusal | One additional scheduled attempt started against the closed loopback listener. It recorded one transport failure, zero receipts and zero successful RPS. |
| Open response at drain cutoff | One start and one fixture receipt. The response was still streaming at cutoff. The final report recorded zero completed responses, zero drain completions and one unresolved start. |
| Calibration | A HEAD request timed out and the socket subsequently errored. The client recorded one terminal failure and zero successful RPS. Samples identify their target, method and measurement interval including drain. |
| Selectable modes | Short localhost checks cover a single response and body, paced and count-limited load, two stress levels, all three spike phases, timed soak, HTTP 429 accounting and breakpoint burst. Timestamp and receipt checks cover pacing, retry identity and manual stop with work in flight. |

**Verification result.** All eleven gate checks passed. On the recorded mixed run, the measured burst was 600 ms and drain was 337 ms. An isolated production build passed compilation and type checking. A production HTTP smoke test exercised the homepage, start route, event stream, report route and JSON, CSV and HTML downloads. Its two client starts matched two unique fixture receipts and two HTTP 200 responses. The added eleventh check verifies that a 429 `Retry-After` pauses new starts even when automatic retry is off.

**Counting contract.** A scheduled attempt is a physical dispatch decision by the local worker. Requested RPS multiplied by requested duration is a comparison volume. A start is the creation of a Node HTTP request, which can precede a connection. Completed responses require the response body to end. HTTP 429 and 5xx count as HTTP responses and failed outcomes. A transport failure is a terminal error after a start. The tester sends `x-perf-attempt-id` to support independent receipt reconciliation.

**Time windows.** Starts use dispatch timestamps. Responses, successes and transport failures use terminal timestamps in fixed UTC seconds with an inclusive start and exclusive end. The report also shows whole-run outcomes per second. The legacy five-second chart remains labeled separately. The burst clock starts in the worker and ends at its configured deadline or an earlier stop. Drain ends at the final worker observation. An outstanding start at that cutoff is unresolved. Total execution time can also include worker startup and report finalization.

**Remaining Gate 0 gaps.** Normal classic runs have no origin receipt log, socket count, distinct session count, generator resource telemetry or post-load recovery baseline. The classic breakpoint burst remains unpaced. Meeting a requested total establishes only client start volume. Distributed reconciliation, long-duration soak behavior and release-scale benchmarks still need separate verification.

### V2 implementation and local verification (November 30)

The versioned, database-free workload runner, browser journey, file history, comparison, exports, and CI CLI are implemented. The Workload Studio can start up to four simultaneous workloads and keeps their reports separate. Admission checks limit the combined requested budgets to four workers, 32 in-flight HTTP attempts, 50 scheduled units/s and one browser. Within one workload, weighted journeys run concurrently with isolated per-session cookies and extracted variables. These are scheduler ceilings; origin capacity is not inferred from them.

| Milestone | Local evidence |
|---|---|
| Run integrity | Legacy single/basic load configurations parse into v2. Workloads and reports are versioned. A production route check reconnected by run ID and rejected a cross-origin control request. |
| Traffic and machine controls | Conservative cap: 5 starts, 15 missed; ample cap: 19 starts, 1 missed. Deliberate memory pressure reported 15 missed starts. Paused arrivals were skipped, and resume did not replay backlog. |
| Mixed journeys | The stateful localhost fixture recorded 46 HTTP receipts for 46 physical starts. Catalog had 16 passed journeys and Checkout 15. Per-session records stayed isolated. An intentionally wrong HTTP 200 assertion failed its step. |
| Live results and comparison | In the mixed fixture, checkout read p95 was 114.5 ms and catalog browse p95 was 46.2 ms. The report separated step outcomes, missed starts, generator samples and browser actions. Baseline comparison flags changed workload signatures. |
| Files and CI | Local history and reopened report checks passed. CLI threshold failure returned exit code 1; invalid input returned 2. An environment-backed test credential was accepted by `/protected` and omitted from results and CSV. |
| Browser and parallel route | Chromium completed a four-action form journey during HTTP load, with two browser requests and zero page errors. An isolated production build passed. A production route smoke check ran two workloads together: four physical HTTP starts matched four localhost receipts. A third request exceeding the combined budget returned 409. JSON, CSV and HTML downloads passed. |

`npm run test:gate0`: 11/11 passed. `npm run test:v2`: 7/7 passed. TypeScript `--noEmit` and the isolated production `npm run build` passed. The production smoke script is `node tests/v2-http.cjs` from a built checkout.

**Classic Test Type tabs.** The seven visible classic test types now have independent in-memory live state, event streams, controls and result tabs on the same screen. Changing type leaves the other runs active. The dashboard no longer reads or writes configuration or run IDs through the URL, localStorage or sessionStorage. A Chromium production dashboard check ran Load Test and Rate Limit concurrently against the localhost fixture, observed both Live tabs, stopped each independently, and observed both Result tabs. Four recorded outcomes matched four fixture receipts. The seven modes were separately verified by Gate 0; simultaneous execution of every mode together has not been benchmarked.

**Remaining release verification.** The production smoke check exercises API reconnect, but a browser refresh during an active run has not been automated; the classic page intentionally does not recover its tabs after a refresh because tabs are memory-only. Full dashboard comparison with a deliberately regressed workload, long-duration endurance behavior, remote-agent stop/loss and incomplete reconciliation, multi-run resource contention, and published hardware benchmarks remain unverified. Server receipts in normal target runs remain unknown without target logs. No external target was used for live verification.

## The experience

A tester opens a workload file or creates one in the dashboard. They select the staging environment, define journeys, choose a traffic pattern and machine budget, then preview the run. During the run they can see each journey's progress alongside the tester's resource use. Afterward they can reopen the report, compare it with a baseline, or run the same workload in CI.

For example, a team could keep 20 staging sessions active, with 15 browsing a catalog and five submitting test forms. Each session owns its cookies and test data. A separate browser check verifies that a person can submit the form and see the confirmation while the HTTP workload is running.

## Workload controls

| User's question | Control | What the report measures |
|---|---|---|
| What happens over N requests? | Total request count and maximum concurrency | How long the batch takes and how many requests succeed |
| Can 100 users work at once? | Active sessions, journey mix, pauses, and duration | Actual concurrency, successful journeys, and time per journey |
| What happens as new users arrive? | Journey starts per second and duration | Scheduled and actual starts, active sessions, and completions |
| Can an endpoint sustain a given rate? | HTTP requests per second and duration | Target and achieved starts per second, latency, errors, and missed starts |
| How does the service handle a short peak? | Request count within a specified time window, followed by recovery observation | Starts and completions inside the window, late completions, and time to recover |

Offer steady, ramp, stepped, spike, and endurance profiles. The preview states the unit, timeline, and stop condition. One journey may issue several requests. For a target such as 100,000 requests within one second, display that figure as a requested workload. Report achieved counts from timestamps and record any shortfall. Throughput claims require measured results on identified hardware.

## Delivery milestones

| Order | Deliverable | Acceptance check |
|---|---|---|
| 1. Run integrity | Establish a versioned workload and result format. Preserve current single-request and basic load configurations. Align target validation across execution paths, preserve terminal status, and reconnect the dashboard to active runs. | An existing configuration opens successfully. Refreshing during a run recovers its state. Failed and stopped runs retain their outcomes in the report. |
| 2. Traffic and machine controls | Add the workload controls above. Offer conservative, balanced, and custom budgets. Expose worker count, maximum in-flight requests, and CPU and memory thresholds. Show observed process CPU and memory. Define CPU as a percentage of available machine capacity. Pause new work or stop when configured thresholds persist. | On a controlled local fixture, reducing concurrency caps observed in-flight work. A deliberately small resource budget produces a visible limit reason and missed-start count. Restoring capacity never replays a backlog as an unexpected burst. |
| 3. Mixed user journeys | Reuse the existing scenario types for ordered requests, per-user variables, JSON extraction, assertions, think time, and weighted journeys. Support stop-on-failure and continue-on-failure. | Two groups run concurrently. Each user reads back its own created record. A wrong value in an HTTP 200 response fails the correct step. Pause and stop apply across the run. |
| 4. Live results and comparison | Show throughput, p50/p95/p99 latency, HTTP failures, assertion failures, workflow completion, and per-step results. Display generator resource use on the same timeline. Keep logs bounded and counters complete. | A slow checkout step is identifiable while browsing remains healthy. A report distinguishes missed starts, failed responses, and successful responses. Baseline comparisons flag changed workload settings. |
| 5. Local files and CI | Save versioned workload and report JSON locally, with existing CSV and HTML exports. Add a local history view and baseline picker. Resolve credentials from environment variables. Use the same runner for the dashboard and CLI, with pass/fail thresholds and documented exit codes. | Restart, reopen a report, and compare two runs offline. A CI run fails on an intentionally missed threshold. Credentials stay out of saved files, exports, and shareable links. |
| 6. Browser testing and release | Add a separately budgeted Playwright browser journey alongside HTTP traffic. Capture journey assertions, page timings, and browser failures. Document setup, examples, migration, and measured machine requirements. | A browser completes a staging form while HTTP users are active. The report identifies UI failures separately and shows the achieved workload. |

## Release verification

- Use a deterministic local fixture with fast, slow, failing, and stateful endpoints. Compare the fixture's received count with the generator's recorded starts. Explain differences such as connection failures or work still in flight.
- Check a short window, sustained traffic, pause/resume, stop, dashboard disconnect, and resource exhaustion. Each scheduled request must have an accountable outcome. Keep warm-up and recovery measurements separate from the measurement window.
- Exercise existing optional remote-agent runs for stop propagation, agent loss, and incomplete results before claiming distributed compatibility. Respect target rate-limit responses and scope runs to configured test environments.
- Compare the same workload before and after an intentional latency regression. Verify the dashboard, saved report, and CLI agree on the threshold result.
- Release a candidate when all six milestones pass. Publish v2.0 with a sample workload, a corresponding report, benchmark hardware and settings, and verified limitations.

## First development slice

Run a single-endpoint timed workload against a local fixture, with a configurable in-flight cap. Show scheduled, started, missed, and completed counts alongside generator CPU and memory. Repeat with a lower cap and verify the report explains the shortfall. This establishes the measurement contract for every later journey and browser feature.
