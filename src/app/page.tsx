'use client'

import { useState, useRef, useEffect } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { Play, Square, Pause, ChevronDown, ChevronUp, Loader2, Trash2, RefreshCw } from 'lucide-react'

import TargetSection from '@/components/TargetSection'
import RequestSection from '@/components/RequestSection'
import TestTypeSection from '@/components/TestTypeSection'
import LoadSection from '@/components/LoadSection'
import LiveMetrics from '@/components/LiveMetrics'
import MetricCharts from '@/components/MetricCharts'
import TestReportView from '@/components/TestReportView'
import SingleRequestResultView from '@/components/SingleRequestResult'
import SafetyModal from '@/components/SafetyModal'
import LiveTerminal from '@/components/LiveTerminal'
import BypassSection from '@/components/BypassSection'
import BreakpointSection from '@/components/BreakpointSection'

import type {
  TestType, RequestConfig, LoadConfig, StressConfig, SpikeConfig,
  EnduranceConfig, RateLimitConfig, BreakpointConfig, AggregatedMetrics, TestReport,
  TestConfig, SingleRequestResult, BypassOptions,
} from '@/lib/types'
import { cn } from '@/lib/utils'

// ─── Defaults ─────────────────────────────────────────────────────────────────

const defaultRequest: RequestConfig = {
  method: 'GET',
  headers: {},
  queryParams: {},
  body: undefined,
  contentType: 'application/json',
  auth: { type: 'none' },
  cookies: {},
  timeout: 30000,
  followRedirects: true,
}

const defaultLoad: LoadConfig = { concurrency: 10, totalRequests: 1000 }
const defaultStress: StressConfig = { levels: [10, 25, 50, 100, 250, 500], levelDuration: 30, rampBetweenLevels: 5 }
const defaultSpike: SpikeConfig = { normalUsers: 10, spikeUsers: 200, normalDuration: 30, spikeDuration: 30, recoveryDuration: 60 }
const defaultEndurance: EnduranceConfig = { concurrency: 10, duration: 600 }
const defaultRateLimit: RateLimitConfig = { totalRequests: 1000, concurrency: 50, burstMode: false }
const defaultBreakpoint: BreakpointConfig = {
  testType: 'breakpoint',
  targetVirtualUsers: 100000,
  targetRequestsPerSecond: 1000000,
  burstDurationSeconds: 5,
  rampStrategy: 'ramp_1s',
  distributedNodes: 1,
  abortConditions: {
    maxErrorRatePercent: 50,
    maxP99LatencyMs: 30000,
    consecutiveTimeoutLimit: 500,
  },
}
const defaultBypass: BypassOptions = { rotateIp: false, rotateUserAgent: false, bypassHeader: false, bypassHeaderName: 'X-Load-Test-Key', bypassHeaderValue: '', rotateHeaderValue: false, requestDelay: 0, retryOn429: false, retryDelay: 1000, maxRps: 0 }

type AppPhase = 'config' | 'running' | 'complete'
type RunView = {
  phase: AppPhase; testId: string | null; status: string; metrics: AggregatedMetrics | null;
  report: TestReport | null; singleResult: SingleRequestResult | null; startedAt: number;
  requestMethod: RequestConfig['method'];
  error: string | null; terminalLogs: Array<{ ts: number; s: number; l: number; e: string | null }>
}
const emptyRun = (): RunView => ({phase:'config',testId:null,status:'idle',metrics:null,report:null,singleResult:null,startedAt:0,requestMethod:'GET',error:null,terminalLogs:[]})

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function Home() {
  // Config state
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [testType, setTestType] = useState<TestType>('single')
  const [request, setRequest] = useState<RequestConfig>(defaultRequest)
  const [load, setLoad] = useState<LoadConfig>(defaultLoad)
  const [stress, setStress] = useState<StressConfig>(defaultStress)
  const [spike, setSpike] = useState<SpikeConfig>(defaultSpike)
  const [endurance, setEndurance] = useState<EnduranceConfig>(defaultEndurance)
  const [rateLimit, setRateLimit] = useState<RateLimitConfig>(defaultRateLimit)
  const [breakpoint, setBreakpoint] = useState<BreakpointConfig>(defaultBreakpoint)
  const [bypass, setBypass] = useState<BypassOptions>(defaultBypass)
  const [allowLocal, setAllowLocal] = useState(false)

  // Runs remain in this page's memory. Each test type owns its live state.
  const [runs, setRuns] = useState<Partial<Record<TestType,RunView>>>({})
  const [tick,setTick] = useState(0)
  const run = runs[testType] ?? emptyRun()
  const {phase,testId,status,metrics,report,singleResult,error,terminalLogs} = run
  const elapsed = run.startedAt ? Math.max(0,tick-run.startedAt) : 0
  const updateRun = (type:TestType, patch:Partial<RunView>) => setRuns(current=>({
    ...current,[type]:{...(current[type] ?? emptyRun()),...patch}
  }))
  const [pendingConfig, setPendingConfig] = useState<TestConfig | null>(null)
  const [pageError,setPageError] = useState<string | null>(null)

  // UI state
  const [showSafetyModal, setShowSafetyModal] = useState(false)
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [isSingleLoading, setIsSingleLoading] = useState(false)
  const streams = useRef<Partial<Record<TestType,EventSource>>>({})

  useEffect(() => {
    return () => {
      Object.values(streams.current).forEach(stream=>stream?.close())
    }
  }, [])
  useEffect(()=>{const timer=setInterval(()=>setTick(Date.now()),200);return ()=>clearInterval(timer)},[])

  // ─── Build config ────────────────────────────────────────────────────────────

  function buildConfig(id: string): TestConfig {
    return {
      id,
      name: name || `${testType} — ${new URL(url).hostname}`,
      type: testType,
      target: url,
      request,
      load: testType === 'load' ? load : undefined,
      stress: testType === 'stress' ? stress : undefined,
      spike: testType === 'spike' ? spike : undefined,
      endurance: testType === 'endurance' ? endurance : undefined,
      rateLimit: testType === 'rate-limit' ? rateLimit : undefined,
      breakpoint: testType === 'breakpoint' ? breakpoint : undefined,
      bypass: (bypass.retryOn429 || bypass.requestDelay > 0 || bypass.maxRps > 0) ? {
        ...defaultBypass,
        retryOn429: bypass.retryOn429,
        retryDelay: bypass.retryDelay,
        requestDelay: bypass.requestDelay,
        maxRps: bypass.maxRps,
      } : undefined,
      authorizedByUser: true,
      allowLocal,
    }
  }

  function estimatedRequests(): number {
    if (testType === 'load') return load.totalRequests ?? 0
    if (testType === 'rate-limit') return rateLimit.totalRequests
    if (testType === 'breakpoint') return breakpoint.targetRequestsPerSecond * breakpoint.burstDurationSeconds
    return 0
  }

  // ─── Single request ──────────────────────────────────────────────────────────

  async function runSingleRequest() {
    if (!url) { setPageError('Enter a target URL first.'); return }
    setPageError(null)
    setIsSingleLoading(true)
    updateRun('single',{singleResult:null,phase:'running',startedAt:Date.now(),requestMethod:request.method,error:null})

    try {
      const res = await fetch('/api/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, config: request, allowLocal }),
      })
      const data = await res.json()
      if (!res.ok) { updateRun('single',{error:data.error,phase:'config'}); return }
      updateRun('single',{singleResult:data,phase:'complete'})
    } catch (err: any) {
      updateRun('single',{error:err.message,phase:'config'})
    } finally {
      setIsSingleLoading(false)
    }
  }

  // ─── Prepare and confirm load test ──────────────────────────────────────────

  function handleRunClick() {
    if (!url) { setPageError('Enter a target URL first.'); return }
    if (testType === 'single') { runSingleRequest(); return }

    let parsed: URL
    try { parsed = new URL(url) } catch { setPageError('Invalid URL format.'); return }

    setPageError(null)
    const id = uuidv4()
    const config = buildConfig(id)
    setPendingConfig(config)
    setShowSafetyModal(true)
  }

  async function startLoadTest() {
    setShowSafetyModal(false)
    if (!pendingConfig) return
    const config = pendingConfig
    const id = config.id, type = config.type

    updateRun(type,{phase:'running',testId:id,metrics:null,report:null,status:'running',startedAt:Date.now(),requestMethod:config.request.method,error:null,terminalLogs:[]})

    try {
      const res = await fetch(`/api/tests/${id}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config }),
      })
      if (!res.ok) {
        const data = await res.json()
        updateRun(type,{error:data.error,phase:'config'})
        return
      }
    } catch (err: any) {
      updateRun(type,{error:err.message,phase:'config'})
      return
    }

    connectStream(id,type)
  }

  function connectStream(testId: string,type:TestType) {
    streams.current[type]?.close()
    // SSE stream for real-time metrics
    const es = new EventSource(`/api/tests/${testId}/stream`)
    streams.current[type] = es

    es.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data)
        if (msg.type === 'metrics') {
          setRuns(current=>{const previous=current[type]??emptyRun();return {...current,[type]:{...previous,metrics:msg.data,status:msg.status,terminalLogs:[...previous.terminalLogs,...(msg.logs??[])].slice(-5000)}}})
        } else if (msg.type === 'status') {
          setRuns(current=>{const previous=current[type]??emptyRun();return {...current,[type]:{...previous,status:msg.status,terminalLogs:[...previous.terminalLogs,...(msg.logs??[])].slice(-5000)}}})
        } else if (msg.type === 'report') {
          updateRun(type,{report:msg.data,phase:'complete',status:msg.data.status ?? 'completed'})
          es.close()
        } else if (msg.type === 'error') {
          updateRun(type,{error:msg.message,phase:'config'})
          es.close()
        }
      } catch { /* parse error ignored */ }
    }

    // EventSource reconnects after a transient disconnect. Only a report ends the run.
  }

  async function stopTest() {
    if (!testId) return
    await fetch(`/api/tests/${testId}/stop`, { method: 'POST' })
    updateRun(testType,{status:'stopping'})
  }

  async function pauseTest() {
    if (!testId) return
    await fetch(`/api/tests/${testId}/control`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'pause' }),
    })
    updateRun(testType,{status:'paused'})
  }

  async function resumeTest() {
    if (!testId) return
    await fetch(`/api/tests/${testId}/control`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'resume' }),
    })
    updateRun(testType,{status:'running'})
  }

  function reset() {
    if (run.phase === 'running') return
    streams.current[testType]?.close()
    setRuns(current=>({...current,[testType]:emptyRun()}))
    setPageError(null)
    setPendingConfig(null)
  }

  // Keep config, reset results only — for Retest
  function retest() {
    reset()
  }

  // Reset config + results + clear URL params
  function clearAll() {
    if (run.phase === 'running') return
    setUrl('')
    setName('')
    setTestType('single')
    setRequest(defaultRequest)
    setLoad(defaultLoad)
    setStress(defaultStress)
    setSpike(defaultSpike)
    setEndurance(defaultEndurance)
    setRateLimit(defaultRateLimit)
    setBreakpoint(defaultBreakpoint)
    setBypass(defaultBypass)
    setAllowLocal(false)
    reset()
  }

  function exportReport(fmt: 'json' | 'csv' | 'html') {
    if (!testId) return
    window.open(`/api/tests/${testId}/export?format=${fmt}`, '_blank')
  }

  // ─── Render ──────────────────────────────────────────────────────────────────

  const isRunning = phase === 'running'
  const isComplete = phase === 'complete'
  const configDisabled = false

  return (
    <div className="min-h-screen bg-[#08111f]">
      {/* Top bar */}
      <header className="sticky top-0 z-40 bg-[#08111f]/95 backdrop-blur border-b border-[#1a3352]">
        <div className="w-[92%] max-w-none mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-7 h-7 rounded-lg bg-blue-600 flex items-center justify-center shrink-0">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                <circle cx="7" cy="7" r="5" stroke="white" strokeWidth="1.5" />
                <path d="M4 7h6M7 4v6" stroke="white" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </div>
            <div>
              <h1 className="text-sm font-semibold text-slate-100">API &amp; Website Performance Tester</h1>
              <p className="text-[10px] text-slate-600">Generic local testing tool — test any authorized target</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <a href="/workloads" className="rounded-lg border border-blue-800 px-3 py-2 text-sm text-blue-300">Workload studio</a>
            {isRunning && (
              <div className="flex items-center gap-1.5">
                <span className="live-dot w-2 h-2 rounded-full bg-emerald-400 inline-block" />
                <span className="text-xs text-emerald-400 font-medium">LIVE</span>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="w-[92%] max-w-none mx-auto px-4 py-5 space-y-4">
        <nav aria-label="Test result tabs" className="flex flex-wrap gap-2 rounded-xl border border-[#1a3352] bg-[#0d1b2e] p-2">
          {(['single','load','stress','spike','breakpoint','endurance','rate-limit'] as TestType[]).map(type=>{
            const slot=runs[type]
            const label={single:'Single Request',load:'Load Test',stress:'Stress Test',spike:'Spike Test',breakpoint:'Breakpoint Burst',endurance:'Endurance / Soak','rate-limit':'Rate Limit',scenario:'Scenario',website:'Website'}[type]
            return <button key={type} type="button" aria-current={testType===type?'page':undefined} onClick={()=>{setTestType(type);setPageError(null)}}
              className={cn('rounded-lg border px-3 py-2 text-xs',testType===type?'border-blue-500 bg-blue-950 text-blue-200':'border-[#1a3352] text-slate-400 hover:text-white')}>
              {label}{slot?.phase==='running'?' · Live':slot?.phase==='complete'?' · Result':''}
            </button>
          })}
        </nav>
        {/* Error banner */}
        {(pageError||error) && (
          <div className="bg-red-950/40 border border-red-800/50 rounded-xl px-5 py-4 text-sm text-red-300 flex items-start gap-3">
            <span className="text-red-500 mt-0.5 shrink-0">⚠</span>
            <span className="flex-1">{pageError||error}</span>
            <button onClick={() => {setPageError(null);updateRun(testType,{error:null})}} className="text-red-600 hover:text-red-400 text-lg leading-none">×</button>
          </div>
        )}

        {/* ── Config sections ────────────────────────────────────────────────── */}
        <div className={cn('space-y-5', configDisabled && 'opacity-50 pointer-events-none select-none')}>
          <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-2xl p-6">
            <TargetSection url={url} name={name} onUrlChange={setUrl} onNameChange={setName} />
          </div>

          <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-2xl p-6">
            <RequestSection config={request} onChange={setRequest} />
          </div>

          <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-2xl p-6">
            <TestTypeSection selected={testType} onChange={setTestType} />
          </div>

          {testType !== 'single' && testType !== 'breakpoint' && (
            <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-2xl p-6">
              <LoadSection
                testType={testType}
                load={load} onLoad={setLoad}
                stress={stress} onStress={setStress}
                spike={spike} onSpike={setSpike}
                endurance={endurance} onEndurance={setEndurance}
                rateLimit={rateLimit} onRateLimit={setRateLimit}
              />
            </div>
          )}

          {testType === 'breakpoint' && (
            <div className="bg-[#0d1b2e] border border-rose-900/30 rounded-2xl p-6">
              <BreakpointSection
                config={breakpoint}
                targetUrl={url}
                allowLocal={allowLocal}
                onChange={setBreakpoint}
              />
            </div>
          )}

          {/* Request pacing and rate limit handling */}
          <div className="bg-[#0d1b2e] border border-orange-900/30 rounded-2xl p-6">
            <BypassSection bypass={bypass} onChange={setBypass} />
          </div>

          {/* Advanced */}
          <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-2xl overflow-hidden">
            <button
              onClick={() => setShowAdvanced(!showAdvanced)}
              className="w-full flex items-center justify-between px-6 py-3.5 hover:bg-[#111f35] transition-colors"
            >
              <span className="text-xs font-semibold uppercase tracking-widest text-slate-600">Advanced Options</span>
              {showAdvanced ? <ChevronUp size={13} className="text-slate-600" /> : <ChevronDown size={13} className="text-slate-600" />}
            </button>
            {showAdvanced && (
              <div className="px-6 pb-5 border-t border-[#1a3352] pt-4">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowLocal}
                    onChange={(e) => setAllowLocal(e.target.checked)}
                    className="w-4 h-4 rounded accent-blue-500 mt-0.5"
                  />
                  <div>
                    <p className="text-sm text-slate-300">Allow Local / Internal Testing</p>
                    <p className="text-xs text-slate-600 mt-0.5">Enable to test localhost, 127.x.x.x, 192.168.x.x, 10.x.x.x, and other private network addresses. Not needed for public URLs.</p>
                  </div>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* ── Action buttons ─────────────────────────────────────────────────── */}
        <div className="flex items-center gap-3 py-1 flex-wrap">
          {!isRunning && !isComplete && (
            <>
              <button
                onClick={handleRunClick}
                disabled={!url || (testType === 'single' && isSingleLoading)}
                className="flex items-center gap-2 px-7 py-3 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-sm font-semibold rounded-xl transition-all shadow-lg shadow-blue-900/30"
              >
                {testType === 'single' && isSingleLoading ? <Loader2 size={16} className="animate-spin" /> : <Play size={16} />}
                {testType === 'single' && isSingleLoading ? 'Running…' : testType === 'single' ? 'Send Request' : 'Run Test'}
              </button>
              {url && (
                <button
                  onClick={clearAll}
                  className="flex items-center gap-2 px-4 py-3 rounded-xl border border-[#1a3352] text-xs text-slate-500 hover:border-red-700 hover:text-red-400 transition-all"
                >
                  <Trash2 size={13} /> Clear
                </button>
              )}
            </>
          )}

          {isRunning && (
            <>
              {status === 'paused' ? (
                <button onClick={resumeTest} className="flex items-center gap-2 px-5 py-2.5 bg-emerald-700 hover:bg-emerald-600 text-white text-sm font-semibold rounded-xl transition-all">
                  <Play size={15} /> Resume
                </button>
              ) : (
                <button onClick={pauseTest} className="flex items-center gap-2 px-5 py-2.5 bg-[#162744] border border-[#1a3352] hover:bg-[#1a2d45] text-slate-300 text-sm font-semibold rounded-xl transition-all">
                  <Pause size={15} /> Pause
                </button>
              )}
              <button onClick={stopTest} className="flex items-center gap-2 px-5 py-2.5 bg-red-950/60 border border-red-900/50 hover:bg-red-950 text-red-300 text-sm font-semibold rounded-xl transition-all">
                <Square size={15} /> Stop Test
              </button>
            </>
          )}

          {isComplete && (
            <>
              <button onClick={retest} className="flex items-center gap-2 px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-xl transition-all">
                <RefreshCw size={15} /> Retest
              </button>
              <button onClick={clearAll} className="flex items-center gap-2 px-5 py-2.5 rounded-xl border border-[#1a3352] text-sm text-slate-400 hover:border-red-700 hover:text-red-400 transition-all">
                <Trash2 size={15} /> Clear
              </button>
              {testId && (
                <div className="flex gap-2 ml-2">
                  <span className="text-xs text-slate-600 self-center">Export:</span>
                  {(['json', 'csv', 'html'] as const).map(fmt => (
                    <button key={fmt} onClick={() => exportReport(fmt)}
                      className="px-3 py-2 text-xs rounded-lg border border-[#1a3352] text-slate-400 hover:border-blue-500 hover:text-blue-300 transition-all uppercase font-mono">
                      {fmt}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* ── 429 response notice ──────────────────────────────────────────── */}
        {isRunning && metrics && metrics.status429 > 0 && (
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-orange-950/40 border border-orange-700/40 text-sm">
            <span className="text-xl shrink-0">⚡</span>
            <div className="flex-1 min-w-0">
              <span className="text-orange-300 font-medium">{metrics.status429.toLocaleString()} HTTP 429 responses recorded</span>
              <span className="text-orange-500/70 ml-2 text-xs">The runner respects Retry-After before new requests.</span>
            </div>
          </div>
        )}

        {/* ── Live view: Terminal 50% | Stats 50% ──────────────────────────── */}
        {isRunning && (
          <div className="flex gap-4" style={{ height: 'calc(100vh - 200px)', minHeight: '580px' }}>
            {/* Left 50%: Terminal */}
            <div className="flex-1 min-w-0">
              <LiveTerminal logs={terminalLogs} method={run.requestMethod} />
            </div>

            {/* Right 50%: Metrics + Charts scrollable */}
            <div className="w-[50%] min-w-0 flex flex-col gap-3 overflow-y-auto">
              {metrics ? (
                <>
                  <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4 shrink-0">
                    <LiveMetrics metrics={metrics} status={status} elapsed={elapsed} />
                  </div>
                  {metrics.timeSeries.length >= 3 && (
                    <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4 shrink-0">
                      <h2 className="text-[10px] font-semibold uppercase tracking-widest text-slate-500 mb-3">Real-time Charts</h2>
                      <MetricCharts timeSeries={metrics.timeSeries} windows={metrics.accounting?.windows} />
                    </div>
                  )}
                </>
              ) : (
                <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4 flex-1 flex items-center justify-center">
                  <span className="text-slate-600 text-sm">Waiting for first results…</span>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Single request result ─────────────────────────────────────────── */}
        {isComplete && testType === 'single' && singleResult && (
          <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-2xl p-6">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Result</h2>
            <SingleRequestResultView result={singleResult} />
          </div>
        )}

        {/* ── Final test report: Terminal 50% | Report 50% ─────────────────── */}
        {isComplete && testType !== 'single' && report && (
          <div className="flex gap-4" style={{ minHeight: '520px' }}>
            {terminalLogs.length > 0 && (
              <div className="flex-1 min-w-0" style={{ height: 'calc(100vh - 200px)', minHeight: '520px' }}>
                <LiveTerminal logs={terminalLogs} method={run.requestMethod} />
              </div>
            )}
            <div className={`min-w-0 overflow-y-auto ${terminalLogs.length > 0 ? 'w-[50%]' : 'w-full'}`}>
              <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-5">
                <TestReportView report={report} onExport={exportReport} />
              </div>
            </div>
          </div>
        )}

        {/* Fallback: show metrics if report not yet loaded */}
        {isComplete && testType !== 'single' && !report && metrics && (
          <div className="bg-[#0d1b2e] border border-[#1a3352] rounded-xl p-4">
            <h2 className="text-xs font-semibold uppercase tracking-widest text-slate-500 mb-4">Test Completed — Metrics</h2>
            <LiveMetrics metrics={metrics} status={status} elapsed={elapsed} />
            {metrics.timeSeries.length >= 2 && (
              <div className="mt-5">
                <MetricCharts timeSeries={metrics.timeSeries} windows={metrics.accounting?.windows} />
              </div>
            )}
          </div>
        )}

        <div className="pb-12" />
      </main>

      {/* Modals */}
      {showSafetyModal && pendingConfig && (
        <SafetyModal
          config={pendingConfig}
          estimatedRequests={estimatedRequests()}
          onConfirm={startLoadTest}
          onCancel={() => { setShowSafetyModal(false); setPendingConfig(null) }}
        />
      )}
    </div>
  )
}
