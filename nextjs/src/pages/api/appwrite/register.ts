import type { NextApiRequest, NextApiResponse } from 'next'
import {
  appwriteServerRequest,
  getAppwriteDatabaseId,
  getAppwriteDatabaseId,
  getAppwriteServerConfig,
  isSameOriginRequest,
} from '../../../lib/appwriteServer'

function validBody(body: unknown): body is { email: string; password: string; username: string; age: number } {
  if (!body || typeof body !== 'object') return false
  const value = body as Record<string, unknown>
  return typeof value.email === 'string'
    && value.email.trim().length <= 254
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email.trim())
    && typeof value.password === 'string'
    && value.password.length >= 8
    && value.password.length <= 256
    && typeof value.username === 'string'
    && /^[a-z0-9_]{3,20}$/.test(value.username.trim().replace(/^@+/, '').toLowerCase())
    && typeof value.age === 'number'
    && Number.isInteger(value.age)
    && value.age >= 13
    && value.age <= 26
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'origin_not_allowed' })
  if (!validBody(req.body)) return res.status(400).json({ error: 'invalid_registration_data' })

  const config = getAppwriteServerConfig()
  const databaseId = getAppwriteDatabaseId()
  if (!config || !databaseId) return res.status(503).json({ error: 'appwrite_registration_not_configured' })

  const email = req.body.email.trim().toLowerCase()
  const username = req.body.username.trim().replace(/^@+/, '').toLowerCase()
  const age = req.body.age

  const usernameQuery = `equal("username", [${JSON.stringify(username)}])`
  const existing = await appwriteServerRequest(
    config,
    `tablesdb/${encodeURIComponent(databaseId)}/tables/profiles/rows?queries[]=${encodeURIComponent(usernameQuery)}`,
    { useApiKey: true },
  )
  if (!existing.ok) return res.status(503).json({ error: 'appwrite_profile_store_unavailable' })
  if (Array.isArray(existing.data?.rows) && existing.data.rows.length > 0) {
    return res.status(409).json({ error: 'username_unavailable' })
  }

  const userId = crypto.randomUUID()
  const created = await appwriteServerRequest(config, 'account', {
    method: 'POST',
    body: { userId, email, password: req.body.password, name: username },
  })
  if (!created.ok) {
    if (created.status === 409) return res.status(409).json({ error: 'email_or_account_already_exists' })
    if (created.status === 400) return res.status(400).json({ error: 'registration_rejected' })
    return res.status(503).json({ error: 'appwrite_account_creation_unavailable' })
  }

  const profile = await appwriteServerRequest(
    config,
    `tablesdb/${encodeURIComponent(databaseId)}/tables/profiles/rows`,
    {
      method: 'POST',
      useApiKey: true,
      body: {
        rowId: userId,
        data: {
          id: userId,
          username,
          display_name: username,
          age,
          is_private: false,
          gallery_urls: '[]',
        },
        permissions: [`read("user:${userId}")`, `update("user:${userId}")`],
      },
    },
  )

  if (!profile.ok) {
    await appwriteServerRequest(config, `users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      useApiKey: true,
    })
    if (profile.status === 409) return res.status(409).json({ error: 'username_unavailable' })
    return res.status(503).json({ error: 'appwrite_profile_creation_failed' })
  }

  // Appwrite requires an authenticated account to request the verification email.
  // Create a short-lived session only for that request, then revoke it: an
  // unverified account must never receive an application session cookie.
  const session = await appwriteServerRequest(config, 'account/sessions/email', {
    method: 'POST',
    body: { email, password: req.body.password },
  })
  if (!session.ok || typeof session.data?.secret !== 'string') {
    return res.status(201).json({
      accountCreated: true,
      authenticated: false,
      verificationRequired: true,
      verificationEmailSent: false,
    })
  }

  const origin = new URL(req.headers.origin as string).origin
  const verification = await appwriteServerRequest(config, 'account/verification', {
    method: 'POST',
    sessionSecret: session.data.secret,
    body: { url: `${origin}/auth/verify` },
  })
  await appwriteServerRequest(config, 'account/sessions/current', {
    method: 'DELETE',
    sessionSecret: session.data.secret,
  })

  return res.status(201).json({
    accountCreated: true,
    authenticated: false,
    verificationRequired: true,
    verificationEmailSent: verification.ok,
  })
}
