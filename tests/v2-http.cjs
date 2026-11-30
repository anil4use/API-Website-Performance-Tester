const assert = require('node:assert/strict')
const http = require('node:http')
const next = require('next')
const { setTimeout: sleep } = require('node:timers/promises')
const { createFixture } = require('../examples/local-fixture.cjs')

async function listen(server) {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return 'http://127.0.0.1:' + server.address().port
}

async function main() {
  const fixture = createFixture()
  fixture.url = await fixture.listen()
  const app = next({ dev: false, dir: process.cwd(), hostname: '127.0.0.1' })
  const server = http.createServer(app.getRequestHandler())
  try {
    await app.prepare()
    const base = await listen(server)
    assert.equal((await fetch(base + '/workloads')).status, 200)
    const workload = {
      version: 2, name: 'Route check', origin: fixture.url,
      traffic: { unit: 'requests', profile: 'steady', rate: 4, count: 2, durationSeconds: 2 },
      budget: 'conservative',
      journeys: [{ name: 'Get', steps: [{ id: 'catalog', url: '/catalog' }] }],
      thresholds: { maxErrorPercent: 0, maxP95Ms: 3000, maxMissed: 0 },
    }
    const start = await fetch(base + '/api/workloads', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ action: 'start', workload }),
    })
    assert.equal(start.status, 201)
    const { id } = await start.json()
    const second = await fetch(base + '/api/workloads', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ action: 'start', workload: { ...workload, name: 'Parallel route check' } }),
    })
    assert.equal(second.status, 201)
    const { id: secondId } = await second.json()
    const oversized = await fetch(base + '/api/workloads', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ action: 'start', workload: { ...workload, name: 'Over budget', budget: { workers: 4, inFlight: 32, cpuPercent: 75, memoryMiB: 1536 } } }),
    })
    assert.equal(oversized.status, 409)
    const active = await (await fetch(base + '/api/workloads')).json()
    assert.ok(active.active.includes(id) && active.active.includes(secondId))
    let result
    const deadline = Date.now() + 10000
    do {
      result = await (await fetch(base + '/api/workloads?id=' + id, { cache: 'no-store' })).json()
      if (result.finishedAt != null) break
      await sleep(100)
    } while (Date.now() < deadline)
    assert.equal(result.status, 'completed')
    assert.equal(result.starts, 2)
    let secondResult
    do {
      secondResult = await (await fetch(base + '/api/workloads?id=' + secondId, { cache: 'no-store' })).json()
      if (secondResult.finishedAt != null) break
      await sleep(100)
    } while (Date.now() < deadline)
    assert.equal(secondResult.status, 'completed')
    assert.equal(secondResult.starts, 2)
    assert.equal(fixture.receipts.length, 4)
    assert.equal(result.passed, true)
    const history = await (await fetch(base + '/api/workloads')).json()
    assert.ok(history.history.some(entry => entry.id === id))
    for (const format of ['json', 'csv', 'html']) {
      const response = await fetch(base + '/api/workloads?id=' + id + '&format=' + format)
      assert.equal(response.status, 200)
      assert.ok((await response.text()).includes('Route check'))
    }
    const rejected = await fetch(base + '/api/workloads', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://other.example' },
      body: JSON.stringify({ action: 'start', workload }),
    })
    assert.equal(rejected.status, 403)
    console.log('PASS v2 routes: two parallel runs, four starts/four receipts, combined budget rejection, reconnect by ID, history, three downloads, cross-origin rejection')
  } finally {
    server.closeAllConnections()
    server.close()
    await app.close()
    await fixture.close()
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
