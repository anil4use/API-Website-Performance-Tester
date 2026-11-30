import type { Budget, Workload } from './workload'
import type { BrowserResult } from './browser'

export interface StepStats {
  starts: number; responses: number; httpFailures: number; transportFailures: number
  assertionFailures: number; extractionFailures: number; setupFailures: number
  p50: number | null; p95: number | null; p99: number | null
}
export interface Sample {
  at: number; cpuPercent: number; memoryMiB: number; inFlight: number; activeJourneys: number
  starts: number; outcomes: number; successes: number; missed: number; limited: string | null
}
export interface Result {
  version: 2; id: string; name: string; origin: string; signature: string
  traffic: Workload['traffic']; budget: Budget; thresholds: Workload['thresholds']
  status: 'starting' | 'running' | 'paused' | 'stopping' | 'completed' | 'failed' | 'stopped'
  createdAt: number; windowStart: number | null; windowEnd: number | null; finishedAt: number | null
  scheduled: number; admitted: number; missed: number; missReasons: Record<string, number>
  starts: number; httpResponses: number; successes: number; httpFailures: number; transportFailures: number; unresolved: number
  failedOutcomes: number; assertionFailures: number; setupFailures: number; drainCompletions: number
  peakInFlight: number; peakSessions: number; sessionsCreated: number; p95: number | null
  journeys: Record<string, { started: number; passed: number; failed: number; interrupted: number; steps: Record<string, StepStats> }>
  samples: Sample[]; browser: BrowserResult | null; browserRequested: boolean
  passed: boolean | null; checks: { name: string; passed: boolean }[]
  terminalReason: string | null; availableCPUs: number
}
export function compareResults(a: Result, baseline: Result) {
  const settingsChanged = a.signature !== baseline.signature
  return { settingsChanged, p95DeltaMs: a.p95 != null && baseline.p95 != null ? a.p95 - baseline.p95 : null,
    missedDelta: a.missed - baseline.missed, failedDelta: a.failedOutcomes - baseline.failedOutcomes }
}
export function resultCsv(r: Result) {
  const escape = (v: unknown) => '"' + String(v ?? 'unknown').replace(/"/g, '""') + '"'
  const rows: unknown[][] = [['Metric','Value'], ...Object.entries(r).filter(([,v]) => typeof v !== 'object'),
    [], ['Journey','Step','Starts','HTTP responses','HTTP failures','Transport failures','Assertion failures','p50 ms','p95 ms','p99 ms']]
  for (const [j, group] of Object.entries(r.journeys)) for (const [s,v] of Object.entries(group.steps)) {
    rows.push([j,s,v.starts,v.responses,v.httpFailures,v.transportFailures,v.assertionFailures,v.p50,v.p95,v.p99])
  }
  rows.push([], ['Sample time (epoch ms)','Cumulative starts','Cumulative outcomes','In flight','CPU % of machine capacity','Process RSS MiB','Missed'])
  for (const s of r.samples) rows.push([s.at,s.starts,s.outcomes,s.inFlight,s.cpuPercent,s.memoryMiB,s.missed])
  return rows.map(row => row.map(escape).join(',')).join('\n')
}
export function resultHtml(r: Result) {
  const escape = (s: string) => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
  return '<!doctype html><meta charset="utf-8"><title>Performance report</title><h1>' + escape(r.name) +
    '</h1><p>' + escape(r.status) + ' · CI ' + (r.passed ? 'passed' : 'failed') + '</p><pre>' +
    escape(JSON.stringify(r,null,2)) + '</pre>'
}
