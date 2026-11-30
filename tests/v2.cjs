const { test }=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const os=require('node:os')
const path=require('node:path')
const {spawnSync}=require('node:child_process')
const {promisify}=require('node:util')
const execFile=promisify(require('node:child_process').execFile)
const {setTimeout:delay}=require('node:timers/promises')
require('ts-node').register({transpileOnly:true,compilerOptions:{module:'CommonJS',moduleResolution:'node'}})
const {LocalRun,permittedOrigin}=require('../src/lib/v2/runner')
const {parseWorkload}=require('../src/lib/v2/workload')
const {publicReport,publicConfig,publicUrl}=require('../src/lib/portable')
const {checkUrlSafety}=require('../src/lib/safety')
const {saveResult,readResult,listResults}=require('../src/lib/v2/history')
const {compareResults,resultHtml,resultCsv}=require('../src/lib/v2/result')
const {createFixture}=require('../examples/local-fixture.cjs')
const example=require('../examples/checkout.workload.json')
const base=(origin,url='/catalog')=>({version:2,name:'Fixture',origin,budget:'balanced',
  traffic:{unit:'requests',rate:8,durationSeconds:1,count:6},journeys:[{name:'Catalog',steps:[{id:'get',url}]}]})
async function fixture(t,opts) {const f=createFixture(opts);f.url=await f.listen();t.after(()=>f.close());return f}
async function run(w){return new LocalRun(w).done}

test('versioned and legacy input, origin validation and portable outputs',()=>{
  const secret='fake-chosen-credential'
  const legacy={type:'single',id:'sample',name:'single',target:'http://127.0.0.1:4178/item',request:{method:'GET',headers:{},cookies:{},queryParams:{x:'1'}}}
  assert.equal(parseWorkload(legacy).journeys[0].steps[0].url,'/item?x=1')
  assert.equal(parseWorkload(legacy).traffic.count,1)
  assert.throws(()=>parseWorkload({...base('http://localhost'),version:3}))
  assert.throws(()=>permittedOrigin('https://unconfigured.invalid'))
  assert.throws(()=>parseWorkload(base('http://localhost','//unconfigured.invalid')))
  assert.equal(checkUrlSafety('http://[::ffff:7f00:1]',false).safe,false)
  assert.equal(checkUrlSafety('http://169.254.169.254',true).safe,false)
  const c={...legacy,target:legacy.target+'?token='+secret,request:{...legacy.request,auth:{type:'bearer',token:secret},body:secret,headers:{Authorization:secret},cookies:{s:secret}}}
  assert.ok(!JSON.stringify(publicConfig(c)).includes(secret))
  assert.ok(!JSON.stringify(publicReport({target:c.target,config:c,metrics:{errors:[secret]}})).includes(secret))
  assert.ok(!publicUrl(c.target).includes(secret))
})

test('a server-approved test credential permits requests without leaking the secret', async t => {
  const secret='fixture-only-approval'
  const f=await fixture(t,{allowedTestKey:secret})
  const w=base(f.url,'/protected')
  w.traffic={unit:'requests',rate:2,durationSeconds:1,count:1}
  const blocked=await run(w)
  assert.equal(blocked.httpFailures,1)
  const old=process.env.PERF_SECRET_TEST_KEY
  process.env.PERF_SECRET_TEST_KEY=secret
  try {
    w.journeys[0].steps[0].headers={'X-Load-Test-Key':'{{env.PERF_SECRET_TEST_KEY}}'}
    const allowed=await run(w)
    assert.equal(allowed.httpFailures,0)
    assert.equal(allowed.successes,1)
    assert.equal(f.receipts.length,2)
    assert.ok(!JSON.stringify(allowed).includes(secret))
    assert.ok(!resultCsv(allowed).includes(secret))
  } finally {
    if(old===undefined)delete process.env.PERF_SECRET_TEST_KEY
    else process.env.PERF_SECRET_TEST_KEY=old
  }
})

test('in-flight cap and resource thresholds produce accountable missed starts',async t=>{
  const f=await fixture(t)
  const w=base(f.url,'/slow');w.traffic={rate:20,durationSeconds:1,count:20};w.budget={workers:1,inFlight:1,cpuPercent:100,memoryMiB:2048}
  const cap=await run(w)
  assert.equal(cap.peakInFlight,1);assert.equal(f.peak,1);assert.ok(cap.missReasons['concurrency ceiling']>0)
  assert.equal(cap.scheduled,cap.admitted+cap.missed);assert.equal(cap.starts,f.receipts.length)
  assert.equal(cap.unresolved,0);assert.equal(cap.httpResponses,cap.starts)
  const offset=f.receipts.length
  const ample=await run({...w,budget:{...w.budget,inFlight:4}})
  assert.ok(ample.peakInFlight>1);assert.ok(ample.missed<cap.missed)
  const constrained=await run({...w,budget:{...w.budget,memoryMiB:1}})
  assert.ok(constrained.missReasons.memory>0);assert.ok(constrained.samples.some(s=>s.memoryMiB>1))
  assert.equal(constrained.starts+ample.starts,f.receipts.length-offset)
  assert.equal(constrained.passed,false)
  t.diagnostic(JSON.stringify({cap:{starts:cap.starts,missed:cap.missed},ample:{starts:ample.starts,missed:ample.missed},limited:constrained.missReasons}))
})

test('mixed sessions isolate cookies and variables, with an overlapping real browser form',async t=>{
  const f=await fixture(t)
  const r=await run({...example,origin:f.url})
  assert.equal(r.browser.status,'passed',JSON.stringify(r.browser))
  assert.ok(f.lastSubmit>=r.windowStart && f.lastSubmit<r.windowEnd,'browser form submission overlaps the HTTP window')
  assert.equal(r.browser.steps.length,4)
  assert.equal(r.httpFailures,0);assert.equal(r.transportFailures,0);assert.equal(r.assertionFailures,0)
  assert.equal(r.sessionsCreated,2)
  assert.ok(r.journeys.Catalog.passed>0 && r.journeys.Checkout.passed>0)
  const ids=f.receipts.filter(x=>x.id).map(x=>x.id)
  assert.equal(new Set(ids).size,r.starts);assert.equal(ids.length,r.httpResponses)
  t.diagnostic('step latency '+JSON.stringify({read:r.journeys.Checkout.steps.read,browse:r.journeys.Catalog.steps.browse}))
  assert.ok(r.journeys.Checkout.steps.read.p95>r.journeys.Catalog.steps.browse.p95)
  t.diagnostic(JSON.stringify({starts:r.starts,missed:r.missed,receipts:ids.length,journeys:Object.fromEntries(Object.entries(r.journeys).map(([k,v])=>[k,v.passed])),browser:r.browser}))
})

test('an HTTP 200 assertion failure follows the selected step policy',async t=>{
  const f=await fixture(t,{wrong:true})
  const w={...example,origin:f.url,browser:[],traffic:{unit:'arrivals',count:1,durationSeconds:2,rate:1},
    journeys:[{...example.journeys[1],steps:[...example.journeys[1].steps,{id:'after',url:'/catalog'}]}]}
  const stopped=await run(w)
  assert.equal(stopped.assertionFailures,1);assert.equal(stopped.httpFailures,0);assert.equal(stopped.journeys.Checkout.steps.after.starts,0)
  w.journeys[0].onFailure='continue'
  const continued=await run(w)
  assert.equal(continued.journeys.Checkout.steps.after.starts,1);assert.equal(continued.journeys.Checkout.failed,1);assert.equal(continued.passed,false)
})

test('pause skips due arrivals, resume has no catch-up, stop retains status, 429 suppresses new work',async t=>{
  const f=await fixture(t), w=base(f.url)
  w.traffic={rate:10,durationSeconds:2,count:20}
  const active=new LocalRun(w)
  while(!f.receipts.length && !active.result.finishedAt)await delay(10)
  assert.ok(active.control('pause'));await delay(80)
  const offset=f.receipts.length;await delay(260);assert.equal(f.receipts.length,offset)
  assert.ok(active.control('resume'));await delay(320);assert.ok(active.control('stop'))
  const r=await active.done;assert.equal(r.status,'stopped');assert.ok(r.missReasons['operator pause']>=2)
  const after=f.receipts.slice(offset);for(let i=1;i<after.length;i++)assert.ok(after[i].time-after[i-1].time>=65)
  const limited=await run({...w,journeys:base(f.url,'/limited').journeys})
  assert.ok(limited.missReasons['rate limited']>=5);assert.ok(limited.starts<=2)
})

test('file history and CLI agree with thresholds and protect credentials',async t=>{
  const f=await fixture(t), dir=await fs.mkdtemp(path.join(os.tmpdir(),'perf-v2-'))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const secret='test-only-secret-127', work=path.join(dir,'work.json'), out=path.join(dir,'report.json')
  const w=base(f.url);w.journeys[0].steps[0].headers={Authorization:'{{env.PERF_SECRET_FIXTURE}}'}
  w.traffic={rate:2,count:1,durationSeconds:2}
  const env={...process.env,PERF_RESULTS_DIR:path.join(dir,'history'),PERF_SECRET_FIXTURE:secret}
  async function cli(args) {
    try {const p=await execFile(process.execPath,['scripts/perf.cjs',...args],{env});return {code:0,...p}}
    catch(e){return e}
  }
  await fs.writeFile(work,JSON.stringify(w))
  let invocation=await cli([work,'--out',out]);assert.equal(invocation.code,0,invocation.stderr)
  const first=JSON.parse(await fs.readFile(out))
  w.journeys[0].steps[0].url='/slow';w.thresholds={maxP95Ms:40}
  await fs.writeFile(work,JSON.stringify(w))
  invocation=await cli([work,'--baseline',out]);assert.equal(invocation.code,1,invocation.stderr)
  const feedback=JSON.parse(invocation.stdout);assert.equal(feedback.comparison.settingsChanged,true)
  const old=process.env.PERF_RESULTS_DIR;process.env.PERF_RESULTS_DIR=env.PERF_RESULTS_DIR
  try {
    const history=await listResults();assert.equal(history.length,2)
    const last=await readResult(feedback.id)
    assert.ok(compareResults(last,first).p95DeltaMs>50);assert.equal(last.passed,false)
    for(const text of [JSON.stringify(last),resultHtml(last),resultCsv(last)])assert.ok(!text.includes(secret))
    assert.deepEqual(last.checks,feedback.checks)
  }finally{if(old===undefined)delete process.env.PERF_RESULTS_DIR;else process.env.PERF_RESULTS_DIR=old}
  await fs.writeFile(work,'{}');assert.equal((await cli([work])).code,2)
})
