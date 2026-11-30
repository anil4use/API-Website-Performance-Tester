import type { SafetyCheck } from './types'

import { addressScope } from './address-scope'

export function checkUrlSafety(rawUrl: string, allowLocal: boolean = false): SafetyCheck {
  const reasons: string[] = []
  let isLocal = false
  let isPrivate = false

  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return {
      safe: false,
      reasons: ['Invalid URL format.'],
      isLocal: false,
      isPrivate: false,
      requiresConfirmation: false,
    }
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    return {
      safe: false,
      reasons: ['Only http:// and https:// protocols are supported.'],
      isLocal: false,
      isPrivate: false,
      requiresConfirmation: false,
    }
  }

  const hostname = parsed.hostname
  const scope = addressScope(hostname)
  if (scope === 'blocked' || parsed.username || parsed.password) {
    return { safe:false, reasons:['Metadata targets and embedded credentials are unavailable.'], isLocal:false, isPrivate:true, requiresConfirmation:false }
  }
  isLocal = scope === 'local'
  isPrivate = scope === 'private' || isLocal

  if (isLocal || isPrivate) {
    if (!allowLocal) {
      reasons.push(
        `"${hostname}" is a ${isLocal ? 'localhost' : 'private network'} address.`,
        'Enable "Allow Local/Internal Testing" in Advanced Options to test local targets.'
      )
      return {
        safe: false,
        reasons,
        isLocal,
        isPrivate,
        requiresConfirmation: false,
      }
    }
    // Allowed but note it
    reasons.push(`Testing local/private target: ${hostname}`)
  }

  return {
    safe: true,
    reasons,
    isLocal,
    isPrivate,
    requiresConfirmation: !isLocal && !isPrivate,
  }
}

export function buildRequestHeaders(
  baseHeaders: Record<string, string>,
  auth: { type: string; token?: string; username?: string; password?: string; apiKey?: string; apiKeyHeader?: string },
  cookies: Record<string, string>,
  contentType: string,
  body?: string
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': 'APIPerfTester/1.0 (local testing tool)',
    ...baseHeaders,
  }

  // Auth
  if (auth.type === 'bearer' && auth.token) {
    headers['Authorization'] = `Bearer ${auth.token}`
  } else if (auth.type === 'basic' && auth.username) {
    const creds = Buffer.from(`${auth.username}:${auth.password ?? ''}`).toString('base64')
    headers['Authorization'] = `Basic ${creds}`
  } else if (auth.type === 'api-key' && auth.apiKey) {
    const headerName = auth.apiKeyHeader || 'X-API-Key'
    headers[headerName] = auth.apiKey
  }

  // Content-Type
  if (body && contentType && contentType !== 'none') {
    headers['Content-Type'] = contentType
  }

  // Cookies
  const cookieEntries = Object.entries(cookies)
  if (cookieEntries.length > 0) {
    headers['Cookie'] = cookieEntries.map(([k, v]) => `${k}=${v}`).join('; ')
  }

  return headers
}

export function applyVariables(text: string, variables: Record<string, string>): string {
  return text.replace(/\{\{(\w+)\}\}/g, (_, key) => variables[key] ?? `{{${key}}}`)
}

export function buildQueryString(base: string, params: Record<string, string>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== '')
  if (entries.length === 0) return base

  const url = new URL(base)
  for (const [k, v] of entries) {
    url.searchParams.set(k, v)
  }
  return url.toString()
}
