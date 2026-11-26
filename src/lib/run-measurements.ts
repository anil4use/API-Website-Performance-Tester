import type { TestReport } from './types'

/** Derive presentation and exports from evidence available in this report.
 * A v1 report has terminal outcomes but no attempt ledger or burst clock.
 */
export function describeMeasurements(report: TestReport) {
  const m = report.metrics
  const a = m.accounting
  const bp = report.config.breakpoint
  const responses = m.status2xx + m.status3xx + m.status4xx + m.status5xx
  const transport = m.connectionFailures + m.timeouts
  const finalized = a?.finalizedAt != null
  const terminal = m.totalRequests
  const errorPct = terminal ? 100 * m.failedRequests / terminal : null
  const requested = bp?.targetRequestsPerSecond ?? m.targetRps
  const requestedMs = bp ? bp.burstDurationSeconds * 1000 : null
  const burstMs = a?.burstEndsAt != null && a.burstStartedAt != null && finalized
    ? a.burstEndsAt - a.burstStartedAt : null
  const complete = !!a && finalized && a.inFlight === 0 && a.setupFailures === 0 &&
    a.started === a.scheduled && terminal === a.started && terminal === responses + transport
  const requestedStarts = requested && requestedMs ? requested * requestedMs / 1000 : null
  const volumeMet = complete && report.status === 'completed' && burstMs != null && requestedMs != null && Math.abs(burstMs - requestedMs) < 0.001 &&
    requestedStarts != null && a.startsInBurst != null && a.startsInBurst >= requestedStarts
  const delivery = volumeMet ? 'Requested start volume observed' : 'Requested load unverified'
  const verdict = (bp || report.testType === 'breakpoint' ? delivery + ' · ' : '') +
    (errorPct === null ? 'No recorded outcomes' : errorPct.toFixed(2) + '% of recorded outcomes failed')
  const legacyLocalPeak = report.testType === 'breakpoint' && bp?.distributedNodes === 1 &&
    !Object.keys(m.agentMetrics ?? {}).length ? m.achievedVirtualUsers : null
  const rows: Record<string, string | number | null> = {
    'Attempts scheduled by worker': a?.scheduled ?? null,
    'HTTP attempts started': a?.started ?? null,
    'Scheduled attempts without an HTTP start': a ? a.scheduled - a.started : null,
    'Local setup failures': a?.setupFailures ?? null,
    'Completed HTTP responses': responses,
    'Transport failures': transport,
    'Connection failures': m.connectionFailures,
    'Timeouts': m.timeouts,
    'Origin receipts': null,
    'Peak in-flight HTTP attempts': a?.peakInFlight ?? legacyLocalPeak ?? null,
    'Unresolved starts at finalization': finalized ? a.inFlight : null,
    'Peak successes in a UTC second (RPS)': a ? a.windows.reduce((peak, w) => Math.max(peak, w.successes), 0) : null,
  }
  if (report.testType === 'breakpoint') {
    const thresholds = bp?.abortConditions
    Object.assign(rows, {
      'Requested concurrency': bp?.targetVirtualUsers ?? m.targetVirtualUsers ?? null,
      'Requested rate (RPS)': requested ?? null,
      'Requested burst (ms)': requestedMs,
      'Requested starts over burst': requestedStarts,
      'Measured burst (ms)': burstMs,
      'Drain (ms)': finalized && a.burstEndsAt != null ? a.finalizedAt! - a.burstEndsAt : null,
      'Burst window start (UTC, inclusive)': a?.burstStartedAt != null ? new Date(a.burstStartedAt).toISOString() : null,
      'Burst window end (UTC, exclusive)': a?.burstEndsAt != null && finalized ? new Date(a.burstEndsAt).toISOString() : null,
      'Client starts/s over measured burst': burstMs && a?.startsInBurst != null ? a.startsInBurst * 1000 / burstMs : null,
      'Starts inside burst': a?.startsInBurst ?? null,
      'Requested start volume shortfall': finalized && requestedStarts != null && a.startsInBurst != null
        ? Math.max(0, requestedStarts - a.startsInBurst) : null,
      'Outstanding at burst end': a?.outstandingAtBurstEnd ?? null,
      'Completions during drain': a?.drainCompletions ?? null,
      'Distinct sessions': null,
      'Observed connections': null,
      'Final error rate limit': thresholds?.maxErrorRatePercent && errorPct != null
        ? (errorPct > thresholds.maxErrorRatePercent ? 'exceeded' : 'within limit') : null,
      'Final p99 latency limit': thresholds?.maxP99LatencyMs && terminal
        ? (m.p99 > thresholds.maxP99LatencyMs ? 'exceeded' : 'within limit') : null,
      'Service capacity': 'unverified',
      'Recovery': 'unverified',
      'Bottleneck cause': null,
    })
    if (!a && m.achievedRps != null && requested) {
      rows['Legacy reported peak (RPS)'] = m.achievedRps
      rows['Legacy comparison of reported rates only (%)'] = Number((100 * m.achievedRps / requested).toPrecision(6))
    }
  }
  return { verdict, rows }
}
