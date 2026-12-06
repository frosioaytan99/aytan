import type { NextApiRequest, NextApiResponse } from 'next'
import { createHmac, timingSafeEqual } from 'crypto'
import { auth0 } from '../../../lib/auth0'
import { appwriteServerRequest, getAppwriteServerConfig } from '../../../lib/appwriteServer'

const LINK_COOKIE = 'weshbien2_auth0_link'

function readCookie(req: NextApiRequest, name: string): string {
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=')
    if (index < 0 || part.slice(0, index).trim() !== name) continue
    try { return decodeURIComponent(part.slice(index + 1).trim()) } catch { return '' }
  }
  return ''
}

function clearCookie(res: NextApiResponse) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : ''
  res.setHeader('Set-Cookie', `${LINK_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure}`)
}

function verifyState(value: string): { userId: string } | null {
  const [payload, signature, extra] = value.split('.')
  if (!payload || !signature || extra) return null
  const secret = process.env.AUTH0_SECRET
  if (!secret || secret.length < 32) return null
  const expected = createHmac('sha256', secret).update(payload).digest()
  let supplied: Buffer
  try { supplied = Buffer.from(signature, 'base64url') } catch { return null }
  if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return null
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    if (typeof data.userId !== 'string' || !/^[A-Za-z0-9._-]{1,36}$/.test(data.userId)) return null
    if (!Number.isInteger(data.expiresAt) || data.expiresAt < Math.floor(Date.now() / 1000)) return null
    return { userId: data.userId }
  } catch { return null }
}

function redirectError(res: NextApiResponse, code: string) {
  clearCookie(res)
  return res.redirect(303, '/appwrite-community?auth0=' + encodeURIComponent(code))
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).end()
  }

  const state = verifyState(readCookie(req, LINK_COOKIE))
  if (!state) return redirectError(res, 'link_expired')

  const session = await auth0.getSession(req)
  const identity = session?.user as ({ sub?: string } | undefined)
  if (!identity?.sub) return redirectError(res, 'auth0_authentication_required')

  const config = getAppwriteServerConfig()
  if (!config) return redirectError(res, 'appwrite_unavailable')

  const account = await appwriteServerRequest(config, 'users/' + encodeURIComponent(state.userId), { useApiKey: true })
  if (!account.ok || typeof account.data?.$id !== 'string') {
    return redirectError(res, 'appwrite_account_unavailable')
  }
  const linkedUsers = await appwriteServerRequest(config,
    'users?queries[]=' + encodeURIComponent('equal("prefs.weshbien2_auth0_sub", [' + JSON.stringify(identity.sub) + '])') + '&total=false',
    { useApiKey: true },
  )
  if (!linkedUsers.ok) return redirectError(res, 'link_check_failed')
  const existingLinks = Array.isArray(linkedUsers.data?.users) ? linkedUsers.data.users : []
  if (existingLinks.some((user: any) => user.$id !== state.userId && user.prefs?.weshbien2_auth0_sub === identity.sub)) {
    return redirectError(res, 'already_linked')
  }

  const prefs = account.data.prefs && typeof account.data.prefs === 'object' ? account.data.prefs : {}
  const linkedSub = typeof prefs.weshbien2_auth0_sub === 'string' ? prefs.weshbien2_auth0_sub : ''
  if (linkedSub && linkedSub !== identity.sub) return redirectError(res, 'already_linked')

  const updated = await appwriteServerRequest(config, 'users/' + encodeURIComponent(state.userId) + '/prefs', {
    method: 'PATCH',
    useApiKey: true,
    body: { prefs: { ...prefs, weshbien2_auth0_sub: identity.sub } },
  })
  if (!updated.ok) return redirectError(res, 'link_failed')

  clearCookie(res)
  return res.redirect(303, '/appwrite-community?auth0=linked')
}
