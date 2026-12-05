import type { NextApiRequest, NextApiResponse } from 'next'
import {
  appwriteServerRequest,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  isSameOriginRequest,
  isValidAppwriteLoginBody,
  serializeAppwriteSessionCookie,
} from '../../../lib/appwriteServer'

const WINDOW_MS = 15 * 60 * 1000
const MAX_PER_EMAIL = 8
const MAX_PER_IP = 40
const attempts = new Map<string, number[]>()

function consumeAttempt(key: string, maximum: number, now = Date.now()): boolean {
  const recent = (attempts.get(key) || []).filter(timestamp => now - timestamp < WINDOW_MS)
  if (recent.length >= maximum) {
    attempts.set(key, recent)
    return false
  }
  recent.push(now)
  attempts.set(key, recent)
  if (attempts.size > 10000) {
    for (const [storedKey, timestamps] of attempts) {
      if (!timestamps.some(timestamp => now - timestamp < WINDOW_MS)) attempts.delete(storedKey)
    }
  }
  return true
}

function clientIp(req: NextApiRequest): string {
  const realIp = req.headers['x-real-ip']
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim().slice(0, 64)
  const forwarded = req.headers['x-forwarded-for']
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim().slice(0, 64)
  return 'unknown'
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })
  if (!isValidAppwriteLoginBody(req.body)) return res.status(400).json({ error: 'invalid_credentials_format' })

  const config = getAppwriteServerConfig()
  if (!config) return res.status(503).json({ error: 'appwrite_auth_not_configured' })

  const email = req.body.email.trim().toLowerCase()
  const ip = clientIp(req)
  const now = Date.now()
  if (!consumeAttempt(`email:${email}`, MAX_PER_EMAIL, now)
    || !consumeAttempt(`ip:${ip}`, MAX_PER_IP, now)) {
    res.setHeader('Retry-After', String(Math.ceil(WINDOW_MS / 1000)))
    return res.status(429).json({ error: 'too_many_attempts' })
  }

  const result = await appwriteServerRequest(config, 'account/sessions/email', {
    method: 'POST',
    body: { email, password: req.body.password },
    useApiKey: true,
  })

  if (!result.ok) {
    if (result.status === 401 || result.status === 400) {
      return res.status(401).json({ error: 'invalid_email_or_password' })
    }
    if (result.status === 429) {
      res.setHeader('Retry-After', '900')
      return res.status(429).json({ error: 'too_many_attempts' })
    }
    return res.status(503).json({ error: 'appwrite_auth_unavailable' })
  }

  const session = result.data
  if (typeof session?.secret !== 'string' || typeof session?.expire !== 'string') {
    return res.status(503).json({ error: 'invalid_appwrite_session_response' })
  }

  const cookieName = getAppwriteSessionCookieName(config.projectId)
  try {
    res.setHeader('Set-Cookie', serializeAppwriteSessionCookie(
      cookieName,
      session.secret,
      session.expire,
      process.env.NODE_ENV === 'production',
    ))
  } catch {
    return res.status(503).json({ error: 'invalid_appwrite_session_response' })
  }

  return res.status(200).json({ success: true })
}
