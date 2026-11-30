import { checkUrlSafety } from '../safety'
import type { Assertion, Extractor, HttpMethod, TestConfig } from '../types'

export type Profile = 'steady' | 'ramp' | 'stepped' | 'spike' | 'endurance'
export type Unit = 'requests' | 'arrivals' | 'sessions'
export interface Step {
  id: string
  method: HttpMethod
  url: string
  headers: Record<string, string>
  body?: string
  extractors: Pick<Extractor, 'variableName' | 'source' | 'expression'>[]
  assertions: Pick<Assertion, 'type' | 'expected'>[]
  delayMs: number
}
export interface Journey { name: string; weight: number; onFailure: 'stop' | 'continue'; steps: Step[] }
export interface Budget { workers: number; inFlight: number; cpuPercent: number; memoryMiB: number }
export const budgets: Record<string, Budget> = {
  conservative: { workers: 1, inFlight: 2, cpuPercent: 40, memoryMiB: 768 },
  balanced: { workers: 2, inFlight: 8, cpuPercent: 75, memoryMiB: 1536 },
}
export interface BrowserAction { action: 'goto' | 'fill' | 'click' | 'text'; selector?: string; value?: string }
export interface Workload {
  version: 2
  name: string
  origin: string
  traffic: { unit: Unit; profile: Profile; rate: number; durationSeconds: number; count: number; sessions: number }
  budget: Budget
  journeys: Journey[]
  browser: BrowserAction[]
  thresholds: { maxErrorPercent: number; maxP95Ms: number; maxMissed: number }
}

function number(value: unknown, min: number, max: number, field: string, integer = true) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(field + ' must be between ' + min + ' and ' + max)
  }
  return value
}
function list(value: unknown, min: number, max: number, field: string): any[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error('Invalid ' + field)
  return value
}
function string(value: unknown, field: string, max = 512): string {
  if (typeof value !== 'string' || !value || value.length > max) throw new Error('Invalid ' + field)
  return value
}
function choice<T extends string>(value: unknown, choices: readonly T[], field: string): T {
  if (!choices.includes(value as T)) throw new Error('Invalid ' + field)
  return value as T
}
function ident(value: unknown) {
  const id = string(value, 'identifier', 64)
  if (!/^[a-zA-Z][a-zA-Z0-9 _-]*$/.test(id) || ['constructor', 'prototype', '__proto__'].includes(id)) throw new Error('Invalid identifier')
  return id
}
export function localPath(value: unknown) {
  const path = string(value, 'step URL', 2048)
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f]/.test(path)) throw new Error('Use a path on the configured origin')
  return path
}
const sensitive = /authorization|cookie|token|password|secret|key|credential/i
const envRef = /^\{\{env\.(PERF_SECRET_[A-Z0-9_]+)\}\}$/
function step(raw: any): Step {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(raw.headers ?? {})) {
    if (!/^[\w-]+$/.test(name) || /^(?:host|connection|content-length|transfer-encoding|cookie|forwarded|x-forwarded-.*|x-real-ip)$/i.test(name)) throw new Error('Unsupported request header')
    const v = string(value, 'header value', 2048)
    if (sensitive.test(name) && !envRef.test(v)) throw new Error('Credential headers require {{env.PERF_SECRET_NAME}}')
    headers[name] = v
  }
  const url = localPath(raw.url)
  for (const key of new URL(url, 'http://localhost').searchParams.keys()) {
    if (sensitive.test(key)) throw new Error('Use environment-backed headers for credentials')
  }
  return {
    id: ident(raw.id), method: choice(raw.method ?? 'GET', ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'] as const, 'HTTP method'),
    url, headers, body: raw.body == null ? undefined : string(raw.body, 'body', 16384),
    assertions: list(raw.assertions ?? [], 0, 16, 'assertions').map(a => ({
      type: choice(a.type, ['status','body_contains','response_time','header_exists'] as const, 'assertion'),
      expected: typeof a.expected === 'number' ? number(a.expected, 0, 60000, 'expected') : string(a.expected, 'expected'),
    })),
    extractors: list(raw.extractors ?? [], 0, 16, 'extractors').map(e => ({
      variableName: ident(e.variableName), source: choice(e.source, ['body_json','header','status'] as const, 'extractor'),
      expression: e.source === 'status' ? '' : string(e.expression, 'extractor expression'),
    })),
    delayMs: number(raw.delayMs ?? 0, 0, 10000, 'think time'),
  }
}
function legacy(c: TestConfig) {
  if (!['load','single'].includes(c.type)) throw new Error('Import a v2 workload or a single/basic load configuration')
  const url = new URL(c.target)
  if (url.username || url.password) throw new Error('Remove URL credentials before importing')
  if (c.request.auth?.type && c.request.auth.type !== 'none' || Object.keys(c.request.cookies ?? {}).length) throw new Error('Replace inline legacy credentials with environment references before importing')
  for (const [k,v] of Object.entries(c.request.queryParams ?? {})) url.searchParams.set(k,v)
  return { version: 2, name: c.name || 'Imported workload', origin: url.origin,
    traffic: { unit: 'requests', count: c.type === 'single' ? 1 : c.load?.totalRequests,
      durationSeconds: c.load?.duration ?? 60, rate: c.load?.requestsPerSecond ?? 5 },
    budget: { ...budgets.conservative, inFlight: c.load?.concurrency ?? 1 },
    journeys: [{ name: 'Request', steps: [{ id: 'request', method: c.request.method, url: url.pathname + url.search,
      headers: { ...(c.request.contentType && c.request.contentType !== 'none' ? { 'Content-Type': c.request.contentType } : {}), ...c.request.headers }, body: c.request.body }] }] }
}
export function parseWorkload(input: any): Workload {
  if (input?.type && input?.target && input.version == null) input = legacy(input)
  if (input?.version !== 2) throw new Error('Expected workload version 2')
  const url = new URL(string(input.origin, 'origin'))
  if (url.origin !== input.origin || !checkUrlSafety(url.href, true).safe) throw new Error('Use an HTTP(S) origin without credentials, path or query')
  const b = typeof input.budget === 'string' ? budgets[input.budget] : input.budget ?? budgets.conservative
  if (!b) throw new Error('Unknown machine budget')
  const t = input.traffic ?? {}, thresholds = input.thresholds ?? {}
  const journeys: Journey[] = list(input.journeys, 1, 16, 'journeys').map(j => ({
    name: ident(j.name), weight: number(j.weight ?? 1, 1, 100, 'weight'),
    onFailure: choice(j.onFailure ?? 'stop', ['stop','continue'] as const, 'failure policy'),
    steps: list(j.steps, 1, 32, 'journey steps').map(step),
  }))
  if (new Set(journeys.map(j=>j.name)).size !== journeys.length || journeys.some(j=>new Set(j.steps.map(s=>s.id)).size !== j.steps.length)) throw new Error('Journey names and step identifiers must be unique in their scope')
  const unit = choice(t.unit ?? 'requests', ['requests','arrivals','sessions'] as const, 'traffic unit')
  if (unit === 'requests' && journeys.some(j => j.steps.length !== 1)) throw new Error('Use arrivals or sessions for multi-step journeys')
  return { version: 2, name: string(input.name, 'workload name', 100), origin: url.origin,
    traffic: { unit, profile: choice(t.profile ?? 'steady', ['steady','ramp','stepped','spike','endurance'] as const, 'profile'),
      rate: number(t.rate ?? 5, 1, 50, 'rate'), durationSeconds: number(t.durationSeconds ?? 10, 0.1, 3600, 'duration', false),
      count: number(t.count ?? 10000, 1, 10000, 'count'), sessions: number(t.sessions ?? 1, 1, 32, 'sessions') },
    budget: { workers: number(b.workers,1,4,'workers'), inFlight: number(b.inFlight,1,32,'in-flight ceiling'),
      cpuPercent: number(b.cpuPercent,0.001,100,'CPU threshold',false), memoryMiB: number(b.memoryMiB,1,65536,'memory threshold') },
    journeys, thresholds: { maxErrorPercent: number(thresholds.maxErrorPercent ?? 0,0,100,'error threshold',false),
      maxP95Ms: number(thresholds.maxP95Ms ?? 5000,1,60000,'p95 threshold'), maxMissed: number(thresholds.maxMissed ?? 0,0,10000,'miss threshold') },
    browser: list(input.browser ?? [],0,32,'browser steps').map(a => {
      const action = choice(a.action,['goto','fill','click','text'] as const,'browser action')
      return { action, selector: action === 'goto' ? undefined : string(a.selector,'selector'),
        value: action === 'goto' ? localPath(a.value) : action === 'click' ? undefined : string(a.value,'action value') }
    }),
  }
}

export function rateAt(w: Workload, fraction: number) {
  const scales = { steady: 1, endurance: 1, ramp: Math.max(0.1, fraction), stepped: fraction < 0.5 ? 0.5 : 1, spike: fraction >= 0.35 && fraction < 0.65 ? 1 : 0.25 }
  return Math.max(1, w.traffic.rate * scales[w.traffic.profile])
}
