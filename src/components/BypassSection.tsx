'use client'

import { Gauge, Timer, AlertTriangle } from 'lucide-react'
import type { BypassOptions } from '../lib/types'

interface Props {
  bypass: BypassOptions
  onChange: (value: BypassOptions) => void
}

export default function BypassSection({ bypass, onChange }: Props) {
  function update(patch: Partial<BypassOptions>) {
    onChange({ ...bypass, ...patch })
  }

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-xs font-semibold uppercase tracking-widest text-slate-300">Traffic pacing and 429 handling</h2>
        <p className="mt-1 text-xs text-slate-500">A 429 response pauses new requests for Retry-After when the target provides it. Each HTTP attempt remains visible in the report.</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="rounded-xl border border-[#1a3352] p-4">
          <span className="flex items-center gap-2 text-sm font-medium"><Timer size={15} /> Delay per request slot</span>
          <span className="mt-1 block text-xs text-slate-500">Wait after each completed request on the same slot.</span>
          <span className="mt-3 flex items-center gap-2">
            <input aria-label="Delay per request slot in milliseconds" type="number" min="0" max="60000" step="100"
              value={bypass.requestDelay} onChange={event => update({ requestDelay: Math.min(60000, Math.max(0, Number(event.target.value) || 0)) })}
              className="w-24 rounded border border-[#1a3352] bg-[#080f1c] px-2 py-1.5 font-mono" />
            <span className="text-xs text-slate-400">ms</span>
            <span className="text-xs text-slate-500">{bypass.requestDelay === 0 ? 'Off' : 'Enabled'}</span>
          </span>
        </label>
        <label className="rounded-xl border border-[#1a3352] p-4">
          <span className="flex items-center gap-2 text-sm font-medium"><Gauge size={15} /> Rate ceiling</span>
          <span className="mt-1 block text-xs text-slate-500">Maximum starts per second across local request slots. Zero means no ceiling.</span>
          <span className="mt-3 flex items-center gap-2">
            <input aria-label="Rate ceiling in requests per second" type="number" min="0" max="10000" step="1"
              value={bypass.maxRps} onChange={event => update({ maxRps: Math.min(10000, Math.max(0, Math.floor(Number(event.target.value) || 0))) })}
              className="w-24 rounded border border-[#1a3352] bg-[#080f1c] px-2 py-1.5 font-mono" />
            <span className="text-xs text-slate-400">starts/s</span>
            <span className="text-xs text-slate-500">{bypass.maxRps === 0 ? 'No ceiling' : 'Enabled'}</span>
          </span>
        </label>
      </div>
      <label className="flex items-start gap-3 rounded-xl border border-[#1a3352] p-4">
        <input type="checkbox" checked={bypass.retryOn429} onChange={event => update({ retryOn429: event.target.checked })}
          className="mt-0.5 size-4 accent-blue-500" />
        <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-400" />
        <span>
          <span className="block text-sm font-medium">Retry a 429 response</span>
          <span className="block text-xs text-slate-500">Wait for Retry-After when present. Otherwise use the delay below. Each retry counts as another request.</span>
          {bypass.retryOn429 && <span className="mt-2 flex items-center gap-2 text-xs">
            <input aria-label="Fallback retry delay in milliseconds" type="number" min="100" max="60000" step="100"
              value={bypass.retryDelay} onChange={event => update({ retryDelay: Math.min(60000, Math.max(100, Number(event.target.value) || 1000)) })}
              className="w-24 rounded border border-[#1a3352] bg-[#080f1c] px-2 py-1.5 font-mono" /> ms fallback
          </span>}
        </span>
      </label>
    </section>
  )
}
