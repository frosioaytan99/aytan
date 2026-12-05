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

  const config = getAppwriteServerConfig()
  if (!config) return res.status(503).json({ error: 'appwrite_auth_not_configured' })

  const result = await appwriteServerRequest(config, 'account/sessions/email', {
    method: 'POST',
    body: { email: req.body.email.trim().toLowerCase(), password: req.body.password },
  })
  if (!result.ok) {
    if (result.status === 401 || result.status === 404) return res.status(401).json({ error: 'invalid_credentials' })
    if (result.status === 429) return res.status(429).json({ error: 'too_many_attempts' })
    return res.status(503).json({ error: 'appwrite_auth_unavailable' })
  }
  if (typeof result.data?.secret !== 'string' || typeof result.data?.expire !== 'string') {
    return res.status(503).json({ error: 'invalid_session_response' })
  }

  // Do not issue an application session before the address has been verified.
  const account = await appwriteServerRequest(config, 'account', {
    sessionSecret: result.data.secret,
  })
  if (!account.ok || account.data?.emailVerification !== true) {
    await appwriteServerRequest(config, 'account/sessions/current', {
      method: 'DELETE',
      sessionSecret: result.data.secret,
    })
    return res.status(403).json({ error: 'email_verification_required' })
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
