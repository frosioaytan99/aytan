import type { NextApiRequest, NextApiResponse } from 'next'
import {
  appwriteServerRequest,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  isSameOriginRequest,
  isValidAppwriteLoginBody,
  serializeAppwriteSessionCookie,
} from '../../../lib/appwriteServer'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })
  if (!isValidAppwriteLoginBody(req.body)) return res.status(400).json({ error: 'invalid_login_data' })

  const config = getAppwriteServerConfig(false)
  if (!config) return res.status(503).json({ error: 'appwrite_auth_not_configured' })

  const result = await appwriteServerRequest(config, 'account/sessions/email', {
    method: 'POST',
    body: { email: req.body.email.trim().toLowerCase(), password: req.body.password },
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
          .replace(/https?:\\/\\/\\S+/gi, '[url]')
          .replace(/[\\r\\n\\t]/g, ' ')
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
  if (typeof result.data?.secret !== 'string' || typeof result.data?.expire !== 'string') {
    return res.status(503).json({ error: 'invalid_session_response' })
  }

  try {
    res.setHeader('Set-Cookie', serializeAppwriteSessionCookie(
      getAppwriteSessionCookieName(config.projectId),
      result.data.secret,
      result.data.expire,
      process.env.NODE_ENV === 'production',
    ))
  } catch {
    return res.status(503).json({ error: 'invalid_session_response' })
  }

  return res.status(200).json({ authenticated: true })
}
