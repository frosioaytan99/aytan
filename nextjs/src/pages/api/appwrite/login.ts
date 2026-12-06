import type { NextApiRequest, NextApiResponse } from 'next'
import {
  appwriteServerRequest,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  isSameOriginRequest,
  isValidAppwriteLoginBody,
  getAppwriteDatabaseId,
  serializeAppwriteSessionCookie,
} from '../../../lib/appwriteServer'

function readAppwriteSessionSecret(setCookies: string[], cookieName: string): string {
  // Node's getSetCookie() returns separate headers. The fallback handles runtimes
  // that expose the combined Set-Cookie header, including the comma in Expires dates.
  const escapedName = cookieName.replace(/[.*+?^${}()|[\]\\]/g, '\\export default async function handler(req: NextApiRequest, res: NextApiResponse) {')
  const pattern = new RegExp(`(?:^|,\\s*)${escapedName}=([^;]+)`)
  for (const header of setCookies) {
    const match = header.match(pattern)
    if (match?.[1]) return match[1].trim()
  }
  return ''
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })
  if (!isValidAppwriteLoginBody(req.body)) return res.status(400).json({ error: 'invalid_login_data' })

  const config = getAppwriteServerConfig(true)
  if (!config) return res.status(503).json({ error: 'appwrite_auth_not_configured' })

  const identifier = String(req.body.identifier || req.body.email || '').trim()
  let email = identifier.toLowerCase()
  if (!identifier.includes('@')) {
    const username = identifier.replace(/^@+/, '').toLowerCase()
    const databaseId = getAppwriteDatabaseId()
    const query = 'equal("username", [' + JSON.stringify(username) + '])'
    const profile = await appwriteServerRequest(config, 'tablesdb/' + encodeURIComponent(databaseId) + '/tables/profiles/rows?queries[]=' + encodeURIComponent(query), { useApiKey: true })
    const rows = Array.isArray(profile.data?.rows) ? profile.data.rows : []
    const userId = typeof rows[0]?.$id === 'string' ? rows[0].$id : typeof rows[0]?.id === 'string' ? rows[0].id : ''
    if (!profile.ok || !userId) return res.status(401).json({ error: 'invalid_credentials' })
    const user = await appwriteServerRequest(config, 'users/' + encodeURIComponent(userId), { useApiKey: true })
    if (!user.ok || typeof user.data?.email !== 'string') return res.status(401).json({ error: 'invalid_credentials' })
    email = user.data.email
  }
  const result = await appwriteServerRequest(config, 'account/sessions/email', {
    method: 'POST',
    body: { email, password: req.body.password },
    // Keep this public Auth endpoint free of an API key so Appwrite's native
    // per-IP login rate limit remains active. The API key is only used above
    // for the server-side username-to-account lookup.
  })
  if (!result.ok) {
    // Keep diagnostics server-side and never log credentials, email addresses, or session secrets.
    console.error('[Appwrite login] request failed', {
      status: result.status,
      type: typeof result.data?.type === 'string' ? result.data.type : 'unknown',
      code: typeof result.data?.code === 'number' ? result.data.code : null,
      networkCode: typeof result.data?.networkCode === 'string' ? result.data.networkCode : null,
      message: typeof result.data?.message === 'string' ? result.data.message : null,
    })
    if (result.status === 400 || result.status === 401 || result.status === 404) {
      return res.status(401).json({ error: 'invalid_credentials' })
    }
    if (result.status === 429) return res.status(429).json({ error: 'too_many_attempts' })
    const upstreamType = typeof result.data?.type === 'string' && /^[a-z0-9_]{1,80}$/i.test(result.data.type)
      ? result.data.type
      : 'unknown'
    const upstreamMessage = typeof result.data?.message === 'string'
      ? result.data.message
          .replace(/https?:\/\/\S+/gi, '[url]')
          .replace(/[\r\n\t]/g, ' ')
          .replace(/[^a-zA-Z0-9À-ÿ .,:;_()/-]/g, '')
          .slice(0, 180)
      : ''
    const networkCode = typeof result.data?.networkCode === 'string' && /^[A-Z0-9_]{2,40}$/i.test(result.data.networkCode)
      ? result.data.networkCode
      : ''
    return res.status(503).json({
      error: 'appwrite_auth_unavailable',
      upstreamStatus: result.status,
      upstreamType,
      upstreamCode: typeof result.data?.code === 'number' ? result.data.code : null,
      upstreamMessage,
      networkCode,
    })
  }
  const hasExpire = typeof result.data?.expire === 'string'
  const expire = hasExpire ? result.data.expire as string : ''
  // Appwrite may return an empty JSON `secret` for a public email/password
  // session while sending the real session value in its Set-Cookie header.
  // Reuse that cookie value so we can issue a host-only Weshbien2 session cookie.
  const jsonSecret = typeof result.data?.secret === 'string' ? result.data.secret : ''
  const secret = jsonSecret || readAppwriteSessionSecret(
    result.setCookies,
    getAppwriteSessionCookieName(config.projectId),
  )
  const hasSecret = secret.length > 0
  const secretFormatValid = /^[A-Za-z0-9._~+\/=\-]{16,512}$/.test(secret)
  const expiryTime = new Date(expire).getTime()
  const expiryValid = Number.isFinite(expiryTime) && expiryTime > Date.now()

  if (!hasSecret || !hasExpire || !secretFormatValid || !expiryValid) {
    // Log only metadata about the response, never the secret or its value.
    console.error('[Appwrite login] invalid session response', {
      hasSecret,
      secretLength: secret.length,
      secretFormatValid,
      hasExpire,
      expiryValid,
    })
    return res.status(503).json({ error: 'invalid_session_response' })
  }

  try {
    res.setHeader('Set-Cookie', serializeAppwriteSessionCookie(
      getAppwriteSessionCookieName(config.projectId),
      secret,
      expire,
      process.env.NODE_ENV === 'production',
    ))
  } catch {
    console.error('[Appwrite login] session cookie serialization failed', {
      secretLength: secret.length,
      secretFormatValid,
      expiryValid,
    })
    return res.status(503).json({ error: 'invalid_session_response' })
  }

  return res.status(200).json({ authenticated: true })
}
