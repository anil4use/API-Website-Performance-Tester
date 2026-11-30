#!/usr/bin/env node
const fs = require('node:fs/promises')
require('ts-node').register({ transpileOnly:true, compilerOptions:{module:'CommonJS',moduleResolution:'node'} })
const { LocalRun } = require('../src/lib/v2/runner')
const { saveResult } = require('../src/lib/v2/history')
const { compareResults } = require('../src/lib/v2/result')

async function main(args) {
  if (!args[0] || args.includes('--help')) {
    console.log('Usage: npm run perf -- workload.json [--out report.json] [--baseline report.json]')
    return args.includes('--help') ? 0 : 2
  }
  const [file,...options]=args
  const values = new Map()
  for (let i=0;i<options.length;i+=2) {
    if (!['--out','--baseline'].includes(options[i]) || !options[i+1]) throw Error('Invalid CLI option')
    values.set(options[i],options[i+1])
  }
  const read = async file => JSON.parse(await fs.readFile(file,'utf8'))
  const baseline = values.has('--baseline') ? await read(values.get('--baseline')) : null
  if (baseline && (baseline.version!==2 || baseline.finishedAt==null)) throw Error('Expected a completed v2 baseline')
  const run = new LocalRun(await read(file))
  const stop = () => run.control('stop')
  process.once('SIGINT',stop)
  const r = await run.done
  process.removeListener('SIGINT',stop)
  await saveResult(r)
  if (values.has('--out')) await fs.writeFile(values.get('--out'),JSON.stringify(r,null,2)+'\n',{mode:0o600})
  console.log(JSON.stringify({id:r.id,status:r.status,passed:r.passed,checks:r.checks,
    comparison:baseline ? compareResults(r,baseline) : undefined}))
  return r.passed ? 0 : 1
}
main(process.argv.slice(2)).then(code=>{process.exitCode=code},e=>{console.error(e.message);process.exitCode=2})
