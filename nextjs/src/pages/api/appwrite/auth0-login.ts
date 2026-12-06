import type { NextApiRequest, NextApiResponse } from 'next'
import { auth0 } from '../../../../lib/auth0'
import {
  appwriteServerRequest,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  serializeAppwriteSessionCookie,
} from '../../../../lib/appwriteServer'

function fail(res: NextApiResponse, code: string) {
  return res.redirect(303, '/auth?auth0=' + encodeURIComponent(code))
}

function validSession(secret: unknown, expire: unknown): secret is string {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9._~+\/=\-]{16,512}$/.test(secret) || typeof expire !== 'string') return false
  const expiry = new Date(expire).getTime()
  return Number.isFinite(expiry) && expiry > Date.now()
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }

  const session = await auth0.getSession(req, res)
  const identity = session?.user as ({ sub?: string; email?: string; email_verified?: boolean } | undefined)
  if (!identity?.sub || !identity.email || identity.email_verified !== true) return fail(res, 'verified_email_required')

  const config = getAppwriteServerConfig()
  if (!config) return fail(res, 'appwrite_unavailable')

  const lookup = await appwriteServerRequest(config, 'users?search=' + encodeURIComponent(identity.email) + '&total=false', { useApiKey: true })
  const users = Array.isArray(lookup.data?.users) ? lookup.data.users : []
  const matches = users.filter((user: any) =>
    typeof user.$id === 'string'
    && typeof user.email === 'string'
    && user.email.trim().toLowerCase() === identity.email!.trim().toLowerCase()
    && user.emailVerification === true
    && user.prefs?.weshbien2_auth0_sub === identity.sub
  )
  if (!lookup.ok || matches.length !== 1) return fail(res, 'not_linked')

  const userId = matches[0].$id
  const token = await appwriteServerRequest(config, 'users/' + encodeURIComponent(userId) + '/tokens', {
    method: 'POST',
    useApiKey: true,
    body: { expire: new Date(Date.now() + 60 * 1000).toISOString() },
  })
  if (!token.ok || typeof token.data?.secret !== 'string' || typeof token.data?.userId !== 'string') {
    return fail(res, 'session_creation_failed')
  }

  const created = await appwriteServerRequest(config, 'account/sessions/token', {
    method: 'POST',
    body: { userId: token.data.userId, secret: token.data.secret },
  })
  if (!created.ok || !validSession(created.data?.secret, created.data?.expire)) {
    return fail(res, 'session_creation_failed')
  }

  try {
    res.setHeader('Set-Cookie', serializeAppwriteSessionCookie(
      getAppwriteSessionCookieName(config.projectId),
      created.data.secret,
      created.data.expire,
      process.env.NODE_ENV === 'production',
    ))
  } catch {
    return fail(res, 'session_creation_failed')
  }
  return res.redirect(303, '/appwrite-community')
}
