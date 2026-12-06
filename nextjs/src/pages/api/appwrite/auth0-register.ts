import type { NextApiRequest, NextApiResponse } from 'next'
import { randomBytes, randomUUID } from 'crypto'
import { auth0 } from '../../../lib/auth0'
import {
  appwriteServerRequest,
  getAppwriteDatabaseId,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  getAppwriteUsernameEmail,
  serializeAppwriteSessionCookie,
} from '../../../lib/appwriteServer'

function validSession(secret: unknown, expire: unknown): secret is string {
  if (typeof secret !== 'string' || !/^[A-Za-z0-9._~+\/%=\-]{16,512}$/.test(secret) || typeof expire !== 'string') return false
  const expiry = new Date(expire).getTime()
  return Number.isFinite(expiry) && expiry > Date.now()
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const identity = (await auth0.getSession(req))?.user as ({ sub?: string } | undefined)
  if (!identity?.sub) return res.status(401).json({ error: 'auth0_authentication_required' })

  const username = typeof req.body?.username === 'string'
    ? req.body.username.trim().replace(/^@+/, '').toLowerCase()
    : ''
  const age = Number(req.body?.age)
  if (!/^[a-z0-9_]{3,20}$/.test(username) || !Number.isInteger(age) || age < 13 || age > 26) {
    return res.status(400).json({ error: 'invalid_registration_data' })
  }

  const config = getAppwriteServerConfig()
  const databaseId = getAppwriteDatabaseId()
  if (!config || !databaseId) return res.status(503).json({ error: 'appwrite_unavailable' })

  const linked = await appwriteServerRequest(config,
    'users?queries[]=' + encodeURIComponent('equal("prefs.weshbien2_auth0_sub", [' + JSON.stringify(identity.sub) + '])') + '&total=false',
    { useApiKey: true },
  )
  if (!linked.ok) return res.status(503).json({ error: 'auth0_account_check_failed' })
  const linkedUsers = Array.isArray(linked.data?.users) ? linked.data.users : []
  if (linkedUsers.some((user: any) => user.prefs?.weshbien2_auth0_sub === identity.sub)) {
    return res.status(409).json({ error: 'auth0_account_already_exists' })
  }

  const usernameQuery = 'equal("username", [' + JSON.stringify(username) + '])'
  const existing = await appwriteServerRequest(config,
    'tablesdb/' + encodeURIComponent(databaseId) + '/tables/profiles/rows?queries[]=' + encodeURIComponent(usernameQuery) + '&total=false',
    { useApiKey: true },
  )
  if (!existing.ok) return res.status(503).json({ error: 'profile_store_unavailable' })
  if (Array.isArray(existing.data?.rows) && existing.data.rows.length > 0) {
    return res.status(409).json({ error: 'username_unavailable' })
  }

  const userId = randomUUID()
  const email = getAppwriteUsernameEmail(username)
  const password = randomBytes(36).toString('base64url') + 'Aa1!'
  const created = await appwriteServerRequest(config, 'users', {
    method: 'POST',
    useApiKey: true,
    body: { userId, email, password, name: username },
  })
  if (!created.ok) {
    if (created.status === 409) return res.status(409).json({ error: 'username_unavailable' })
    return res.status(503).json({ error: 'appwrite_account_creation_failed' })
  }

  const prefs = await appwriteServerRequest(config, 'users/' + encodeURIComponent(userId) + '/prefs', {
    method: 'PATCH',
    useApiKey: true,
    body: { prefs: { weshbien2_auth0_sub: identity.sub } },
  })
  if (!prefs.ok) {
    await appwriteServerRequest(config, 'users/' + encodeURIComponent(userId), { method: 'DELETE', useApiKey: true })
    return res.status(503).json({ error: 'auth0_identity_save_failed' })
  }

  const profile = await appwriteServerRequest(config,
    'tablesdb/' + encodeURIComponent(databaseId) + '/tables/profiles/rows',
    {
      method: 'POST',
      useApiKey: true,
      body: {
        rowId: userId,
        data: { id: userId, username, display_name: username, age, is_private: false, gallery_urls: '[]' },
        permissions: [`read("user:${userId}")`, `update("user:${userId}")`],
      },
    },
  )
  if (!profile.ok) {
    await appwriteServerRequest(config, 'users/' + encodeURIComponent(userId), { method: 'DELETE', useApiKey: true })
    if (profile.status === 409) return res.status(409).json({ error: 'username_unavailable' })
    return res.status(503).json({ error: 'profile_creation_failed' })
  }

  const token = await appwriteServerRequest(config, 'users/' + encodeURIComponent(userId) + '/tokens', {
    method: 'POST',
    useApiKey: true,
    body: { expire: new Date(Date.now() + 60 * 1000).toISOString() },
  })
  if (!token.ok || typeof token.data?.secret !== 'string' || typeof token.data?.userId !== 'string') {
    return res.status(503).json({ error: 'session_creation_failed' })
  }
  const session = await appwriteServerRequest(config, 'account/sessions/token', {
    method: 'POST',
    body: { userId: token.data.userId, secret: token.data.secret },
  })
  if (!session.ok || !validSession(session.data?.secret, session.data?.expire)) {
    return res.status(503).json({ error: 'session_creation_failed' })
  }

  try {
    res.setHeader('Set-Cookie', serializeAppwriteSessionCookie(
      getAppwriteSessionCookieName(config.projectId),
      session.data.secret,
      session.data.expire,
      process.env.NODE_ENV === 'production',
    ))
  } catch {
    return res.status(503).json({ error: 'session_creation_failed' })
  }
  return res.status(201).json({ authenticated: true })
}
