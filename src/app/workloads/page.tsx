'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { budgets, parseWorkload, type Workload } from '../../lib/v2/workload'
import { resultCsv, resultHtml, type Result } from '../../lib/v2/result'
import WorkloadResult from '../../components/WorkloadResult'
import TestReportView from '../../components/TestReportView'
import type { TestReport } from '../../lib/types'
import example from '../../../examples/checkout.workload.json'

const fmt = (v:unknown)=>JSON.stringify(v,null,2)
const inputStyle = 'w-full rounded border border-slate-700 bg-slate-900 p-2 text-slate-100'
const button = 'rounded border border-slate-600 px-3 py-2 text-sm hover:border-blue-400 disabled:opacity-40'
function download(name:string, data:string, mime:string) {
  const url=URL.createObjectURL(new Blob([data],{type:mime}))
  const a=document.createElement('a'); a.href=url; a.download=name; a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
type Entry = Pick<Result,'id'|'name'|'createdAt'|'status'|'passed'>
async function api(query='', body?:unknown) {
  const res = await fetch('/api/workloads'+query, body ? { method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body) } : {cache:'no-store'})
  const data=await res.json()
  if (!res.ok) throw new Error(data.error ?? 'Request failed')
  return data
}

export default function Workloads() {
  const [source,setSource]=useState(fmt(example))
  const [id,setId]=useState(''), [r,setReport]=useState<Result|null>(null), [legacy,setLegacy]=useState<TestReport|null>(null)
  const [baseline,setBaseline]=useState<Result|null>(null), [history,setHistory]=useState<Entry[]>([])
  const [activeRuns,setActiveRuns]=useState<string[]>([])
  const [error,setError]=useState(''), [starting,setStarting]=useState(false)
  let parsed: Workload | null=null, parseError=''
  try { parsed=parseWorkload(JSON.parse(source)) } catch(e) { parseError=(e as Error).message }
  const busy=starting
  function edit(path:string,key:string,value:unknown) {
    if (!parsed) return
    const copy=JSON.parse(JSON.stringify(parsed))
    if (path) copy[path][key]=value
    else copy[key]=value
    setSource(fmt(copy))
  }
  useEffect(()=>{
    let active=true
    api().then(data=>{ if(active){setHistory(data.history);setActiveRuns(data.active)} }).catch(e=>setError(e.message))
    const timer=setInterval(()=>{api().then(data=>{if(active){setHistory(data.history);setActiveRuns(data.active)}}).catch(()=>{})},1000)
    return ()=>{active=false;clearInterval(timer)}
  },[])
  useEffect(()=>{
    if(!id) return
    let active=true, timer:ReturnType<typeof setTimeout>
    const poll=async()=>{
      try {
        const data=await api('?id='+encodeURIComponent(id))
        if(!active)return
        setReport(data);setLegacy(null);setError('')
        if(data.finishedAt==null) timer=setTimeout(poll,350)
        else { const list=await api(); if(active){setHistory(list.history);setActiveRuns(list.active)} }
      } catch(e) { if(active){setError((e as Error).message);timer=setTimeout(poll,1500)} }
    }
    void poll()
    return ()=>{active=false;clearTimeout(timer)}
  },[id])
  async function start() {
    setStarting(true);setError('')
    try {
      const {id}=await api('',{action:'start',workload:parsed});setReport(null);setLegacy(null);setId(id)
      setActiveRuns(current=>[...current,id])
    } catch(e){setError((e as Error).message)} finally {setStarting(false)}
  }
  async function loadFile(file?:File, asBaseline=false) {
    if (!file) return
    try {
      if(file.size>16*1024*1024)throw Error('File exceeds 16 MiB')
      const value=JSON.parse(await file.text())
      if(value.version===2 && typeof value.signature==='string' && value.finishedAt!=null && Array.isArray(value.samples) && value.journeys && Array.isArray(value.checks)){
        if(asBaseline)setBaseline(value)
        else {setId('');setLegacy(null);setReport(value)}
      } else if(asBaseline) throw Error('Select a completed v2 report')
      else if(value.testType && value.config && typeof value.metrics?.totalRequests==='number' && Array.isArray(value.timeSeries)) {
        setId('');setReport(null);setLegacy(value)
      } else setSource(fmt(parseWorkload(value)))
      setError('')
    }catch(e){setError((e as Error).message)}
  }
  return <main className="mx-auto max-w-6xl space-y-5 px-5 py-8 text-sm text-slate-200">
    <header className="flex items-center justify-between"><h1 className="text-2xl font-semibold">Workload studio</h1><Link href="/" className="text-blue-300">Classic tests</Link></header>
    <section className="space-y-4 rounded-xl border border-slate-700 bg-[#0d1b2e] p-5">
      <div className="flex flex-wrap gap-2"><label className={button}>Open workload or report <input aria-label="Open workload or report" type="file" accept=".json" disabled={busy} className="hidden" onChange={e=>void loadFile(e.target.files?.[0])}/></label>
        <button className={button} disabled={!parsed} onClick={()=>download('workload.json',fmt(parsed),'application/json')}>Save workload</button></div>
      {parsed && <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-3">
        <label>Environment origin<input className={inputStyle} defaultValue={parsed.origin} key={parsed.origin} onBlur={e=>edit('','origin',e.target.value)}/></label>
        <label>Traffic unit<select className={inputStyle} value={parsed.traffic.unit} onChange={e=>edit('traffic','unit',e.target.value)}>{['requests','arrivals','sessions'].map(s=><option key={s}>{s}</option>)}</select></label>
        <label>Profile<select className={inputStyle} value={parsed.traffic.profile} onChange={e=>edit('traffic','profile',e.target.value)}>{['steady','ramp','stepped','spike','endurance'].map(s=><option key={s}>{s}</option>)}</select></label>
        {Object.entries({rate:'Peak scheduled units/s',durationSeconds:'Duration (seconds)',count:'Maximum scheduled units',sessions:'Session ceiling'}).map(([key,label])=><label key={key}>{label}<input className={inputStyle} type="number" defaultValue={parsed!.traffic[key as 'rate']} key={parsed!.traffic[key as 'rate']} onBlur={e=>edit('traffic',key,Number(e.target.value))}/></label>)}
        <label>Machine budget<select className={inputStyle} value={Object.keys(budgets).find(k=>fmt(budgets[k])===fmt(parsed!.budget)) ?? 'custom'} onChange={e=>{if(budgets[e.target.value]) edit('','budget',budgets[e.target.value])}}>
          <option value="custom">Custom</option><option value="conservative">Conservative</option><option value="balanced">Balanced</option></select></label>
        {Object.entries({workers:'HTTP workers',inFlight:'Maximum in flight',cpuPercent:'CPU threshold (%)',memoryMiB:'RSS threshold (MiB)'}).map(([key,label])=><label key={key}>{label}<input className={inputStyle} type="number" defaultValue={parsed!.budget[key as 'workers']} key={parsed!.budget[key as 'workers']} onBlur={e=>edit('budget',key,Number(e.target.value))}/></label>)}
      </fieldset>}
      <details open={!parsed || undefined}><summary className="cursor-pointer text-blue-300">Edit journeys, assertions and workload JSON</summary>
        <textarea aria-label="Workload JSON" className={inputStyle+' mt-3 h-80 font-mono text-xs'} value={source} disabled={busy} onChange={e=>setSource(e.target.value)}/></details>
      {parsed && <p>{parsed.journeys.map(j=>j.name+' × '+j.weight).join(' · ')}. Schedule up to {parsed.traffic.count} {parsed.traffic.unit} over {parsed.traffic.durationSeconds}s. Browser checks use one separate context.</p>}
      {(parseError||error)&&<p role="alert" className="text-amber-300">{error||parseError}</p>}
      <p>Run up to four workloads together. Combined ceiling: 4 workers, 32 in-flight HTTP attempts, 50 scheduled units/s and one browser. Each run keeps its own report. The rate ceiling is a scheduler limit, not a promise of delivered load.</p>
      <div className="flex flex-wrap gap-2"><button className={button+' bg-blue-800'} disabled={busy||!parsed} onClick={start}>Run workload</button>
      {id && r?.finishedAt==null && ['pause','resume','stop'].map(action=><button key={action} className={button} onClick={()=>api('',{action,id}).catch(e=>setError(e.message))}>{action}</button>)}</div>
    </section>
    <div className="flex flex-wrap items-end gap-3">
      <label>Active runs<select className={inputStyle} value={activeRuns.includes(id)?id:''} onChange={e=>setId(e.target.value)}><option value="">Select a run</option>
        {activeRuns.map(runId=><option key={runId} value={runId}>{runId}</option>)}</select></label>
      <label>Run history<select className={inputStyle} disabled={busy} value={history.some(h=>h.id===id)?id:''} onChange={e=>setId(e.target.value)}><option value="">Select a report</option>
        {history.map(h=><option key={h.id} value={h.id}>{h.name} · {new Date(h.createdAt).toLocaleString()}</option>)}</select></label>
      <label>Baseline<select className={inputStyle} value={baseline?.id??''} onChange={e=>{if(!e.target.value)setBaseline(null);else api('?id='+e.target.value).then(setBaseline).catch(e=>setError(e.message))}}>
      <option value="">Select a baseline</option>{history.map(h=><option key={h.id} value={h.id}>{h.name} · {new Date(h.createdAt).toLocaleString()}</option>)}</select></label>
      <label className={button}>Open baseline file<input aria-label="Open baseline" type="file" accept=".json" className="hidden" onChange={e=>void loadFile(e.target.files?.[0],true)}/></label>
    </div>
    {legacy && <TestReportView report={legacy}/>}
    {r && <><WorkloadResult result={r} baseline={baseline}/>{r.finishedAt!=null && <div className="flex gap-2">{['json','csv','html'].map(format=><button key={format} className={button}
      onClick={()=>download('report-'+r.id+'.'+format,format==='json'?fmt(r):format==='csv'?resultCsv(r):resultHtml(r),format==='json'?'application/json':'text/'+format)}>{format.toUpperCase()}</button>)}</div>}</>}
  </main>
}
