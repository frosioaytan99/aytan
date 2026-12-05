import type { NextApiRequest, NextApiResponse } from 'next'
import {
  appwriteServerRequest,
  getAppwriteDatabaseId,
  getAppwriteDatabaseId,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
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
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const config = getAppwriteServerConfig()
  const databaseId = getAppwriteDatabaseId()
  if (!config || !databaseId) return res.status(503).json({ error: 'appwrite_profile_not_configured' })

  const secret = readCookie(req, getAppwriteSessionCookieName(config.projectId))
  if (!secret) return res.status(401).json({ error: 'unauthenticated' })

  const account = await appwriteServerRequest(config, 'account', { sessionSecret: secret })
  const userId = typeof account.data?.$id === 'string' ? account.data.$id : ''
  if (!account.ok || !userId || account.data?.emailVerification !== true) {
    return res.status(401).json({ error: 'unauthenticated_or_unverified' })
  }

  const profile = await appwriteServerRequest(
    config,
    `tablesdb/${encodeURIComponent(databaseId)}/tables/profiles/rows/${encodeURIComponent(userId)}`,
    { useApiKey: true },
  )
  if (!profile.ok || !profile.data?.$id) {
    if (profile.status === 404) return res.status(404).json({ error: 'profile_not_found' })
    return res.status(503).json({ error: 'profile_store_unavailable' })
  }

  // Appwrite TablesDB returns row columns at the top level (not inside `data`).
  // Keep the nested fallback for compatibility with older/custom response wrappers.
  const row = profile.data
  const data = row.data && typeof row.data === 'object' ? row.data : row
  return res.status(200).json({
    user: { id: userId, email: account.data.email || '' },
    profile: {
      id: userId,
      username: typeof data.username === 'string' ? data.username : '',
      display_name: typeof data.display_name === 'string' ? data.display_name : '',
      avatar_url: typeof data.avatar_url === 'string' ? data.avatar_url : null,
      age: Number.isInteger(data.age) ? data.age : null,
    },
  })
}
