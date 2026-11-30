import { createHash, randomUUID } from 'crypto'
import os from 'os'
import path from 'path'
import { Worker } from 'worker_threads'
import { setTimeout as sleep } from 'timers/promises'
import { checkUrlSafety } from '../safety'
import { calculatePercentile } from '../metrics'
import { runBrowser } from './browser'
import { parseWorkload, rateAt } from './workload'
import type { Workload, Journey, Step } from './workload'
import type { Result, StepStats } from './result'

const clock = () => performance.timeOrigin + performance.now()
interface Outcome { startedAt: number | null; completedAt: number; status: number; assertionFailures: number; failedExtraction: boolean; retryAfter: number }

export function permittedOrigin(origin: string) {
  const url = new URL(origin)
  if (!checkUrlSafety(url.href,true).safe) throw new Error('Target is outside the permitted environment')
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  if (!local && !(process.env.PERF_TEST_ORIGINS ?? '').split(',').map(s=>s.trim()).includes(url.origin)) {
    throw new Error('Add the staging origin to PERF_TEST_ORIGINS on the local runner')
  }
}

class Lane {
  worker: Worker
  ready: Promise<void>
  pending = new Map<string, { start: () => void; resolve: (v: Outcome) => void; reject: (e: Error) => void }>()
  constructor(origin: string, failed: () => void) {
    this.worker = new Worker(path.join(process.cwd(),'src','workers','journey-worker.cjs'), { workerData: { origin } })
    this.ready = new Promise((resolve,reject) => {
      this.worker.on('message', msg => {
        if (msg.ready) { resolve(); return }
        const work = this.pending.get(msg.id)
        if (!work) return
        if (msg.result) { this.pending.delete(msg.id); work.resolve(msg.result) }
        else work.start()
      })
      const failure = () => {
        const error = new Error('HTTP worker exited before finalization')
        reject(error)
        for (const p of this.pending.values()) p.reject(error)
        this.pending.clear()
        failed()
      }
      this.worker.on('error', failure)
      this.worker.on('exit', code => { if (code) failure() })
    })
  }
  dispatch(session: string, iteration: number, step: Step, start: () => void): Promise<Outcome> {
    const id = randomUUID()
    return new Promise((resolve,reject) => {
      this.pending.set(id,{ start, resolve, reject })
      this.worker.postMessage({ id,session,iteration,step })
    })
  }
}
function newStats(): StepStats {
  return { starts:0, responses:0, httpFailures:0, transportFailures:0, assertionFailures:0, extractionFailures:0,
    setupFailures:0, p50:null, p95:null, p99:null }
}

export class LocalRun {
  readonly config: Workload
  readonly result: Result
  readonly done: Promise<Result>
  private abort = new AbortController()
  private active = new Map<number, Promise<void>>()
  private lanes: Lane[] = []
  private laneBusy = 0
  private inFlight = 0
  private nextHttp = 0
  private cooldown = 0
  private limited: string | null = null
  private previousBreach = false
  private disposing = false
  private failed = false
  private latencies = new Map<StepStats,number[]>()
  private allLatencies: number[] = []
  private previousCpu = process.cpuUsage()
  private sampleTime = performance.now()
  private iteration = 0
  private sessionIds = new Set<number>()
  private credits: number[]
  private sessionGroups = new Map<number, Journey>()
  constructor(input: unknown) {
    const w = this.config = parseWorkload(input)
    permittedOrigin(w.origin)
    this.credits = w.journeys.map(()=>0)
    this.result = {
      version:2,id:randomUUID(),name:w.name,origin:w.origin,signature:createHash('sha256').update(JSON.stringify({ ...w,name:undefined,thresholds:undefined })).digest('hex'),
      traffic:w.traffic,budget:w.budget,thresholds:w.thresholds,status:'starting',createdAt:clock(),windowStart:null,windowEnd:null,finishedAt:null,
      scheduled:0,admitted:0,missed:0,missReasons:{},starts:0,httpResponses:0,successes:0,httpFailures:0,transportFailures:0,unresolved:0,
      failedOutcomes:0,assertionFailures:0,setupFailures:0,drainCompletions:0,peakInFlight:0,peakSessions:0,sessionsCreated:0,p95:null,
      journeys:Object.fromEntries(w.journeys.map(j=>[j.name,{ started:0,passed:0,failed:0,interrupted:0,steps:Object.fromEntries(j.steps.map(s=>[s.id,newStats()])) }])),
      samples:[],browser:null,browserRequested:!!w.browser.length,passed:null,checks:[],terminalReason:null,availableCPUs:os.availableParallelism(),
    }
    this.done = this.run()
  }
  control(action: 'pause'|'resume'|'stop') {
    const r = this.result
    if (r.finishedAt != null) return false
    if (action === 'pause' && r.status === 'running') r.status = 'paused'
    else if (action === 'resume' && r.status === 'paused') r.status = 'running'
    else if (action === 'stop') {
      r.status = 'stopping'
      r.terminalReason ??= 'Stopped by operator'
      if (r.windowEnd != null) r.windowEnd = Math.min(clock(),r.windowEnd)
      this.abort.abort()
    } else return false
    return true
  }
  private sample() {
    const r = this.result, ts = performance.now(), cpu = process.cpuUsage()
    const used = cpu.user + cpu.system - this.previousCpu.user - this.previousCpu.system
    const cpuPercent = 100 * used / (Math.max(1,ts - this.sampleTime) * 1000 * r.availableCPUs)
    const memoryMiB = process.memoryUsage.rss() / 1048576
    const breach = memoryMiB > r.budget.memoryMiB ? 'memory' : cpuPercent > r.budget.cpuPercent ? 'cpu' : null
    this.limited = this.previousBreach ? breach : null
    this.previousBreach = !!breach
    this.sampleTime = ts
    this.previousCpu = cpu
    const sample = { at:clock(),cpuPercent,memoryMiB,inFlight:this.inFlight,activeJourneys:this.active.size,starts:r.starts,
      outcomes:r.httpResponses+r.transportFailures,successes:r.successes,missed:r.missed,limited:this.limited }
    // Preserve one sample per second plus the latest live sample.
    const last = r.samples.at(-1)
    if (last && Math.floor(last.at/1000) === Math.floor(sample.at/1000)) r.samples[r.samples.length-1] = sample
    else r.samples.push(sample)
    for (const [stats, times] of this.latencies) {
      if (times.length) {
        const sorted = [...times].sort((a,b)=>a-b)
        stats.p50 = calculatePercentile(sorted,50); stats.p95 = calculatePercentile(sorted,95); stats.p99 = calculatePercentile(sorted,99)
      }
    }
  }
  private group() {
    const groups = this.config.journeys
    groups.forEach((j,i)=>{ this.credits[i]+=j.weight })
    const i = this.credits.indexOf(Math.max(...this.credits))
    this.credits[i] -= groups.reduce((n,j)=>n+j.weight,0)
    return groups[i]
  }
  private async journey(slot: number, session: string, j: Journey, iteration: number) {
    const r = this.result, g = r.journeys[j.name], lane = this.lanes[slot % this.lanes.length]
    let failed = false
    g.started++
    try {
      for (const step of j.steps) {
        while (!this.abort.signal.aborted && clock() < r.windowEnd! &&
          (r.status === 'paused' || this.limited || clock() < this.cooldown || this.laneBusy >= r.budget.inFlight || clock() < this.nextHttp)) await sleep(5)
        if (this.abort.signal.aborted || clock() >= r.windowEnd!) { g.interrupted++; return }
        this.laneBusy++
        this.nextHttp = clock() + 20 // Maximum 50 HTTP dispatches/s across every local lane.
        const stats = g.steps[step.id]
        let o: Outcome
        try {
          o = await lane.dispatch(session,iteration,step,()=>{
            stats.starts++; r.starts++; this.inFlight++; r.unresolved++
            r.peakInFlight = Math.max(r.peakInFlight,this.inFlight)
          })
        } finally { this.laneBusy-- }
        if (o.startedAt != null) {
          this.inFlight--; r.unresolved--
          const ms = o.completedAt - o.startedAt
          const times = this.latencies.get(stats) ?? []
          times.push(ms); this.latencies.set(stats,times); this.allLatencies.push(ms)
          if (o.completedAt >= r.windowEnd!) r.drainCompletions++
          if (o.status) { stats.responses++; r.httpResponses++ }
          else { stats.transportFailures++; r.transportFailures++ }
          if (o.status >= 400) { stats.httpFailures++; r.httpFailures++ }
          if (o.status >= 200 && o.status < 400) r.successes++
        } else { stats.setupFailures++; r.setupFailures++ }
        if (o.retryAfter) this.cooldown = Math.max(this.cooldown,clock()+o.retryAfter)
        stats.assertionFailures += o.assertionFailures; r.assertionFailures += o.assertionFailures
        if (o.failedExtraction) stats.extractionFailures++
        if (!o.status || o.status >= 400 || o.assertionFailures || o.failedExtraction) {
          failed = true; r.failedOutcomes++
          if (j.onFailure === 'stop') break
        }
        const until = Math.min(r.windowEnd!,clock()+step.delayMs)
        while (!this.abort.signal.aborted && clock()<until) await sleep(Math.min(25,until-clock()))
      }
      if (failed) g.failed++; else g.passed++
    } finally {
      if (this.config.traffic.unit !== 'sessions') lane.worker.postMessage({ release: session })
    }
  }
  private miss(reason: string) {
    this.result.missed++
    this.result.missReasons[reason] = (this.result.missReasons[reason] ?? 0) + 1
  }
  private async run(): Promise<Result> {
    const w = this.config, r = this.result
    let timer: ReturnType<typeof setInterval> | undefined
    let browserTask: Promise<void> | undefined
    const workerFailed = () => {
      if (this.disposing || this.failed) return
      this.failed = true; r.terminalReason = 'HTTP worker failure'; this.control('stop')
    }
    try {
      for (let i=0;i<w.budget.workers;i++) this.lanes.push(new Lane(w.origin, workerFailed))
      await Promise.all(this.lanes.map(l=>l.ready))
      if (!this.abort.signal.aborted) r.status = 'running'
      const start = r.windowStart = clock()
      const duration = w.traffic.durationSeconds*1000
      r.windowEnd = start + duration
      timer = setInterval(()=>this.sample(),100)
      if (w.browser.length && !this.abort.signal.aborted) {
        browserTask = runBrowser(w.origin,w.browser,this.abort.signal,async()=>{
          while (r.status === 'paused' && !this.abort.signal.aborted) await sleep(25)
        }).then(v=>{ r.browser=v },()=>{ r.browser={ status:'failed',steps:[],pageErrors:1,requests:0,navigationMs:null } })
      }
      let due = start
      while (!this.abort.signal.aborted && due < r.windowEnd && r.scheduled < w.traffic.count) {
        const now = clock()
        if (now < due) { await sleep(Math.min(20,due-now)); continue }
        const interval = 1000/rateAt(w,(due-start)/duration)
        due += interval
        r.scheduled++
        const capacity = w.traffic.unit === 'requests' ? w.budget.inFlight : w.traffic.sessions
        let reason = now >= r.windowEnd || now >= due ? 'late scheduler' : null
        reason ??= r.status === 'paused' ? 'operator pause' : this.limited
        reason ??= now < this.cooldown ? 'rate limited' : this.active.size >= capacity ? 'concurrency ceiling' : null
        if (reason) { this.miss(reason); continue }
        let slot=0
        while (this.active.has(slot)) slot++
        const persistent = w.traffic.unit === 'sessions'
        const session = persistent ? 'user-'+slot : 'arrival-'+r.scheduled
        if (!persistent || !this.sessionIds.has(slot)) r.sessionsCreated++
        this.sessionIds.add(slot)
        let j = persistent ? this.sessionGroups.get(slot) : undefined
        if (!j) { j=this.group(); if (persistent) this.sessionGroups.set(slot,j) }
        r.admitted++
        const task = this.journey(slot,session,j,++this.iteration).catch(workerFailed).finally(()=>{ this.active.delete(slot) })
        this.active.set(slot,task)
        r.peakSessions = Math.max(r.peakSessions,this.active.size)
      }
      // A count-limited journey may still have steps to execute inside its time budget.
      await Promise.all(this.active.values())
      r.windowEnd = Math.min(r.windowEnd, clock())
      await browserTask
    } catch { workerFailed() } finally {
      this.disposing = true
      clearInterval(timer)
      await Promise.allSettled(this.lanes.map(l=>l.worker.terminate()))
      this.sample()
      r.finishedAt=clock()
      r.status=this.failed ? 'failed' : this.abort.signal.aborted ? 'stopped' : 'completed'
      r.p95=this.allLatencies.length ? calculatePercentile(this.allLatencies.sort((a,b)=>a-b),95) : null
      const outcomes = r.httpResponses + r.transportFailures + r.setupFailures
      r.checks = [
        { name:'Run completed with complete accounting',passed:r.status==='completed' && r.unresolved===0 && r.starts===r.httpResponses+r.transportFailures && r.scheduled===r.admitted+r.missed },
        { name:'Failed outcome percentage',passed:outcomes>0 && r.failedOutcomes*100/outcomes<=w.thresholds.maxErrorPercent },
        { name:'p95 latency',passed:r.p95!=null && r.p95<=w.thresholds.maxP95Ms },
        { name:'Missed starts',passed:r.missed<=w.thresholds.maxMissed },
        { name:'Journeys finished',passed:Object.values(r.journeys).every(j=>j.interrupted===0 && j.started===j.passed+j.failed) },
      ]
      if (w.browser.length) r.checks.push({ name:'Browser journey',passed:r.browser?.status==='passed' })
      r.passed=r.checks.every(c=>c.passed)
    }
    return r
  }
}
