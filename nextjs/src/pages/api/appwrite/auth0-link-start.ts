import type { NextApiRequest, NextApiResponse } from 'next'
import { createHmac, randomBytes } from 'crypto'
import {
  appwriteServerRequest,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  isSameOriginRequest,
} from '../../../../lib/appwriteServer'

const LINK_COOKIE = 'weshbien2_auth0_link'
const TEN_MINUTES = 10 * 60

function readCookie(req: NextApiRequest, name: string): string {
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=')
    if (index < 0 || part.slice(0, index).trim() !== name) continue
    try { return decodeURIComponent(part.slice(index + 1).trim()) } catch { return '' }
  }
  return ''
}

function signedState(userId: string): string {
  const payload = Buffer.from(JSON.stringify({
    userId,
    expiresAt: Math.floor(Date.now() / 1000) + TEN_MINUTES,
    nonce: randomBytes(16).toString('hex'),
  })).toString('base64url')
  const signature = createHmac('sha256', process.env.AUTH0_SECRET!).update(payload).digest('base64url')
  return payload + '.' + signature
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).end()
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })

  const config = getAppwriteServerConfig()
  const auth0Secret = process.env.AUTH0_SECRET
  if (!config || !auth0Secret || auth0Secret.length < 32) return res.status(503).json({ error: 'auth_not_configured' })

  const appwriteSecret = readCookie(req, getAppwriteSessionCookieName(config.projectId))
  if (!appwriteSecret) return res.status(401).json({ error: 'appwrite_session_required' })
  const account = await appwriteServerRequest(config, 'account', { sessionSecret: appwriteSecret })
  const userId = typeof account.data?.$id === 'string' ? account.data.$id : ''
  if (!account.ok || !userId || account.data?.emailVerification !== true || typeof account.data?.email !== 'string') {
    return res.status(401).json({ error: 'verified_appwrite_account_required' })
  }

  const state = signedState(userId)
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.setHeader('Set-Cookie', `${LINK_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${TEN_MINUTES}${secure}`)
  return res.redirect(303, '/auth/login?returnTo=%2Fapi%2Fappwrite%2Fauth0-link')
}
