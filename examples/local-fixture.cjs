const http = require('node:http')
const { randomUUID } = require('node:crypto')
function createFixture({ delayMs=100, wrong=false, allowedTestKey=null }={}) {
  const receipts=[], records=new Map()
  let simultaneous=0, peak=0, lastSubmit=0
  const server=http.createServer(async (req,res)=>{
    const time=Date.now()
    const url=new URL(req.url,'http://127.0.0.1')
    simultaneous++;peak=Math.max(peak,simultaneous)
    res.on('close',()=>{simultaneous--})
    const receipt={path:url.pathname, time, id:req.headers['x-perf-attempt-id'] ?? null, session:null}
    receipts.push(receipt)
    const end=(status,text)=>{res.statusCode=status;res.end(text)}
    if(url.pathname==='/form') {
      res.setHeader('Content-Type','text/html')
      return end(200,'<!doctype html><label>Name<input id="name"></label><button>Submit</button><p id="confirmation"></p><script>document.querySelector("button").onclick=async()=>{const r=await fetch("/submit",{method:"POST",body:document.querySelector("input").value});document.querySelector("p").textContent=await r.text()}</script>')
    }
    if(url.pathname==='/submit') {lastSubmit=time;return end(200,'Submitted')}
    if(url.pathname==='/limited'){res.setHeader('Retry-After','1');return end(429,'limited')}
    if(url.pathname==='/protected')return end(req.headers['x-load-test-key']===allowedTestKey && allowedTestKey ? 200 : 403,
      req.headers['x-load-test-key']===allowedTestKey && allowedTestKey ? 'allowed' : 'blocked')
    if(url.pathname==='/slow') return setTimeout(()=>end(200,'ok'),180)
    if(url.pathname==='/error') return end(503,'unavailable')
    if(url.pathname==='/orders' && req.method==='POST') {
      let owner=''
      for await(const chunk of req) owner+=chunk
      const id=randomUUID(), cookie=req.headers.cookie?.match(/sid=([\w-]+)/)?.[1] ?? randomUUID()
      res.setHeader('Set-Cookie','sid='+cookie+'; Path=/; HttpOnly')
      records.set(id,{cookie,owner});receipt.session=owner
      res.setHeader('Content-Type','application/json')
      return end(201,JSON.stringify({id}))
    }
    if(url.pathname.startsWith('/orders/')) {
      const record=records.get(url.pathname.slice(8))
      if(!record || req.headers.cookie!=='sid='+record.cookie)return end(403,'session mismatch')
      receipt.session=record.owner
      return setTimeout(()=>end(200,wrong?'unexpected':record.owner),delayMs)
    }
    return end(200,'catalog')
  })
  return { server,receipts,get peak(){return peak},get lastSubmit(){return lastSubmit},
    async listen(port=0) {await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));return 'http://127.0.0.1:'+server.address().port},
    async close(){await new Promise(resolve=>{server.close(resolve);server.closeAllConnections()})} }
}
module.exports={createFixture}
if(require.main===module)createFixture().listen(4178).then(url=>console.log('Fixture listening at '+url))
