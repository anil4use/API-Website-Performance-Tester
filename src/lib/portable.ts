import type { RequestConfig, TestConfig, TestReport } from './types'

export function publicUrl(value: string) {
  try {
    const url = new URL(value)
    url.username=''; url.password=''; url.search=''; url.hash=''
    return url.href
  } catch { return '' }
}
export function publicRequest(r?: RequestConfig): RequestConfig {
  return { method:r?.method ?? 'GET',timeout:r?.timeout ?? 30000,followRedirects:r?.followRedirects ?? false,
    contentType:r?.contentType ?? 'none',auth:{type:'none'},headers:{},queryParams:{},cookies:{} }
}
export function publicConfig(c: TestConfig): TestConfig {
  return { id:c.id,type:c.type,name:c.name,target:publicUrl(c.target),request:publicRequest(c.request),
    load:c.load,stress:c.stress,spike:c.spike,endurance:c.endurance,rateLimit:c.rateLimit,breakpoint:c.breakpoint,
    allowLocal:c.allowLocal,authorizedByUser:false }
}
export function publicReport(r: TestReport): TestReport {
  return { ...r,target:publicUrl(r.target),config:publicConfig(r.config),metrics:{...r.metrics,errors:[]},singleRequest:undefined }
}
