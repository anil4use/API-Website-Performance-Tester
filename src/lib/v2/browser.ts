import { chromium } from 'playwright-core'
import type { BrowserAction } from './workload'

export type BrowserResult = { steps: { action: string; durationMs: number; passed: boolean }[];
  status: 'passed' | 'failed' | 'stopped'; pageErrors: number; requests: number; navigationMs: number | null }

export async function runBrowser(origin: string, steps: BrowserAction[], signal: AbortSignal, waitForResume: () => Promise<void>): Promise<BrowserResult> {
  const result: BrowserResult = { status: 'failed', steps: [], pageErrors: 0, requests: 0, navigationMs: null }
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PERF_CHROMIUM_PATH || undefined,
    args: ['--disable-background-networking', '--disable-quic'] })
  const close = () => { void browser.close().catch(() => {}) }
  signal.addEventListener('abort', close, { once: true })
  const deadline = setTimeout(close, 30000)
  try {
    if (signal.aborted) return { ...result, status: 'stopped' }
    const context = await browser.newContext({ serviceWorkers: 'block', acceptDownloads: false })
    context.setDefaultTimeout(5000)
    await context.routeWebSocket('**/*', socket => socket.close())
    let inFlight = 0
    await context.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (signal.aborted || url.origin !== origin || inFlight >= 4 || result.requests >= 50) return route.abort()
      result.requests++
      inFlight++
      try {
        const response = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 5000 })
        try {
          if (response.status() >= 300 && response.status() < 400) await route.abort()
          else await route.fulfill({ response })
        } finally { await response.dispose() }
      } catch { await route.abort().catch(() => {}) } finally { inFlight-- }
    })
    const page = await context.newPage()
    context.on('page', popup => { if (popup !== page) void popup.close().catch(() => {}) })
    page.on('pageerror', () => result.pageErrors++)
    for (const s of steps) {
      await waitForResume()
      if (signal.aborted) break
      const start = performance.now()
      let passed = false
      try {
        if (s.action === 'goto') {
          const response = await page.goto(new URL(s.value!, origin).href)
          if (!response?.ok()) throw new Error('navigation failed')
          result.navigationMs = performance.now() - start
        } else {
          const element = page.locator(s.selector!)
          if (s.action === 'fill') await element.fill(s.value!)
          if (s.action === 'click') await element.click()
          if (s.action === 'text') {
            await element.filter({ hasText: s.value! }).first().waitFor({ state: 'visible' })
          }
        }
        passed = true
      } finally { result.steps.push({ action: s.action, passed, durationMs: performance.now() - start }) }
    }
    result.status = result.pageErrors ? 'failed' : 'passed'
  } catch { result.status = 'failed' } finally {
    signal.removeEventListener('abort', close)
    clearTimeout(deadline)
    await browser.close()
  }
  if (signal.aborted) result.status = 'stopped'
  return result
}
