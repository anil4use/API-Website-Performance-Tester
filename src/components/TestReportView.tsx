'use client'

import { useState } from 'react'
import { Download, ChevronDown, ChevronRight, MessageSquare } from 'lucide-react'
import type { TestReport } from '../lib/types'
import { fmtMs, fmtNumber, fmtDuration, fmtRps, cn } from '../lib/utils'
import { describeMeasurements } from '../lib/run-measurements'
import { generateObservations } from '../lib/metrics'
import MetricCharts from './MetricCharts'
import { format } from 'date-fns'

interface Props {
  report: TestReport
  onExport?: (format: 'json' | 'csv' | 'html') => void
}

function StatRow({ label, value, highlight }: { label: string; value: string | number; highlight?: string }) {
  return (
    <div className="flex justify-between items-center py-2 border-b border-[#1a3352]/40 last:border-0">
      <span className="text-sm text-slate-400">{label}</span>
      <span className={cn('text-sm font-mono font-medium', highlight ?? 'text-slate-200')}>{value}</span>
    </div>
  )
}

export default function TestReportView({ report, onExport }: Props) {
  const [showCharts, setShowCharts] = useState(true)
  const { metrics } = report

  const successRate = metrics.totalRequests > 0
    ? ((metrics.successfulRequests / metrics.totalRequests) * 100).toFixed(2)
    : null

  const latency = (value: number) => metrics.totalRequests ? fmtMs(value) : 'unknown'
  const started = report.startedAt != null ? format(new Date(report.startedAt), 'PPpp') : 'Start time unknown'
  const isBreakpoint = report.testType === 'breakpoint'

  const { verdict, rows } = describeMeasurements(report)
  const observations = isBreakpoint ? generateObservations(metrics) : report.observations

  return (
    <div className="space-y-5 fade-in">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-slate-100">{report.testName}</h2>
            {isBreakpoint && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-900/40 border border-rose-800/40 text-rose-400 font-mono">
                BREAKPOINT TEST
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500 mt-1">
            <span className="font-mono text-blue-400">{report.target}</span>
            {' '}&middot; {report.testType} &middot; {started} {report.status && `· ${report.status}`}
          </p>
        </div>
        {onExport && (
          <div className="flex gap-2">
            {(['json', 'csv', 'html'] as const).map(fmt => (
              <button
                key={fmt}
                onClick={() => onExport(fmt)}
                className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-[#1a3352] text-slate-400 hover:border-blue-500 hover:text-blue-300 transition-all"
              >
                <Download size={11} />
                {fmt.toUpperCase()}
              </button>
            ))}
          </div>
        )}
      </div>

      <section className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4">
        <h3 className="font-semibold text-slate-100">{verdict}</h3>
        {metrics.abortReason && <p className="text-amber-300">{metrics.abortReason}</p>}
        <div className="grid md:grid-cols-2 gap-x-6 mt-3">
          {Object.entries(rows).map(([label, value]) =>
            <StatRow key={label} label={label} value={value ?? 'unknown'} />
          )}
        </div>
      </section>

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[
          { label: 'Recorded outcomes', value: fmtNumber(metrics.totalRequests), color: '' },
          { label: 'Success Rate', value: successRate == null ? 'unknown' : `${successRate}%`, color: Number(successRate) >= 99 ? 'text-emerald-400' : Number(successRate) >= 95 ? 'text-yellow-400' : 'text-red-400' },
          { label: 'Outcomes/s over whole run', value: fmtRps(metrics.requestsPerSecond), color: 'text-blue-400' },
          { label: 'Duration', value: fmtDuration(report.duration), color: '' },
        ].map(c => (
          <div key={c.label} className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4">
            <p className="text-xs text-slate-500 mb-1">{c.label}</p>
            <p className={cn('text-2xl font-bold font-mono', c.color || 'text-slate-100')}>{c.value}</p>
          </div>
        ))}
      </div>

      {/* Latency + Status side by side */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4">
          <h3 className="text-xs uppercase tracking-widest text-slate-500 mb-3">Time to recorded outcome</h3>
          <StatRow label="Minimum" value={latency(metrics.minResponseTime)} />
          <StatRow label="Average" value={latency(metrics.avgResponseTime)} highlight="text-blue-300" />
          <StatRow label="p50 (Median)" value={latency(metrics.p50)} />
          <StatRow label="p75" value={latency(metrics.p75)} />
          <StatRow label="p90" value={latency(metrics.p90)} />
          <StatRow label="p95" value={latency(metrics.p95)} highlight="text-yellow-300" />
          <StatRow label="p99" value={latency(metrics.p99)} highlight="text-orange-300" />
          <StatRow label="p99.9" value={latency(metrics.p999)} highlight="text-red-300" />
          <StatRow label="Maximum" value={latency(metrics.maxResponseTime)} />
        </div>

        <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4">
          <h3 className="text-xs uppercase tracking-widest text-slate-500 mb-3">Request Breakdown</h3>
          <StatRow label="Recorded outcomes" value={fmtNumber(metrics.totalRequests)} />
          <StatRow label="Successful" value={fmtNumber(metrics.successfulRequests)} highlight="text-emerald-400" />
          <StatRow label="Failed" value={fmtNumber(metrics.failedRequests)} highlight={metrics.failedRequests > 0 ? 'text-red-400' : undefined} />
          <StatRow label="Error Rate" value={metrics.totalRequests ? `${metrics.errorRate.toFixed(2)}%` : 'unknown'} highlight={metrics.errorRate > 5 ? 'text-red-400' : metrics.errorRate > 1 ? 'text-yellow-400' : undefined} />
          <StatRow label="2xx Responses" value={fmtNumber(metrics.status2xx)} highlight="text-emerald-400" />
          <StatRow label="3xx Responses" value={fmtNumber(metrics.status3xx)} />
          <StatRow label="4xx Responses" value={fmtNumber(metrics.status4xx)} highlight={metrics.status4xx > 0 ? 'text-yellow-400' : undefined} />
          <StatRow label="429 Rate Limited" value={fmtNumber(metrics.status429)} highlight={metrics.status429 > 0 ? 'text-orange-400' : undefined} />
          <StatRow label="5xx Server Errors" value={fmtNumber(metrics.status5xx)} highlight={metrics.status5xx > 0 ? 'text-red-400' : undefined} />
          <StatRow label="Timeouts" value={fmtNumber(metrics.timeouts)} highlight={metrics.timeouts > 0 ? 'text-red-300' : undefined} />
          <StatRow label="Connection Failures" value={fmtNumber(metrics.connectionFailures)} highlight={metrics.connectionFailures > 0 ? 'text-red-300' : undefined} />
        </div>
      </div>

      {/* Observations */}
      {observations.length > 0 && (
        <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4">
          <h3 className="text-xs uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-2">
            <MessageSquare size={12} /> Performance Observations
          </h3>
          <ul className="space-y-2">
            {observations.map((obs, i) => (
              <li key={i} className="flex gap-3 text-sm text-slate-300">
                <span className="text-blue-500 mt-0.5 shrink-0">•</span>
                {obs}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Charts */}
      <div>
        <button
          onClick={() => setShowCharts(!showCharts)}
          className="flex items-center gap-2 text-xs uppercase tracking-widest text-slate-500 hover:text-slate-300 transition-colors mb-3"
        >
          {showCharts ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          Time Series Charts
        </button>
        {showCharts && <MetricCharts timeSeries={report.timeSeries} windows={metrics.accounting?.windows} />}
      </div>

      {/* Config summary */}
      <details className="group">
        <summary className="flex items-center gap-2 text-xs uppercase tracking-widest text-slate-600 hover:text-slate-400 cursor-pointer transition-colors">
          <ChevronRight size={12} className="group-open:rotate-90 transition-transform" />
          Test Configuration
        </summary>
        <pre className="mt-3 bg-[#0d1b2e] border border-[#1a3352] rounded-xl px-4 py-3 text-xs font-mono text-slate-500 overflow-auto max-h-[300px]">
          {JSON.stringify(report.config, null, 2)}
        </pre>
      </details>
    </div>
  )
}
