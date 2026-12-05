import type { NextApiRequest, NextApiResponse } from 'next'
import {
  appwriteServerRequest,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  isSameOriginRequest,
  serializeExpiredCookie,
} from '../../../lib/appwriteServer'

function readCookie(req: NextApiRequest, name: string): string {
  const header = req.headers.cookie || ''
  for (const part of header.split(';')) {
    const index = part.indexOf('=')
    if (index < 0 || part.slice(0, index).trim() !== name) continue
    try { return decodeURIComponent(part.slice(index + 1).trim()) } catch { return '' }
  }
  return ''
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  const config = getAppwriteServerConfig()
  if (!config) return res.status(503).json({ error: 'appwrite_auth_not_configured' })
  const cookieName = getAppwriteSessionCookieName(config.projectId)
  const secret = readCookie(req, cookieName)

  if (req.method === 'DELETE') {
    if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })
    if (!secret) return res.status(200).json({ signedOut: true })
    await appwriteServerRequest(config, 'account/sessions/current', {
      method: 'DELETE',
      sessionSecret: secret,
    })
    res.setHeader('Set-Cookie', serializeExpiredCookie(cookieName, process.env.NODE_ENV === 'production'))
    return res.status(200).json({ signedOut: true })
  }

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET, DELETE')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  if (!secret) return res.status(401).json({ authenticated: false })

  const result = await appwriteServerRequest(config, 'account', { sessionSecret: secret })
  if (!result.ok || !result.data?.$id || result.data?.emailVerification !== true) {
    res.setHeader('Set-Cookie', serializeExpiredCookie(cookieName, process.env.NODE_ENV === 'production'))
    return res.status(401).json({ authenticated: false, error: 'unauthenticated_or_unverified' })
  }
  return res.status(200).json({
    authenticated: true,
    user: {
      id: String(result.data.$id),
      email: typeof result.data.email === 'string' ? result.data.email : '',
      name: typeof result.data.name === 'string' ? result.data.name : '',
      emailVerification: true,
    },
  })
}
