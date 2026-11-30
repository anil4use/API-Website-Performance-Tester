const { parentPort, workerData } = require('node:worker_threads')
const { request } = require('playwright-core')
const sessions = new Map()
const now = () => performance.timeOrigin + performance.now()

function interpolate(template, values) {
  return template.replace(/\{\{([\w-]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(values, key)) throw new Error('missing variable')
    return String(values[key])
  })
}

async function execute({ id, session, iteration, step }) {
  let startedAt = null
  let status = 0
  let assertionFailures = 0
  let failedExtraction = false
  let retryAfter = 0
  let response
  try {
    let user = sessions.get(session)
    if (!user) {
      user = { context: await request.newContext(), values: Object.create(null) }
      sessions.set(session, user)
    }
    const values = user.values
    values.session = session
    values.iteration = iteration
    const url = new URL(interpolate(step.url, values), workerData.origin)
    if (url.origin !== workerData.origin || url.username || url.password) throw new Error('out of scope')
    const headers = {}
    for (const [k,v] of Object.entries(step.headers)) {
      const env = /^\{\{env\.(PERF_SECRET_[A-Z0-9_]+)\}\}$/.exec(v)
      if (env && !process.env[env[1]]) throw new Error('missing credential')
      headers[k] = env ? process.env[env[1]] : interpolate(v, values)
    }
    headers['x-perf-attempt-id'] = id
    const body = step.body == null ? undefined : interpolate(step.body, values)
    startedAt = now()
    parentPort.postMessage({ id, startedAt })
    response = await user.context.fetch(url.href, {
      method: step.method, headers, data: body, timeout: 5000, maxRetries: 0, maxRedirects: 0, failOnStatusCode: false,
    })
    status = response.status()
    const fields = response.headers()
    const ra = fields['retry-after']
    if (status === 429) {
      const ms = ra && /^\d+$/.test(ra) ? Number(ra) * 1000 : Date.parse(ra) - Date.now()
      retryAfter = Number.isFinite(ms) ? Math.max(1000, ms) : 1000
    }
    const text = await response.text()
    const latency = now() - startedAt
    for (const a of step.assertions) {
      const expected = interpolate(String(a.expected), values)
      const pass = a.type === 'status' ? status === Number(expected)
        : a.type === 'response_time' ? latency <= Number(expected)
        : a.type === 'body_contains' ? text.includes(expected) : Object.hasOwn(fields, expected.toLowerCase())
      if (!pass) assertionFailures++
    }
    for (const e of step.extractors) {
      try {
        let v = status
        if (e.source === 'header') v = fields[e.expression.toLowerCase()]
        if (e.source === 'body_json') {
          v = JSON.parse(text)
          for (const k of e.expression.split('.')) {
            if (v == null || !Object.hasOwn(v, k)) throw new Error('missing field')
            v = v[k]
          }
        }
        if (!['string','number','boolean'].includes(typeof v)) throw new Error('expected scalar')
        values[e.variableName] = v
      } catch { delete values[e.variableName]; failedExtraction = true }
    }
  } catch {
    if (status) failedExtraction = true
  } finally {
    const completedAt = now()
    if (response) await response.dispose()
    parentPort.postMessage({ id, result: { startedAt, completedAt, status, assertionFailures, failedExtraction, retryAfter } })
  }
}
parentPort.on('message', async msg => {
  if (msg.release) {
    const user = sessions.get(msg.release)
    sessions.delete(msg.release)
    if (user) await user.context.dispose()
  } else await execute(msg)
})
parentPort.postMessage({ ready: true })
