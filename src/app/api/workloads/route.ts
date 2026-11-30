import { NextRequest, NextResponse } from 'next/server'
import { LocalRun } from '@/lib/v2/runner'
import { listResults, readResult, saveResult } from '@/lib/v2/history'
import { resultCsv, resultHtml } from '@/lib/v2/result'

export const dynamic = 'force-dynamic'
declare global { var __workloadRuns: Map<string, LocalRun> | undefined }
const runs = globalThis.__workloadRuns ??= new Map<string, LocalRun>()

export async function GET(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get('id')
    if (!id) return NextResponse.json({ history: await listResults(), active: [...runs.values()].filter(x=>!x.result.finishedAt).map(x=>x.result.id) })
    const result = runs.get(id)?.result ?? await readResult(id)
    if (!result) return NextResponse.json({error:'Run not found'},{status:404})
    const format = req.nextUrl.searchParams.get('format')
    if (!format) return NextResponse.json(result)
    if (!['csv','html','json'].includes(format)) return NextResponse.json({error:'Unknown format'},{status:400})
    const body = format==='csv' ? resultCsv(result) : format==='html' ? resultHtml(result) : JSON.stringify(result,null,2)
    return new Response(body,{headers:{'Content-Type':format==='csv'?'text/csv':format==='html'?'text/html':'application/json',
      'Content-Disposition':'attachment; filename="report-'+result.id+'.'+format+'"' }})
  } catch { return NextResponse.json({error:'Could not read local results'},{status:400}) }
}

export async function POST(req: NextRequest) {
  try {
    if (req.headers.get('origin') && new URL(req.headers.get('origin')!).host !== req.headers.get('host')) {
      return NextResponse.json({error:'Use the local dashboard'},{status:403})
    }
    const input = await req.json()
    if (input.action === 'start') {
      if ([...runs.values()].some(x=>!x.result.finishedAt)) return NextResponse.json({error:'Another workload is active'},{status:409})
      const run = new LocalRun(input.workload)
      runs.set(run.result.id,run)
      void run.done.then(async r=>{
        try { await saveResult(r); runs.delete(r.id) }
        catch { r.terminalReason='Could not save the report. Download the in-memory result.' }
      })
      return NextResponse.json({ id:run.result.id },{status:201})
    }
    const run = runs.get(input.id)
    if (!['pause','resume','stop'].includes(input.action) || !run?.control(input.action)) {
      return NextResponse.json({error:'Action unavailable in this run state'},{status:409})
    }
    return NextResponse.json({status:run.result.status})
  } catch(e) { return NextResponse.json({error:e instanceof Error ? e.message : 'Invalid workload'},{status:400}) }
}
