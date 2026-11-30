import { NextRequest, NextResponse } from 'next/server'
import { measureHeadResponses } from '@/lib/calibration'
import { checkUrlSafety } from '@/lib/safety'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const { targetUrl, allowLocal } = await req.json()
    if (!targetUrl) {
      return NextResponse.json({ error: 'Target URL is required for calibration' }, { status: 400 })
    }

    const safety = checkUrlSafety(targetUrl, allowLocal === true)
    if (!safety.safe) {
      return NextResponse.json({ error: safety.reasons.join(' ') }, { status: 400 })
    }

    let parsed: URL
    try {
      parsed = new URL(targetUrl)
    } catch {
      return NextResponse.json({ error: 'Invalid URL' }, { status: 400 })
    }

    const sample = await measureHeadResponses(parsed, undefined, undefined, undefined, allowLocal === true)
    return NextResponse.json(sample)
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
