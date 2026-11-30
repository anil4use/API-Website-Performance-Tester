import { mkdir, readdir, readFile, rename, writeFile, rm } from 'fs/promises'
import path from 'path'
import { randomUUID } from 'crypto'
import type { Result } from './result'

const directory = () => path.resolve(process.env.PERF_RESULTS_DIR || '.data/results')
function filename(id: string) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error('Invalid result ID')
  return path.join(directory(), id + '.json')
}
export async function saveResult(result: Result) {
  const target = filename(result.id)
  await mkdir(directory(), { recursive:true })
  const tmp = target + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(tmp,JSON.stringify(result,null,2),{ flag:'wx',mode:0o600 })
    await rename(tmp,target)
  } finally { await rm(tmp,{force:true}) }
}
export async function readResult(id: string): Promise<Result | null> {
  try { return JSON.parse(await readFile(filename(id),'utf8')) }
  catch(e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e }
}
export async function listResults() {
  let files: string[]
  try { files=await readdir(directory()) }
  catch(e) { if ((e as NodeJS.ErrnoException).code==='ENOENT') return []; throw e }
  const history = []
  for (const f of files.filter(f=>/^[\w-]+\.json$/.test(f))) {
    const r = await readResult(f.slice(0,-5))
    if (r?.version===2) history.push({ id:r.id,name:r.name,createdAt:r.createdAt,status:r.status,passed:r.passed })
  }
  return history.sort((a,b)=>b.createdAt-a.createdAt)
}
