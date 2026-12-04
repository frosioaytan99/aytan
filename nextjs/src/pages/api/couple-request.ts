import type { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { getAccountStatus } from '../../lib/accountAccess'
import { consumeApiRateLimit } from '../../lib/rateLimit'

export const config = { api: { bodyParser: { sizeLimit: '10kb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' })
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !anon || !service) return res.status(503).json({ error: 'not_configured' })
  const header = req.headers.authorization || ''
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return res.status(401).json({ error: 'authentication_required' })
  try {
    const auth = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: authData, error: authError } = await auth.auth.getUser(token)
    if (authError || !authData.user) return res.status(401).json({ error: 'invalid_session' })
    const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
    const accountStatus = await getAccountStatus(db, authData.user.id)
    if (accountStatus === 'unavailable') return res.status(503).json({ error: 'account_status_check_unavailable' })
    if (accountStatus === 'suspended') return res.status(403).json({ error: 'account_suspended' })
    const uid = authData.user.id
    const rateAllowed = await consumeApiRateLimit(db, 'couple-request:' + uid, 12, 60)
    if (rateAllowed === null) return res.status(503).json({ error: 'rate_limit_check_unavailable' })
    if (!rateAllowed) return res.status(429).json({ error: 'rate_limit_exceeded', retry_after_seconds: 60 })
    const action = req.body?.action
    if (action === 'my-status') {
      const { data: row, error } = await db.from('couple_requests').select('id,sender_id,recipient_id,status,created_at,updated_at').eq('status', 'accepted').or('sender_id.eq.'+uid+',recipient_id.eq.'+uid).order('updated_at', { ascending: false }).limit(1).maybeSingle()
      if (error) return res.status(503).json({ error: 'status_check_failed' })
      if (!row) return res.status(200).json({ status: 'none' })
      const partnerId = row.sender_id === uid ? row.recipient_id : row.sender_id
      const { data: partner, error: partnerError } = await db.from('profiles').select('id,display_name,username,avatar_url').eq('id', partnerId).maybeSingle()
      if (partnerError || !partner) return res.status(503).json({ error: 'partner_profile_unavailable' })
      return res.status(200).json({ status: 'accepted', relationship: { id: row.id, since: row.updated_at || row.created_at, partner } })
    }
    if (action === 'status') {
      const recipient = String(req.body?.recipient_id || '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(recipient) || recipient === uid) return res.status(400).json({ error: 'invalid_recipient' })
      const { data: row, error } = await db.from('couple_requests').select('id,sender_id,recipient_id,status,created_at,updated_at').or('and(sender_id.eq.'+uid+',recipient_id.eq.'+recipient+'),and(sender_id.eq.'+recipient+',recipient_id.eq.'+uid+')').order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (error) return res.status(503).json({ error: 'status_check_failed' })
      if (!row) return res.status(200).json({ status: 'none' })
      if (row.status === 'accepted') {
        const partnerId = row.sender_id === uid ? row.recipient_id : row.sender_id
        const { data: partner, error: partnerError } = await db.from('profiles').select('id,display_name,username,avatar_url').eq('id', partnerId).maybeSingle()
        if (partnerError || !partner) return res.status(503).json({ error: 'partner_profile_unavailable' })
        return res.status(200).json({ status: 'accepted', request_id: row.id, relationship: { id: row.id, since: row.updated_at || row.created_at, partner } })
      }
      if (row.status === 'pending') return res.status(200).json({ status: row.sender_id === uid ? 'pending' : 'incoming', request_id: row.id })
      return res.status(200).json({ status: 'none' })
    }
    if (action === 'end') {
      const recipient = String(req.body?.recipient_id || '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(recipient) || recipient === uid) return res.status(400).json({ error: 'invalid_recipient' })
      const { data: relationship, error: findError } = await db.from('couple_requests').select('id,sender_id,recipient_id').eq('status', 'accepted').or('and(sender_id.eq.'+uid+',recipient_id.eq.'+recipient+'),and(sender_id.eq.'+recipient+',recipient_id.eq.'+uid+')').limit(1).maybeSingle()
      if (findError) return res.status(503).json({ error: 'relationship_check_failed' })
      if (!relationship) return res.status(404).json({ error: 'relationship_not_found' })
      const { error: deleteError } = await db.from('couple_requests').delete().eq('id', relationship.id).eq('status', 'accepted')
      if (deleteError) return res.status(503).json({ error: 'end_failed' })
      const { data: profile } = await db.from('profiles').select('display_name,username').eq('id', uid).maybeSingle()
      const name = profile?.display_name || profile?.username || 'Un membre'
      await db.from('notifications').insert({ user_id: recipient, actor_id: uid, type: 'couple_ended', title: 'Fin de votre relation', body: name+' a mis fin à votre relation.', link: '/profile?id='+uid })
      return res.status(200).json({ ok: true, status: 'ended' })
    }
    if (action === 'request') {
      const recipient = String(req.body?.recipient_id || '')
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(recipient) || recipient === uid) return res.status(400).json({ error: 'invalid_recipient' })
      const { data: people, error: peopleError } = await db.from('profiles').select('id').in('id', [uid, recipient])
      if (peopleError || people?.length !== 2) return res.status(404).json({ error: 'profile_not_found' })
      const { data: block, error: blockError } = await db.from('blocks').select('blocker_id').or('and(blocker_id.eq.'+uid+',blocked_id.eq.'+recipient+'),and(blocker_id.eq.'+recipient+',blocked_id.eq.'+uid+')').limit(1)
      if (blockError) return res.status(503).json({ error: 'block_check_failed' })
      if (block?.length) return res.status(403).json({ error: 'blocked' })
      const { data: existing, error: existingError } = await db.from('couple_requests').select('id,status,sender_id,recipient_id').or('and(sender_id.eq.'+uid+',recipient_id.eq.'+recipient+'),and(sender_id.eq.'+recipient+',recipient_id.eq.'+uid+')').order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (existingError) return res.status(503).json({ error: 'request_status_check_failed' })
      if (existing?.status === 'accepted') return res.status(409).json({ error: 'already_couple' })
      // If both members have requested each other, treat the reciprocal request as mutual consent.
      if (existing?.status === 'pending' && existing.sender_id !== uid) {
        const { data: active, error: activeError } = await db.from('couple_requests').select('id').eq('status', 'accepted').or('sender_id.eq.'+uid+',recipient_id.eq.'+uid+',sender_id.eq.'+recipient+',recipient_id.eq.'+recipient).limit(1)
        if (activeError) return res.status(503).json({ error: 'couple_status_check_failed' })
        if (active?.length) return res.status(409).json({ error: 'already_in_couple' })
        const { error: acceptError } = await db.from('couple_requests').update({ status: 'accepted', updated_at: new Date().toISOString() }).eq('id', existing.id).eq('status', 'pending')
        if (acceptError) return res.status(503).json({ error: 'mutual_acceptance_failed' })
        const { data: profile } = await db.from('profiles').select('display_name,username').eq('id', uid).maybeSingle()
        const name = profile?.display_name || profile?.username || 'Un membre'
        const { error: noticeError } = await db.from('notifications').insert({ user_id: existing.sender_id, actor_id: uid, type: 'couple_response', title: 'Vous êtes en couple 💞', body: name+' a également envoyé une demande. Vous êtes maintenant en couple.', link: '/profile?id='+uid })
        if (noticeError) return res.status(503).json({ error: 'mutual_notification_failed', request_id: existing.id })
        const { data: partner } = await db.from('profiles').select('id,display_name,username,avatar_url').eq('id', recipient).maybeSingle()
        return res.status(200).json({ ok: true, status: 'accepted', mutual: true, request_id: existing.id, relationship: { id: existing.id, since: new Date().toISOString(), partner } })
      }
      const requestId = existing?.status === 'pending' ? existing.id : null
      let rowId = requestId
      if (!rowId) {
        const { data: row, error } = await db.from('couple_requests').insert({ sender_id: uid, recipient_id: recipient }).select('id').single()
        if (error || !row) return res.status(503).json({ error: 'request_failed' })
        rowId = row.id
      }
      const notificationLink = '/notifications?couple_request='+rowId
      const { data: priorNotice, error: noticeCheckError } = await db.from('notifications').select('id').eq('user_id', recipient).eq('type', 'couple_request').eq('link', notificationLink).limit(1).maybeSingle()
      if (noticeCheckError) return res.status(503).json({ error: 'notification_check_failed', request_id: rowId })
      if (!priorNotice) {
        const { data: profile } = await db.from('profiles').select('display_name,username').eq('id', uid).maybeSingle()
        const senderName = profile?.display_name || profile?.username || 'Un membre'
        const { error: noticeError } = await db.from('notifications').insert({ user_id: recipient, actor_id: uid, type: 'couple_request', title: 'Demande pour être en couple 💞', body: senderName+' souhaite être en couple avec toi.', link: notificationLink })
        if (noticeError) return res.status(503).json({ error: 'notification_failed', request_id: rowId })
      }
      return res.status(200).json({ ok: true, request_id: rowId, notification_sent: true, resent: !!requestId })
    }
    if (action === 'cancel') {
      const recipient = String(req.body?.recipient_id || '')
      if (!/^[0-9a-f-]{36}$/i.test(recipient) || recipient === uid) return res.status(400).json({ error: 'invalid_recipient' })
      const { data: pending, error: findError } = await db.from('couple_requests').select('id').eq('sender_id', uid).eq('recipient_id', recipient).eq('status', 'pending').order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (findError || !pending) return res.status(404).json({ error: 'pending_request_not_found' })
      const { error: deleteError } = await db.from('couple_requests').delete().eq('id', pending.id).eq('sender_id', uid).eq('status', 'pending')
      if (deleteError) return res.status(503).json({ error: 'cancel_failed' })
      await db.from('notifications').delete().eq('user_id', recipient).eq('type', 'couple_request').like('link', '%couple_request=' + pending.id)
      return res.status(200).json({ ok: true, cancelled: true })
    }
    if (action === 'respond') {
      const requestId = String(req.body?.request_id || '')
      const answer = req.body?.answer
      if (!/^[0-9a-f-]{36}$/i.test(requestId) || !['accepted','declined'].includes(answer)) return res.status(400).json({ error: 'invalid_response' })
      const { data: request, error: requestError } = await db.from('couple_requests').select('*').eq('id', requestId).eq('recipient_id', uid).eq('status','pending').maybeSingle()
      if (requestError || !request) return res.status(404).json({ error: 'request_not_found' })
      if (answer === 'accepted') {
        const { data: block, error: blockError } = await db.from('blocks').select('blocker_id')
          .or('and(blocker_id.eq.'+uid+',blocked_id.eq.'+request.sender_id+'),and(blocker_id.eq.'+request.sender_id+',blocked_id.eq.'+uid+')').limit(1)
        if (blockError) return res.status(503).json({ error: 'block_check_failed' })
        if (block?.length) return res.status(403).json({ error: 'blocked' })
        const { data: active, error: activeError } = await db.from('couple_requests').select('id').eq('status','accepted').or('sender_id.eq.'+uid+',recipient_id.eq.'+uid+',sender_id.eq.'+request.sender_id+',recipient_id.eq.'+request.sender_id).limit(1)
        if (activeError) return res.status(503).json({ error: 'couple_status_check_failed' })
        if (active?.length) return res.status(409).json({ error: 'already_in_couple' })
      }
      const { error } = await db.from('couple_requests').update({ status: answer, updated_at: new Date().toISOString() }).eq('id',requestId).eq('recipient_id',uid).eq('status','pending')
      if (error) return res.status(503).json({ error: 'response_failed' })
      const { data: profile } = await db.from('profiles').select('display_name,username').eq('id',uid).maybeSingle()
      const name = profile?.display_name || profile?.username || 'Un membre'
      await db.from('notifications').insert({ user_id: request.sender_id, actor_id: uid, type: 'couple_response', title: answer === 'accepted' ? 'Demande acceptée 💞' : 'Demande refusée', body: answer === 'accepted' ? name+' a accepté ta demande.' : name+' a refusé ta demande.', link: '/profile?id='+uid })
      if (answer === 'accepted') {
        const { data: partner } = await db.from('profiles').select('id,display_name,username,avatar_url').eq('id', request.sender_id).maybeSingle()
        const { data: acceptedRow } = await db.from('couple_requests').select('id,created_at,updated_at').eq('id', requestId).maybeSingle()
        return res.status(200).json({ ok: true, status: answer, relationship: { id: requestId, since: acceptedRow?.updated_at || acceptedRow?.created_at || new Date().toISOString(), partner } })
      }
      return res.status(200).json({ ok: true, status: answer })
    }
    return res.status(400).json({ error: 'invalid_action' })
  } catch {
    return res.status(500).json({ error: 'unexpected_error' })
  }
}
