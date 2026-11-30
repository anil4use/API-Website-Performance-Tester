const { test } = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { randomUUID } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')

require('ts-node').register({
  transpileOnly: true,
  compilerOptions: { module: 'CommonJS', moduleResolution: 'node', jsx: 'react-jsx' },
})
const { createElement } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const ReportView = require('../src/components/TestReportView').default
const Confirmation = require('../src/components/SafetyModal').default
const { getOrchestrator } = require('../src/lib/engine/orchestrator')
const { executeSingleRequest } = require('../src/lib/single-request')
const { measureHeadResponses } = require('../src/lib/calibration')
const { describeMeasurements } = require('../src/lib/run-measurements')
const { generateCsv, generateHtml, reportForExport } = require('../src/lib/report-export')
const legacy = require('./november-26.json')
const orch = getOrchestrator()
const request = { method: 'GET', timeout: 3000, queryParams: {}, cookies: {}, followRedirects: false, auth: { type: 'none' }, headers: {}, contentType: 'none' }

async function fixture(handler) {
  const receipts = []
  const server = http.createServer((req, res) => {
    receipts.push({ id: req.headers['x-perf-attempt-id'], method: req.method, time: Date.now() })
    handler(req, res, receipts.length)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return {
    url: 'http://127.0.0.1:' + server.address().port, receipts,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections() }),
  }
}

async function run(type, target, settings) {
  const id = randomUUID()
  await orch.createAndStart({ id, type, target, request, name: type, ...settings })
  const deadline = Date.now() + 10000
  while (orch.getStatus(id) === 'running' && Date.now() < deadline) await delay(15)
  assert.equal(orch.getStatus(id), 'completed', orch.getRun(id).error)
  const report = orch.getReport(id)
  const logs = orch.getLogsFrom(id, 0).entries
  const a = report.metrics.accounting
  assert.ok(a.scheduled >= a.started)
  assert.equal(a.started, report.metrics.totalRequests)
  assert.equal(a.inFlight, 0)
  assert.equal(new Set(logs.map(l => l.attemptId)).size, a.started)
  for (const [key, count] of Object.entries({ starts: a.started, successes: report.metrics.successfulRequests,
    responses: a.started - report.metrics.connectionFailures - report.metrics.timeouts,
    transportFailures: report.metrics.connectionFailures + report.metrics.timeouts })) {
    assert.equal(a.windows.reduce((n, w) => n + w[key], 0), count)
  }
  return { report, logs, a }
}

test('November 26 has no origin receipts or measured dispatch clock', () => {
  const { verdict, rows } = describeMeasurements(legacy)
  assert.equal(verdict, 'Requested load unverified · 72.69% of recorded outcomes failed')
  assert.equal(rows['Completed HTTP responses'], 223)
  assert.equal(rows['Transport failures'], 491)
  assert.equal(rows['Peak in-flight HTTP attempts'], 5000)
  assert.equal(rows['Legacy comparison of reported rates only (%)'], 0.0024)
  for (const key of ['Origin receipts', 'HTTP attempts started', 'Completions during drain',
    'Unresolved starts at finalization', 'Measured burst (ms)', 'Drain (ms)', 'Bottleneck cause']) {
    assert.equal(rows[key], null)
  }
  const dashboard = renderToStaticMarkup(createElement(ReportView, { report: legacy }))
  for (const output of [dashboard, generateCsv(legacy), generateHtml(legacy), JSON.stringify(reportForExport(legacy))]) {
    assert.ok(output.includes(verdict))
    assert.ok(output.includes('0.0024'))
    assert.ok(!output.includes('Survived'))
  }
})

test('confirmation presents requested settings and unknown workload capacity', () => {
  const config = { type: 'breakpoint', target: 'http://127.0.0.1/', request, breakpoint: legacy.config.breakpoint }
  const popup = renderToStaticMarkup(createElement(Confirmation, { config, estimatedRequests: 5000000 }))
  for (const phrase of ['Requested starts/second', 'Requested burst duration', 'Workload capacity is unknown']) {
    assert.ok(popup.includes(phrase))
  }
})

test('legacy configured concurrency and remote estimates have no measured peak', () => {
  const load = { ...legacy, testType: 'load', config: { load: { concurrency: 5000 } } }
  const remote = { ...legacy, config: { breakpoint: { ...legacy.config.breakpoint, distributedNodes: 2 } } }
  for (const report of [load, remote]) {
    assert.equal(describeMeasurements(report).rows['Peak in-flight HTTP attempts'], null)
    assert.match(generateCsv(report), /"Peak in-flight HTTP attempts","unknown"/)
  }
})

test('burst receipts reconcile across HTTP statuses, the drain, and a refused connection', async t => {
  const f = await fixture((req, res, n) => {
    res.statusCode = [200, 503, 429, 200][n - 1] ?? 500
    if (n === 4) setTimeout(() => res.end(), 850)
    else res.end()
  })
  try {
    const { report, logs, a } = await run('breakpoint', f.url, { breakpoint: {
      targetVirtualUsers: 1, targetRequestsPerSecond: 100, burstDurationSeconds: 0.6,
      distributedNodes: 1, rampStrategy: 'instant',
      abortConditions: { maxErrorRatePercent: 25, maxP99LatencyMs: 5000, consecutiveTimeoutLimit: 10 },
    } })
    assert.deepEqual(logs.map(l => l.attemptId), f.receipts.map(r => r.id))
    assert.equal(a.scheduled, 4)
    assert.equal(a.started, 4)
    assert.equal(a.startsInBurst, 4)
    assert.equal(a.peakInFlight, 1)
    assert.equal(a.outstandingAtBurstEnd, 1)
    assert.equal(a.drainCompletions, 1)
    assert.equal(report.metrics.status5xx, 1)
    assert.equal(report.metrics.status429, 1)
    assert.equal(report.metrics.successfulRequests, 2)
    assert.equal(report.measurements.rows['Final error rate limit'], 'exceeded')
    assert.equal(report.measurements.rows['Origin receipts'], null)
    assert.equal(report.measurements.rows['Requested start volume shortfall'], 56)
    assert.ok(a.finalizedAt > a.burstEndsAt)
    assert.equal(logs.filter(l => l.ts >= a.burstEndsAt).length, 1)
    assert.equal(report.metrics.aborted, undefined)
    t.diagnostic('Mixed burst: 4 scheduled, 4 started, 4 fixture receipts, 2 successes, 1 HTTP 503, 1 HTTP 429, 1 late, 0 unresolved; burst ' +
      Math.round(a.burstEndsAt - a.burstStartedAt) + ' ms, drain ' + Math.round(a.finalizedAt - a.burstEndsAt) + ' ms.')
  } finally { await f.close() }
  const { report } = await run('load', f.url, { load: { concurrency: 1, totalRequests: 1 } })
  assert.equal(report.metrics.connectionFailures, 1)
  assert.equal(report.metrics.timeouts, 0)
  assert.equal(report.measurements.rows['Peak successes in a UTC second (RPS)'], 0)
  assert.equal(f.receipts.length, 4)
  t.diagnostic('Closed listener: 1 scheduled, 1 started, 0 receipts, 1 connection failure, 0 successful RPS, 0 unresolved.')
})

test('local HEAD calibration counts timeout/error once and allows zero successful RPS', async () => {
  const f = await fixture((_req, _res) => {})
  try {
    const sample = await measureHeadResponses(new URL(f.url), 30, 1, 100)
    assert.equal(sample.totalRequests, 1)
    assert.equal(sample.transportFailures, 1)
    assert.equal(sample.measuredRps, 0)
    assert.equal(sample.successes + sample.httpFailures + sample.transportFailures, sample.totalRequests)
    assert.equal(f.receipts[0].method, 'HEAD')
  } finally { await f.close() }
})

test('single, paced load, stress, spike, soak, and rate-limit use their normal local paths', async t => {
  const f = await fixture((req, res) => {
    res.statusCode = req.url === '/limited' ? 429 : 200
    setTimeout(() => res.end('fixture'), 25)
  })
  try {
    const single = await executeSingleRequest(f.url, request)
    assert.equal(single.statusCode, 200)
    assert.equal(single.responseBody, 'fixture')
    assert.equal(f.receipts.length, 1)
    const configs = {
      load: { load: { concurrency: 1, totalRequests: 2, requestsPerSecond: 1 } },
      stress: { stress: { levels: [1, 2], levelDuration: 0.15, rampBetweenLevels: 0 } },
      spike: { spike: { normalUsers: 1, spikeUsers: 2, normalDuration: 0.15, spikeDuration: 0.15, recoveryDuration: 0.15 } },
      endurance: { endurance: { concurrency: 1, duration: 0.2 } },
      'rate-limit': { rateLimit: { concurrency: 1, totalRequests: 2 } },
    }
    for (const [type, settings] of Object.entries(configs)) {
      const offset = f.receipts.length
      const { report, logs, a } = await run(type, type === 'rate-limit' ? f.url + '/limited' : f.url, settings)
      assert.deepEqual(logs.map(l => l.attemptId).sort(), f.receipts.slice(offset).map(r => r.id).sort())
      if (type === 'load') {
        assert.equal(a.started, 2)
        assert.ok(logs[1].startedAt - logs[0].startedAt >= 990)
      }
      if (type === 'stress' || type === 'spike') {
        assert.equal(a.peakInFlight, 2)
        const levels = report.timeSeries.map(p => p.concurrency)
        assert.ok(levels.includes(1) && levels.includes(2))
        assert.equal(levels.at(-1), type === 'spike' ? 1 : 2)
      }
      if (type === 'endurance') {
        assert.equal(a.peakInFlight, 1)
        assert.ok(report.duration >= 200)
      }
      if (type === 'rate-limit') assert.equal(report.metrics.status429, 2)
      t.diagnostic(type + ': ' + a.started + ' starts reconciled with receipts')
    }
  } finally { await f.close() }
})

test('waiting for a pacing token cannot start work beyond the deadline', async () => {
  const f = await fixture((_req, res) => res.end())
  try {
    const { a } = await run('load', f.url, { load: { concurrency: 2, duration: 0.25, requestsPerSecond: 1 } })
    assert.equal(a.started, 1)
    assert.ok(a.scheduled > a.started)
    assert.equal(f.receipts.length, 1)
  } finally { await f.close() }
})

test('a retried 429 remains a separate physical HTTP outcome', async () => {
  const f = await fixture((_req, res, n) => { res.statusCode = n === 1 ? 429 : 200; res.end() })
  try {
    const { report, logs } = await run('load', f.url, {
      load: { concurrency: 1, totalRequests: 1 }, bypass: { retryOn429: true, retryDelay: 50 },
    })
    assert.equal(report.metrics.totalRequests, 2)
    assert.equal(report.metrics.status429, 1)
    assert.equal(report.metrics.status2xx, 1)
    assert.deepEqual(logs.map(l => l.attemptId), f.receipts.map(r => r.id))
  } finally { await f.close() }
})

test('Retry-After pauses new starts even when automatic retry is off', async () => {
  const f = await fixture((_req, res, n) => {
    if (n === 1) {
      res.statusCode = 429
      res.setHeader('Retry-After', '1')
    }
    res.end()
  })
  try {
    const { report, a } = await run('rate-limit', f.url, { rateLimit: { concurrency: 1, totalRequests: 2, burstMode: false } })
    assert.equal(a.started, 2)
    assert.equal(report.metrics.status429, 1)
    assert.ok(f.receipts[1].time - f.receipts[0].time >= 900)
  } finally { await f.close() }
})

test('a manual stop drains its outstanding start before publishing a terminal report', async () => {
  let received
  const receipt = new Promise(resolve => { received = resolve })
  const f = await fixture((_req, res) => { received(); setTimeout(() => res.end(), 200) })
  const id = randomUUID()
  try {
    await orch.createAndStart({ id, type: 'breakpoint', target: f.url, request,
      breakpoint: { targetVirtualUsers: 1, targetRequestsPerSecond: 1, distributedNodes: 1, burstDurationSeconds: 5 } })
    await receipt
    assert.ok(orch.stop(id))
    assert.equal(orch.getStatus(id), 'stopping')
    const deadline = Date.now() + 4000
    while (orch.getStatus(id) === 'stopping' && Date.now() < deadline) await delay(10)
    const report = orch.getReport(id)
    assert.equal(report.status, 'stopped')
    assert.equal(report.metrics.accounting.outstandingAtBurstEnd, 1)
    assert.equal(report.metrics.accounting.drainCompletions, 1)
    assert.equal(report.metrics.accounting.inFlight, 0)
    assert.ok(report.measurements.verdict.startsWith('Requested load unverified'))
  } finally { await f.close() }
})

test('a response still streaming at drain cutoff remains unresolved', { timeout: 22000 }, async () => {
  const f = await fixture((_req, res) => {
    res.writeHead(200)
    res.write('open')
    const timer = setInterval(() => res.write('.'), 100)
    res.once('close', () => clearInterval(timer))
  })
  const id = randomUUID()
  try {
    await orch.createAndStart({ id, name: 'unresolved', type: 'breakpoint', target: f.url, request,
      breakpoint: { targetVirtualUsers: 1, targetRequestsPerSecond: 1, burstDurationSeconds: 0.1, distributedNodes: 1 } })
    const deadline = Date.now() + 20000
    while (orch.getStatus(id) === 'running' && Date.now() < deadline) await delay(50)
    const report = orch.getReport(id)
    assert.equal(report.status, 'completed')
    assert.equal(f.receipts.length, 1)
    assert.equal(report.metrics.totalRequests, 0)
    assert.equal(report.measurements.rows['Unresolved starts at finalization'], 1)
    assert.equal(report.measurements.rows['Completed HTTP responses'], 0)
    assert.equal(report.measurements.rows['Completions during drain'], 0)
    assert.equal(report.measurements.verdict, 'Requested load unverified · No recorded outcomes')
  } finally { await f.close() }
})
