import { randomUUID } from 'crypto'
import { guardedLookup } from './guarded-lookup.cjs'
import http from 'http'
import https from 'https'

export async function measureHeadResponses(target: URL, durationMs = 2000, concurrency = 200, timeoutMs = 2000, allowLocal = true) {
  const transport = target.protocol === 'https:' ? https : http
  const agent = new transport.Agent({ maxSockets: concurrency, keepAlive: true })
  const startedAt = Date.now()
  const deadline = startedAt + durationMs
  const runId = randomUUID()
  let started = 0
  let successes = 0
  let httpFailures = 0
  let transportFailures = 0

  function ping(): Promise<number> {
    return new Promise(resolve => {
      const request = transport.request(target, { method: 'HEAD', agent, lookup: guardedLookup(allowLocal), timeout: timeoutMs, headers: { 'x-perf-attempt-id': runId + '-' + started } }, response => {
        response.once('end', () => resolve(response.statusCode ?? 0))
        response.once('error', () => resolve(0))
        response.resume()
      })
      request.once('error', () => resolve(0))
      request.once('timeout', () => { request.destroy(); resolve(0) })
      request.end()
    })
  }

  async function slot() {
    while (Date.now() < deadline) {
      started++
      // A promise settles once even if timeout is followed by socket error.
      const code = await ping()
      if (code === 0) transportFailures++
      else if (code >= 200 && code < 400) successes++
      else httpFailures++
    }
  }

  try {
    await Promise.all(Array.from({ length: concurrency }, slot))
  } finally {
    agent.destroy()
  }
  const endedAt = Date.now()
  const elapsed = endedAt - startedAt
  const measuredRps = elapsed > 0 ? successes * 1000 / elapsed : 0
  return { target: target.href, method: 'HEAD', startedAt, endedAt, durationMs: elapsed, dispatchDurationMs: durationMs,
    totalRequests: started, successes, httpFailures, transportFailures, measuredRps, calibratedRps: measuredRps }
}
