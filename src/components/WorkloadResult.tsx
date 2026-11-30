'use client'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { compareResults, type Result } from '../lib/v2/result'

const ms = (v: number | null) => v == null ? 'unknown' : Math.round(v) + ' ms'
export default function WorkloadResult({ result:r, baseline }: { result:Result; baseline:Result|null }) {
  const comparison = baseline && compareResults(r,baseline)
  const samples = r.samples.map((s,i) => {
    const prev = r.samples[i-1], start = prev?.at ?? r.windowStart ?? s.at
    const seconds = (s.at-start)/1000
    return {...s, time:new Date(s.at).toLocaleTimeString(), startsPerSecond:seconds>0 ? +( (s.starts-(prev?.starts ?? 0))/seconds ).toFixed(2) : null}
  })
  const rows = [
    ['Scheduled '+r.traffic.unit,r.scheduled],['Admitted',r.admitted],['Missed',r.missed],['HTTP starts',r.starts],
    ['Completed HTTP responses',r.httpResponses],['HTTP successes',r.successes],['HTTP failures',r.httpFailures],
    ['Transport failures',r.transportFailures],['Assertion failures',r.assertionFailures],['Setup failures',r.setupFailures],
    ['Peak in flight',r.peakInFlight],['Unresolved starts',r.unresolved],['Peak active journeys',r.peakSessions],
    ['Sessions created',r.sessionsCreated],['Drain completions',r.drainCompletions],['Origin receipts','unknown'],
    ['Dispatch window',ms(r.windowStart!=null && r.windowEnd!=null ? Math.min(r.finishedAt ?? Date.now(),r.windowEnd)-r.windowStart : null)],
    ['p95 time to outcome',ms(r.p95)],
  ]
  return <section className="space-y-4 rounded-xl border border-slate-700 bg-[#0d1b2e] p-5">
    <h2 className="text-lg font-semibold">{r.name} · {r.status}</h2>
    <p>{r.passed == null ? 'Collecting measurements' : r.passed ? 'CI checks passed' : 'CI checks failed'} {r.terminalReason}</p>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{rows.map(([label,v])=><div key={label} className="rounded bg-slate-900 p-2">
      <p className="text-xs text-slate-400">{label}</p><strong>{v}</strong></div>)}</div>
    {Object.keys(r.missReasons).length>0 && <p>Missed starts · {Object.entries(r.missReasons).map(([k,v])=>v+' '+k).join(', ')}</p>}
    {comparison && <p>Baseline {baseline!.name} · {comparison.settingsChanged ? 'workload settings changed' : 'matching workload settings'} · p95 change {ms(comparison.p95DeltaMs)} · missed start change {comparison.missedDelta} · failed outcome change {comparison.failedDelta}</p>}
    <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{['Journey / step','Starts','HTTP failures','Assertion failures','Transport failures','p50','p95','p99'].map(s=><th key={s} className="p-2">{s}</th>)}</tr></thead>
    <tbody>{Object.entries(r.journeys).map(([name,j])=>Object.entries(j.steps).map(([id,s])=><tr key={name+'/'+id} className="border-t border-slate-700">
      {[name+' / '+id,s.starts,s.httpFailures,s.assertionFailures,s.transportFailures,ms(s.p50),ms(s.p95),ms(s.p99)].map((v,i)=><td key={i} className="p-2">{v}</td>)}</tr>))}</tbody></table></div>
    {Object.entries(r.journeys).map(([name,j])=><p key={name}>{name} · {j.passed} passed · {j.failed} failed · {j.interrupted} interrupted of {j.started} started</p>)}
    {samples.length>0 && <><h3>Generator and traffic over time</h3><p className="text-xs text-slate-400">Starts/s over each sample interval. CPU is the generator process share of {r.availableCPUs} available logical CPUs. Memory is generator process RSS.</p>
      <ResponsiveContainer width="100%" height={200}><LineChart data={samples}><CartesianGrid stroke="#25364f"/><XAxis dataKey="time"/><YAxis/><Tooltip contentStyle={{background:'#101e33'}}/>
        <Line dataKey="startsPerSecond" name="Starts/s" stroke="#60a5fa"/><Line dataKey="cpuPercent" name="CPU %" stroke="#34d399"/><Line dataKey="memoryMiB" name="RSS MiB" stroke="#fb923c"/></LineChart></ResponsiveContainer></>}
    {r.browserRequested && <div><h3>Browser journey · {r.browser?.status ?? 'pending'}</h3>
      {r.browser && <p>Navigation {ms(r.browser.navigationMs)} · {r.browser.requests} browser requests · {r.browser.pageErrors} page errors</p>}
      {r.browser?.steps.map((s,i)=><span className="mr-3 text-sm" key={i}>{s.action} {s.passed?'passed':'failed'} ({ms(s.durationMs)})</span>)}</div>}
    {r.checks.map(c=><span key={c.name} className={'mr-3 text-sm '+(c.passed?'text-green-300':'text-red-300')}>{c.name} · {c.passed?'pass':'fail'}</span>)}
  </section>
}
