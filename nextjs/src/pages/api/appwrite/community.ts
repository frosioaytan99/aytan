import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID } from 'crypto'
import {
  appwriteServerRequest,
  getAppwriteDatabaseId,
  getAppwriteServerConfig,
  getAppwriteSessionCookieName,
  isSameOriginRequest,
} from '../../../lib/appwriteServer'

const DATABASE = getAppwriteDatabaseId()
const TABLES = { profiles: 'profiles', friends: 'friend_requests', messages: 'messages', blocks: 'blocks' } as const
type Row = Record<string, any>

function normalizeRow(row: Row): Row {
  const fields = row?.data && typeof row.data === 'object' ? row.data as Row : row
  return { ...fields, $id: row?.$id || fields?.$id, $permissions: row?.$permissions || fields?.$permissions }
}

function cookie(req: NextApiRequest, name: string) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i >= 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()) } catch { return '' }
    }
  }
  return ''
}
function query(method: string, attribute?: string, values?: unknown[]) {
  return JSON.stringify({ method, ...(attribute ? { attribute } : {}), ...(values ? { values } : {}) })
}
async function list(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, table: string, queries: string[], limit = 100) {
  const params = new URLSearchParams()
  for (const item of queries) params.append('queries[]', item)
  params.append('queries[]', query('limit', undefined, [limit]))
  params.append('total', 'false')
  const result = await appwriteServerRequest(config, `tablesdb/${encodeURIComponent(DATABASE)}/tables/${encodeURIComponent(table)}/rows?${params.toString()}`, { useApiKey: true })
  if (!result.ok) throw new Error(result.status === 0 ? 'Appwrite indisponible' : 'Lecture Appwrite impossible')
  return Array.isArray(result.data?.rows) ? (result.data.rows as Row[]).map(normalizeRow) : []
}
async function getRow(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, table: string, id: string) {
  const result = await appwriteServerRequest(config, `tablesdb/${encodeURIComponent(DATABASE)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`, { useApiKey: true })
  return result.ok && result.data && typeof result.data === 'object' ? { ...result, data: normalizeRow(result.data) } : result
}
async function createRow(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, table: string, data: Row, permissions: string[]) {
  const rowId = randomUUID()
  return appwriteServerRequest(config, `tablesdb/${encodeURIComponent(DATABASE)}/tables/${encodeURIComponent(table)}/rows`, {
    method: 'POST', useApiKey: true,
    body: { rowId, data: { ...data, id: rowId }, permissions },
  })
}
async function updateRow(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, table: string, id: string, data: Row) {
  return appwriteServerRequest(config, `tablesdb/${encodeURIComponent(DATABASE)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`, {
    method: 'PATCH', useApiKey: true, body: { data },
  })
}
async function deleteRow(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, table: string, id: string) {
  return appwriteServerRequest(config, `tablesdb/${encodeURIComponent(DATABASE)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`, { method: 'DELETE', useApiKey: true })
}
function canReadProfile(row: Row, viewerId: string) {
  return row.id === viewerId || row.is_private !== true
}
function pairMatches(row: Row, a: string, b: string) {
  return (row.sender_id === a && row.recipient_id === b) || (row.sender_id === b && row.recipient_id === a)
}
function safeProfile(row: Row) {
  return { id: row.id, username: row.username || '', display_name: row.display_name || '', avatar_url: row.avatar_url || null, bio: row.bio || '', age: Number.isInteger(row.age) ? row.age : null }
}
function safeMessage(row: Row, person?: Row) {
  return { id: row.$id || row.id, sender: row.sender, recipient: row.recipient, subject: row.subject || null, body: row.body || null, created_at: row.created_at, is_read: row.is_read === true, attachment_type: null, person: person || null }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Vary', 'Cookie')
  const config = getAppwriteServerConfig()
  if (!config || !DATABASE) return res.status(503).json({ error: 'appwrite_not_configured' })
  const secret = cookie(req, getAppwriteSessionCookieName(config.projectId))
  if (!secret) return res.status(401).json({ error: 'unauthenticated' })
  const account = await appwriteServerRequest(config, 'account', { sessionSecret: secret })
  const uid = typeof account.data?.$id === 'string' ? account.data.$id : ''
  if (!account.ok || !uid || account.data?.emailVerification !== true) return res.status(401).json({ error: 'unauthenticated_or_unverified' })

  try {
    if (req.method === 'GET') {
      const own = await getRow(config, TABLES.profiles, uid)
      if (!own.ok || !own.data?.$id) return res.status(404).json({ error: 'profile_not_found' })
      const [sent, received, sentMessages, receivedMessages, blockedByMe, blockedMe] = await Promise.all([
        list(config, TABLES.friends, [query('equal', 'sender_id', [uid])]),
        list(config, TABLES.friends, [query('equal', 'recipient_id', [uid])]),
        list(config, TABLES.messages, [query('equal', 'sender', [uid])]),
        list(config, TABLES.messages, [query('equal', 'recipient', [uid])]),
        list(config, TABLES.blocks, [query('equal', 'blocker_id', [uid])]),
        list(config, TABLES.blocks, [query('equal', 'blocked_id', [uid])]),
      ])
      const friendRows = [...sent, ...received]
      const messages = [...sentMessages, ...receivedMessages]
        .filter((row, index, all) => all.findIndex(x => (x.$id || x.id) === (row.$id || row.id)) === index)
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
        .slice(0, 100)
      const blocked = new Set([...blockedByMe.map(r => r.blocked_id), ...blockedMe.map(r => r.blocker_id)])
      const ids = [...new Set([...friendRows.map(r => r.sender_id === uid ? r.recipient_id : r.sender_id), ...messages.map(r => r.sender === uid ? r.recipient : r.sender)])]
        .filter(id => id && !blocked.has(id))
      const people = ids.length ? await list(config, TABLES.profiles, [query('equal', 'id', ids)], Math.min(ids.length, 100)) : []
      const acceptedIds = new Set(friendRows.filter(r => r.status === 'accepted').map(r => r.sender_id === uid ? r.recipient_id : r.sender_id))
      const profiles = Object.fromEntries(people.filter(p => p.id === uid || p.is_private !== true || acceptedIds.has(p.id)).map(p => [p.id, safeProfile(p)]))
      const visibleFriends = friendRows.filter(r => !blocked.has(r.sender_id === uid ? r.recipient_id : r.sender_id))
        .map(r => ({ id: r.$id || r.id, sender_id: r.sender_id, recipient_id: r.recipient_id, status: r.status, created_at: r.created_at, person: profiles[r.sender_id === uid ? r.recipient_id : r.sender_id] || null }))
      const visibleMessages = messages.filter(m => { const other = m.sender === uid ? m.recipient : m.sender; return !blocked.has(other) && acceptedIds.has(other) }).map(m => safeMessage(m, profiles[m.sender === uid ? m.recipient : m.sender]))
      return res.status(200).json({ user: { id: uid, email: account.data.email || '' }, profile: safeProfile(own.data), friends: visibleFriends, messages: visibleMessages, limitedMode: true })
    }

    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return res.status(405).json({ error: 'method_not_allowed' }) }
    if (!isSameOriginRequest(req)) return res.status(403).json({ error: 'invalid_origin' })
    const body = req.body && typeof req.body === 'object' ? req.body as Row : {}
    const action = typeof body.action === 'string' ? body.action : ''
    const now = new Date().toISOString()

    if (action === 'request_friend') {
      let target = typeof body.target_id === 'string' ? body.target_id : ''
      if (!target && typeof body.target_username === 'string') {
        const username = body.target_username.trim().replace(/^@+/, '').toLowerCase()
        if (!/^[a-z0-9_]{3,20}$/.test(username)) return res.status(400).json({ error: 'invalid_recipient' })
        const matches = await list(config, TABLES.profiles, [query('equal', 'username', [username])], 2)
        target = typeof matches[0]?.id === 'string' ? matches[0].id : ''
      }
      if (!target || target === uid) return res.status(400).json({ error: 'invalid_recipient' })
      const profile = await getRow(config, TABLES.profiles, target)
      if (!profile.ok || !profile.data?.$id) return res.status(404).json({ error: 'member_not_found' })
      const recentRequests = await list(config, TABLES.friends, [query('equal', 'sender_id', [uid]), query('greaterThanEqual', 'created_at', [new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()])], 21)
      if (recentRequests.length >= 20) return res.status(429).json({ error: 'friend_request_rate_limited' })
      const [sent, received, blocks] = await Promise.all([
        list(config, TABLES.friends, [query('equal', 'sender_id', [uid]), query('equal', 'recipient_id', [target])]),
        list(config, TABLES.friends, [query('equal', 'sender_id', [target]), query('equal', 'recipient_id', [uid])]),
        list(config, TABLES.blocks, [query('equal', 'blocker_id', [uid]), query('equal', 'blocked_id', [target])]),
      ])
      const reverseBlocks = await list(config, TABLES.blocks, [query('equal', 'blocker_id', [target]), query('equal', 'blocked_id', [uid])])
      if (blocks.length || reverseBlocks.length) return res.status(403).json({ error: 'member_unavailable' })
      const existing = [...sent, ...received].find(r => r.status === 'accepted' || r.status === 'pending')
      if (existing) return res.status(409).json({ error: existing.status === 'accepted' ? 'already_friends' : 'request_exists' })
      const created = await createRow(config, TABLES.friends, { id: randomUUID(), sender_id: uid, recipient_id: target, status: 'pending', created_at: now, updated_at: now }, [`read("user:${uid}")`, `read("user:${target}")`, `update("user:${target}")`])
      if (!created.ok) return res.status(503).json({ error: 'friend_request_failed' })
      return res.status(201).json({ ok: true })
    }

    if (action === 'answer_friend') {
      const id = typeof body.request_id === 'string' ? body.request_id : ''
      const answer = body.answer === 'accepted' ? 'accepted' : body.answer === 'declined' ? 'declined' : ''
      if (!id || !answer) return res.status(400).json({ error: 'invalid_request' })
      const row = await getRow(config, TABLES.friends, id)
      if (!row.ok || !row.data?.$id || row.data.recipient_id !== uid || row.data.status !== 'pending') return res.status(404).json({ error: 'request_not_found' })
      if (answer === 'accepted') {
        const [blockedByMe, blockedMe] = await Promise.all([
          list(config, TABLES.blocks, [query('equal', 'blocker_id', [uid]), query('equal', 'blocked_id', [row.data.sender_id])]),
          list(config, TABLES.blocks, [query('equal', 'blocker_id', [row.data.sender_id]), query('equal', 'blocked_id', [uid])]),
        ])
        if (blockedByMe.length || blockedMe.length) return res.status(403).json({ error: 'member_unavailable' })
      }
      const changed = await updateRow(config, TABLES.friends, id, { status: answer, updated_at: now })
      return changed.ok ? res.status(200).json({ ok: true }) : res.status(503).json({ error: 'friend_request_update_failed' })
    }

    if (action === 'remove_friend') {
      const id = typeof body.request_id === 'string' ? body.request_id : ''
      if (!id) return res.status(400).json({ error: 'invalid_request' })
      const row = await getRow(config, TABLES.friends, id)
      if (!row.ok || !row.data?.$id || (row.data.sender_id !== uid && row.data.recipient_id !== uid)) return res.status(404).json({ error: 'friend_not_found' })
      const deleted = await deleteRow(config, TABLES.friends, id)
      return deleted.ok ? res.status(200).json({ ok: true }) : res.status(503).json({ error: 'friend_remove_failed' })
    }

    if (action === 'send_message') {
      const target = typeof body.target_id === 'string' ? body.target_id : ''
      const message = typeof body.message === 'string' ? body.message.trim() : ''
      if (!target || target === uid || !message || message.length > 3000) return res.status(400).json({ error: 'invalid_message' })
      const recentMessages = await list(config, TABLES.messages, [query('equal', 'sender', [uid]), query('greaterThanEqual', 'created_at', [new Date(Date.now() - 60 * 1000).toISOString()])], 11)
      if (recentMessages.length >= 10) return res.status(429).json({ error: 'message_rate_limited' })
      const [friendA, friendB, blockA, blockB] = await Promise.all([
        list(config, TABLES.friends, [query('equal', 'sender_id', [uid]), query('equal', 'recipient_id', [target]), query('equal', 'status', ['accepted'])]),
        list(config, TABLES.friends, [query('equal', 'sender_id', [target]), query('equal', 'recipient_id', [uid]), query('equal', 'status', ['accepted'])]),
        list(config, TABLES.blocks, [query('equal', 'blocker_id', [uid]), query('equal', 'blocked_id', [target])]),
        list(config, TABLES.blocks, [query('equal', 'blocker_id', [target]), query('equal', 'blocked_id', [uid])]),
      ])
      if ((!friendA.length && !friendB.length) || blockA.length || blockB.length) return res.status(403).json({ error: 'friendship_required' })
      const created = await createRow(config, TABLES.messages, { id: randomUUID(), sender: uid, recipient: target, subject: typeof body.subject === 'string' ? body.subject.slice(0, 100) : 'Message', body: message, is_read: false, is_flagged: false, created_at: now, updated_at: now }, [`read("user:${uid}")`, `read("user:${target}")`, `update("user:${target}")`])
      if (!created.ok) return res.status(503).json({ error: 'message_send_failed' })
      return res.status(201).json({ ok: true })
    }

    if (action === 'mark_read') {
      const id = typeof body.message_id === 'string' ? body.message_id : ''
      if (!id) return res.status(400).json({ error: 'invalid_message' })
      const row = await getRow(config, TABLES.messages, id)
      if (!row.ok || !row.data?.$id || row.data.recipient !== uid) return res.status(404).json({ error: 'message_not_found' })
      const changed = await updateRow(config, TABLES.messages, id, { is_read: true, updated_at: now })
      return changed.ok ? res.status(200).json({ ok: true }) : res.status(503).json({ error: 'message_update_failed' })
    }

    return res.status(400).json({ error: 'unknown_action' })
  } catch {
    return res.status(503).json({ error: 'appwrite_community_unavailable' })
  }
}
