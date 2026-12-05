import type { NextApiRequest, NextApiResponse } from 'next'
import {
  appwriteServerRequest,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  isSameOriginRequest,
  serializeExpiredCookie,
} from '../../../lib/appwriteServer'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'GET, DELETE')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const config = getAppwriteServerConfig()
  if (!config) return res.status(503).json({ error: 'appwrite_auth_not_configured' })
  const cookieName = getAppwriteSessionCookieName(config.projectId)
  const secret = req.cookies[cookieName] || ''

  if (req.method === 'DELETE') {
    if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })
    if (secret) {
      await appwriteServerRequest(config, 'account/sessions/current', {
        method: 'DELETE',
        sessionSecret: secret,
      })
    }
    res.setHeader('Set-Cookie', serializeExpiredCookie(cookieName, process.env.NODE_ENV === 'production'))
    return res.status(204).end()
  }

  if (!secret) return res.status(401).json({ error: 'authentication_required' })
  const result = await appwriteServerRequest(config, 'account', { sessionSecret: secret })
  if (!result.ok) {
    if (result.status === 401 || result.status === 404) {
      res.setHeader('Set-Cookie', serializeExpiredCookie(cookieName, process.env.NODE_ENV === 'production'))
      return res.status(401).json({ error: 'invalid_session' })
    }
    return res.status(503).json({ error: 'appwrite_auth_unavailable' })
  }

  const user = result.data
  if (!user || typeof user.$id !== 'string') return res.status(503).json({ error: 'invalid_appwrite_user_response' })
  return res.status(200).json({
    authenticated: true,
    user: {
      id: user.$id,
      name: typeof user.name === 'string' ? user.name : '',
      email: typeof user.email === 'string' ? user.email : '',
      emailVerification: user.emailVerification === true,
      phoneVerification: user.phoneVerification === true,
    },
  })
}
