import type { NextApiRequest, NextApiResponse } from 'next'
import { appwriteServerRequest, getAppwriteServerConfig, isSameOriginRequest } from '../../../lib/appwriteServer'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })

  const userId = typeof req.body?.userId === 'string' ? req.body.userId : ''
  const secret = typeof req.body?.secret === 'string' ? req.body.secret : ''
  if (!/^[A-Za-z0-9._-]{1,36}$/.test(userId) || !/^[A-Za-z0-9._~-]{16,512}$/.test(secret)) {
    return res.status(400).json({ error: 'invalid_verification_link' })
  }

  const config = getAppwriteServerConfig()
  if (!config) return res.status(503).json({ error: 'appwrite_auth_not_configured' })

  const result = await appwriteServerRequest(config, 'account/verification', {
    method: 'PUT',
    body: { userId, secret },
  })
  if (!result.ok) {
    if (result.status === 401 || result.status === 404 || result.status === 400) {
      return res.status(400).json({ error: 'verification_link_invalid_or_expired' })
    }
    return res.status(503).json({ error: 'verification_service_unavailable' })
  }
  return res.status(200).json({ verified: true })
}
