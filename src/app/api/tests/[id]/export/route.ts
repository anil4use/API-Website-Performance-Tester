import { NextRequest, NextResponse } from 'next/server'
import { publicReport } from '@/lib/portable'
import { getOrchestrator } from '@/lib/engine/orchestrator'
import { generateCsv, generateHtml, reportForExport } from '@/lib/report-export'
import type { TestReport, ExportFormat } from '@/lib/types'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const { id } = params
    const format = (req.nextUrl.searchParams.get('format') ?? 'json') as ExportFormat

    const orch = getOrchestrator()
    const raw = orch.getReport(id)
    const report: TestReport | null = raw && publicReport(raw)

    if (!report) {
      return NextResponse.json({ error: 'Report not found' }, { status: 404 })
    }

    switch (format) {
      case 'json':
        return new NextResponse(JSON.stringify(reportForExport(report), null, 2), {
          headers: {
            'Content-Type': 'application/json',
            'Content-Disposition': `attachment; filename="test-report-${id.slice(0, 8)}.json"`,
          },
        })

      case 'csv':
        return new NextResponse(generateCsv(report), {
          headers: {
            'Content-Type': 'text/csv',
            'Content-Disposition': `attachment; filename="test-report-${id.slice(0, 8)}.csv"`,
          },
        })

      case 'html':
        return new NextResponse(generateHtml(report), {
          headers: {
            'Content-Type': 'text/html',
            'Content-Disposition': `attachment; filename="test-report-${id.slice(0, 8)}.html"`,
          },
        })

      default:
        return NextResponse.json({ error: 'Unsupported format' }, { status: 400 })
    }
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
