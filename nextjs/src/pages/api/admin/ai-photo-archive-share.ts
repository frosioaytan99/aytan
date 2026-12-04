import type { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { getAccountStatus } from '../../../lib/accountAccess'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !anon || !service) return res.status(503).json({ error: 'photo_share_not_configured' })

  const header = req.headers.authorization || ''
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return res.status(401).json({ error: 'authentication_required' })

  try {
    const auth = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: authData, error: authError } = await auth.auth.getUser(token)
    if (authError || !authData.user) return res.status(401).json({ error: 'invalid_session' })

    const moderatorId = authData.user.id
    const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
    const accountStatus = await getAccountStatus(db, moderatorId)
    if (accountStatus === 'unavailable') return res.status(503).json({ error: 'account_status_check_unavailable' })
    if (accountStatus === 'suspended') return res.status(403).json({ error: 'account_suspended' })
    const { data: role, error: roleError } = await db.from('user_roles').select('role').eq('user_id', moderatorId).maybeSingle()
    if (roleError) return res.status(503).json({ error: 'role_check_failed' })
    if (!['admin', 'moderator'].includes(role?.role || '')) return res.status(403).json({ error: 'moderator_access_required' })

    const logId = typeof req.body?.log_id === 'string' ? req.body.log_id : ''
    const username = typeof req.body?.recipient_username === 'string' ? req.body.recipient_username.trim().replace(/^@/, '').slice(0, 40) : ''
    if (!UUID_RE.test(logId) || !/^[a-zA-Z0-9_.-]{2,40}$/.test(username)) {
      return res.status(400).json({ error: 'invalid_share_request' })
    }

    const { data: log, error: logError } = await db.from('ai_moderation_logs')
      .select('id,user_id,image_path,allowed,decision,categories,context')
      .eq('id', logId).maybeSingle()
    if (logError) return res.status(503).json({ error: 'archive_lookup_failed' })
    if (!log?.image_path) return res.status(404).json({ error: 'archived_photo_not_found' })
    if (log.allowed !== true || log.decision === 'rejected') {
      return res.status(409).json({ error: 'photo_not_approved_for_sharing', message: 'Cette photo doit d’abord être autorisée dans le centre de modération.' })
    }
    const categories = log.categories && typeof log.categories === 'object' ? log.categories : {}
    if (categories['sexual/minors'] === true) return res.status(403).json({ error: 'photo_cannot_be_shared' })

    const { data: recipient, error: recipientError } = await db.from('profiles')
      .select('id,username').eq('username', username).maybeSingle()
    if (recipientError) return res.status(503).json({ error: 'recipient_lookup_failed' })
    if (!recipient?.id || recipient.id === moderatorId) return res.status(404).json({ error: 'recipient_not_found' })

    const { data: friendship, error: friendshipError } = await db.from('friend_requests').select('id')
      .eq('status', 'accepted')
      .or(`and(sender_id.eq.${moderatorId},recipient_id.eq.${recipient.id}),and(sender_id.eq.${recipient.id},recipient_id.eq.${moderatorId})`)
      .maybeSingle()
    if (friendshipError) return res.status(503).json({ error: 'friendship_check_failed' })
    if (!friendship) return res.status(409).json({ error: 'moderator_and_recipient_not_connected' })

    const { data: block, error: blockError } = await db.from('blocks').select('blocker_id')
      .or(`and(blocker_id.eq.${moderatorId},blocked_id.eq.${recipient.id}),and(blocker_id.eq.${recipient.id},blocked_id.eq.${moderatorId})`)
      .maybeSingle()
    if (blockError) return res.status(503).json({ error: 'block_check_failed' })
    if (block) return res.status(409).json({ error: 'messaging_blocked' })

    const { data: suspended, error: suspensionError } = await db.from('account_suspensions').select('user_id')
      .in('user_id', [moderatorId, recipient.id])
    if (suspensionError) return res.status(503).json({ error: 'account_status_check_failed' })
    if (suspended?.length) return res.status(409).json({ error: 'account_suspended' })

    const { data: source, error: sourceError } = await db.storage.from('community-private').download(log.image_path)
    if (sourceError || !source) return res.status(404).json({ error: 'photo_file_not_found' })
    const mime = source.type || 'image/jpeg'
    const extensions: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
    const extension = extensions[mime]
    if (!extension) return res.status(415).json({ error: 'unsupported_image_type' })

    const targetPath = moderatorId + '/' + recipient.id + '/ai-reviewed-' + logId + '-' + Date.now() + '.' + extension
    const { error: uploadError } = await db.storage.from('chat-attachments').upload(targetPath, source, { contentType: mime, upsert: false })
    if (uploadError) return res.status(503).json({ error: 'photo_copy_failed' })

    const { data: message, error: messageError } = await db.from('messages').insert({
      sender: moderatorId,
      recipient: recipient.id,
      subject: 'Photo vérifiée par la modération',
      body: 'Photo issue de l’archive de vérification IA, partagée par un modérateur après contrôle.',
      attachment_path: targetPath,
      attachment_type: 'image',
    }).select('id').single()
    if (messageError || !message) {
      await db.storage.from('chat-attachments').remove([targetPath])
      return res.status(503).json({ error: 'message_create_failed' })
    }

    const context = log.context && typeof log.context === 'object' ? log.context : {}
    const previousShares = Array.isArray(context.moderator_shares) ? context.moderator_shares : []
    const moderatorShares = [...previousShares, {
      moderator_id: moderatorId,
      recipient_id: recipient.id,
      recipient_username: recipient.username,
      message_id: message.id,
      shared_at: new Date().toISOString(),
    }].slice(-20)
    const { error: auditError } = await db.from('ai_moderation_logs')
      .update({ context: { ...context, moderator_shares: moderatorShares } }).eq('id', logId)
    if (auditError) {
      await db.from('messages').delete().eq('id', message.id)
      await db.storage.from('chat-attachments').remove([targetPath])
      return res.status(503).json({ error: 'share_audit_save_failed' })
    }

    return res.status(200).json({ ok: true, message_id: message.id, recipient_username: recipient.username })
  } catch {
    return res.status(500).json({ error: 'photo_share_failed' })
  }
}
