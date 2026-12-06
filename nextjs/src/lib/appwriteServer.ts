import type { NextApiRequest } from 'next'

const DEFAULT_APPWRITE_PROJECT_ID = '6b0c4a2f00140c4381aa'
const DEFAULT_APPWRITE_DATABASE_ID = 'weshbien2_main'

export function getAppwriteDatabaseId(): string {
  return process.env.APPWRITE_DATABASE_ID?.trim() || DEFAULT_APPWRITE_DATABASE_ID
}

export type AppwriteServerConfig = {
  endpoint: string
  projectId: string
  apiKey: string
}

export function getAppwriteServerConfig(requireApiKey = true): AppwriteServerConfig | null {
  // Appwrite Cloud projects must use their regional endpoint. The unqualified
  // cloud.appwrite.io host is not the Frankfurt endpoint for this project.
  const configuredEndpoint = (process.env.APPWRITE_ENDPOINT || 'https://fra.cloud.appwrite.io/v1').trim()
  let endpoint = ''
  try {
    const parsedEndpoint = new URL(configuredEndpoint)
    if (parsedEndpoint.protocol !== 'https:') return null
    if (parsedEndpoint.hostname.toLowerCase() === 'cloud.appwrite.io') {
      parsedEndpoint.hostname = 'fra.cloud.appwrite.io'
    }
    const cleanPath = parsedEndpoint.pathname.replace(/\/+$/, '')
    parsedEndpoint.pathname = cleanPath.endsWith('/v1') ? cleanPath : `${cleanPath}/v1`
    parsedEndpoint.search = ''
    parsedEndpoint.hash = ''
    endpoint = parsedEndpoint.toString().replace(/\/+$/, '')
  } catch {
    return null
  }
  const projectId = process.env.APPWRITE_PROJECT_ID?.trim() || DEFAULT_APPWRITE_PROJECT_ID
  const apiKey = process.env.APPWRITE_API_KEY?.trim() || ''
  if (!endpoint || !projectId || (requireApiKey && !apiKey)) return null
  return { endpoint, projectId, apiKey }
}

export function getAppwriteUsernameEmail(username: string): string {
  return username.trim().replace(/^@+/, '').toLowerCase() + '@accounts.weshbien2.invalid'
}

export function getAppwriteSessionCookieName(projectId: string): string {
  return `a_session_${projectId}`
}

export function isSameOriginRequest(req: Pick<NextApiRequest, 'headers'>): boolean {
  const origin = req.headers.origin
  const host = req.headers.host
  if (typeof origin !== 'string' || typeof host !== 'string' || !host) return false
  try {
    return new URL(origin).host.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

export function serializeAppwriteSessionCookie(
  name: string,
  secret: string,
  expire: string,
  secure: boolean,
): string {
  const expiry = new Date(expire)
  if (!/^[A-Za-z0-9._~+%\/=\-]{16,512}$/.test(secret) || Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    throw new TypeError('Invalid Appwrite session')
  }
  const maxAge = Math.max(0, Math.floor((expiry.getTime() - Date.now()) / 1000))
  return `${name}=${secret}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}; Expires=${expiry.toUTCString()}${secure ? '; Secure' : ''}`
}

export function serializeExpiredCookie(name: string, secure: boolean): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure ? '; Secure' : ''}`
}

export function appwriteCookieHeader(projectId: string, secret: string): string {
  return `${getAppwriteSessionCookieName(projectId)}=${secret}`
}

export async function appwriteServerRequest(
  config: AppwriteServerConfig,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
    body?: Record<string, unknown>
    sessionSecret?: string
    useApiKey?: boolean
  } = {},
): Promise<{ ok: boolean; status: number; data: any; setCookies: string[] }> {
  const headers: Record<string, string> = {
    'X-Appwrite-Project': config.projectId,
    Accept: 'application/json',
  }
  if (options.body) headers['Content-Type'] = 'application/json'
  if (options.useApiKey) headers['X-Appwrite-Key'] = config.apiKey
  if (options.sessionSecret) headers.Cookie = appwriteCookieHeader(config.projectId, options.sessionSecret)

  try {
    const response = await fetch(`${config.endpoint}/${path.replace(/^\/+/, '')}`, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    })
    const data = await response.json().catch(() => null)
    // Appwrite returns the session secret in Set-Cookie for public client-auth
    // requests, while the JSON model may intentionally contain an empty secret.
    // Preserve response cookies for the login route without logging or exposing them.
    const headersWithGetSetCookie = response.headers as Headers & { getSetCookie?: () => string[] }
    const combinedSetCookie = response.headers.get('set-cookie')
    const setCookies = typeof headersWithGetSetCookie.getSetCookie === 'function'
      ? headersWithGetSetCookie.getSetCookie()
      : combinedSetCookie ? [combinedSetCookie] : []
    return { ok: response.ok, status: response.status, data, setCookies }
  } catch (error: unknown) {
    // Preserve only a safe network classification; never return request headers,
    // credentials, URLs, or the original exception text to the browser.
    const cause = error && typeof error === 'object' && 'cause' in error
      ? (error as { cause?: unknown }).cause
      : undefined
    const causeCode = cause && typeof cause === 'object' && 'code' in cause
      && typeof (cause as { code?: unknown }).code === 'string'
      ? (cause as { code: string }).code
      : ''
    const networkCode = /^[A-Z0-9_]{2,40}$/i.test(causeCode)
      ? causeCode
      : error instanceof Error && /timeout/i.test(error.name)
        ? 'TIMEOUT'
        : 'FETCH_FAILED'
    return {
      ok: false,
      status: 0,
      data: { type: 'network_error', code: 0, message: 'fetch_failed', networkCode },
      setCookies: [],
    }
  }
}

export function isValidAppwriteLoginBody(body: unknown): body is { identifier?: string; email?: string; password: string } {
  if (!body || typeof body !== 'object') return false
  const candidate = body as Record<string, unknown>
  const identifier = typeof candidate.identifier === 'string' ? candidate.identifier : candidate.email
  return typeof identifier === 'string'
    && identifier.trim().length >= 3
    && identifier.trim().length <= 254
    && (/^[a-z0-9_]{3,20}$/i.test(identifier.trim().replace(/^@+/, '')) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier.trim()))
    && typeof candidate.password === 'string'
    && candidate.password.length >= 8
    && candidate.password.length <= 256
}
