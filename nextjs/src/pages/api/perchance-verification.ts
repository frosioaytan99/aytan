import type { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { getAccountStatus } from '../../lib/accountAccess'
import sharp from 'sharp'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_IMAGE_BYTES = 1024 * 1024
const REVIEW_BASIS = "Le modérateur connaît personnellement cette personne et confirme sa majorité à partir d'informations fiables, indépendantes de son apparence."

export const config = { api: { bodyParser: { sizeLimit: '2mb' } } }

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  if (!['GET', 'POST'].includes(req.method || '')) {
    res.setHeader('Allow', 'GET, POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !anon || !service) return res.status(503).json({ error: 'verification_not_configured' })

  const header = req.headers.authorization || ''
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return res.status(401).json({ error: 'authentication_required' })

  try {
    const auth = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: authData, error: authError } = await auth.auth.getUser(token)
    if (authError || !authData.user) return res.status(401).json({ error: 'invalid_session' })

    const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
    const userId = authData.user.id
    const accountStatus = await getAccountStatus(db, userId)
    if (accountStatus === 'unavailable') return res.status(503).json({ error: 'account_status_check_unavailable' })
    if (accountStatus === 'suspended') return res.status(403).json({ error: 'account_suspended' })
    const { data: role, error: roleError } = await db.from('user_roles').select('role').eq('user_id', userId).maybeSingle()
    if (roleError) return res.status(503).json({ error: 'role_check_failed' })
    const isAdmin = role?.role === 'admin'
    const isStaff = isAdmin || role?.role === 'moderator'

    if (req.method === 'GET') {
      if (req.query.scope === 'moderation') {
        if (!isStaff) return res.status(403).json({ error: 'moderator_access_required' })
        const { data: rows, error } = await db.from('perchance_age_verifications')
          .select('id,user_id,status,invited_by,consented_at,photo_path,created_at')
          .in('status', ['invited', 'pending_review'])
          .order('created_at', { ascending: true })
          .limit(100)
        if (error) return res.status(503).json({ error: 'verification_queue_failed' })
        const ids = Array.from(new Set((rows || []).map(row => row.user_id)))
        const { data: profiles, error: profileError } = ids.length
          ? await db.from('profiles').select('id,username,display_name').in('id', ids)
          : { data: [], error: null }
        if (profileError) return res.status(503).json({ error: 'verification_profiles_failed' })
        const profileMap = new Map((profiles || []).map(profile => [profile.id, profile]))
        const queue = await Promise.all((rows || []).map(async row => {
          let photo_url: string | null = null
          if (row.status === 'pending_review' && row.photo_path) {
            const { data } = await db.storage.from('community-private').createSignedUrl(row.photo_path, 600)
            photo_url = data?.signedUrl || null
          }
          return { ...row, photo_url, user_profile: profileMap.get(row.user_id) || null }
        }))
        return res.status(200).json({ queue })
      }

      const { data: profile, error: profileError } = await db.from('profiles').select('age').eq('id', userId).maybeSingle()
      if (profileError) return res.status(503).json({ error: 'age_check_failed' })
      const ageEligible = Number.isFinite(Number(profile?.age)) && Number(profile?.age) >= 18
      const [{ data: approved, error: approvedError }, { data: latest, error: latestError }] = await Promise.all([
        db.from('perchance_age_verifications').select('id,reviewed_at').eq('user_id', userId).eq('status', 'approved').order('reviewed_at', { ascending: false }).limit(1).maybeSingle(),
        db.from('perchance_age_verifications').select('id,status,created_at,consented_at').eq('user_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle()
      ])
      if (approvedError || latestError) return res.status(503).json({ error: 'verification_status_failed' })
      return res.status(200).json({
        age_eligible: ageEligible,
        verified: ageEligible && (isAdmin || !!approved),
        admin_bypass: ageEligible && isAdmin,
        verified_at: approved?.reviewed_at || null,
        request: latest || null
      })
    }

    const action = typeof req.body?.action === 'string' ? req.body.action : ''

    if (action === 'invite') {
      if (!isStaff) return res.status(403).json({ error: 'moderator_access_required' })
      const username = typeof req.body?.username === 'string' ? req.body.username.trim().replace(/^@/, '').toLowerCase() : ''
      if (!/^[a-z0-9_.-]{2,40}$/.test(username)) return res.status(400).json({ error: 'invalid_username' })
      const { data: target, error: targetError } = await db.from('profiles').select('id,username,age').eq('username', username).maybeSingle()
      if (targetError) return res.status(503).json({ error: 'member_lookup_failed' })
      if (!target) return res.status(404).json({ error: 'member_not_found' })
      if (!Number.isFinite(Number(target.age)) || Number(target.age) < 18) return res.status(403).json({ error: 'member_must_be_18_or_older' })
      if (target.id === userId) return res.status(400).json({ error: 'cannot_invite_self' })
      const { data: approved, error: approvedError } = await db.from('perchance_age_verifications')
        .select('id').eq('user_id', target.id).eq('status', 'approved').limit(1).maybeSingle()
      if (approvedError) return res.status(503).json({ error: 'verification_status_failed' })
      if (approved) return res.status(409).json({ error: 'member_already_verified' })
      const { data: existing, error: existingError } = await db.from('perchance_age_verifications')
        .select('id,status').eq('user_id', target.id).in('status', ['invited', 'pending_review']).maybeSingle()
      if (existingError) return res.status(503).json({ error: 'existing_request_lookup_failed' })
      if (existing) return res.status(409).json({ error: existing.status === 'pending_review' ? 'request_already_pending' : 'invitation_already_sent' })
      const { data: row, error } = await db.from('perchance_age_verifications').insert({
        user_id: target.id, status: 'invited', invited_by: userId
      }).select('id,status,created_at').single()
      if (error || !row) return res.status(503).json({ error: 'invitation_create_failed' })
      return res.status(201).json({ ok: true, request: row, username: target.username })
    }

    if (action === 'submit_photo') {
      const { data: submitterProfile, error: submitterAgeError } = await db.from('profiles').select('age').eq('id', userId).maybeSingle()
      if (submitterAgeError) return res.status(503).json({ error: 'age_check_failed' })
      if (!Number.isFinite(Number(submitterProfile?.age)) || Number(submitterProfile?.age) < 18) return res.status(403).json({ error: 'perchance_requires_age_18' })
      if (req.body?.consent !== true) return res.status(400).json({ error: 'explicit_consent_required' })
      const raw = typeof req.body?.image_base64 === 'string' ? req.body.image_base64 : ''
      const base64 = raw.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '')
      if (!base64 || base64.length > Math.ceil(MAX_IMAGE_BYTES * 1.5)) return res.status(400).json({ error: 'invalid_image' })
      const input = Buffer.from(base64, 'base64')
      if (!input.length || input.length > MAX_IMAGE_BYTES) return res.status(400).json({ error: 'image_too_large' })
      const invitationId = typeof req.body?.invitation_id === 'string' ? req.body.invitation_id : ''
      let requestId = ''
      if (invitationId) {
        if (!UUID_RE.test(invitationId)) return res.status(400).json({ error: 'invalid_invitation' })
        const { data: invitation, error } = await db.from('perchance_age_verifications')
          .select('id,status').eq('id', invitationId).eq('user_id', userId).eq('status', 'invited').maybeSingle()
        if (error) return res.status(503).json({ error: 'invitation_lookup_failed' })
        if (!invitation) return res.status(404).json({ error: 'invitation_not_found' })
        requestId = invitation.id
      } else {
        const { data: approved, error: approvedError } = await db.from('perchance_age_verifications')
          .select('id').eq('user_id', userId).eq('status', 'approved').limit(1).maybeSingle()
        if (approvedError) return res.status(503).json({ error: 'verification_status_failed' })
        if (approved) return res.status(409).json({ error: 'already_verified' })
        const { data: open, error: openError } = await db.from('perchance_age_verifications')
          .select('id,status').eq('user_id', userId).in('status', ['invited', 'pending_review']).maybeSingle()
        if (openError) return res.status(503).json({ error: 'existing_request_lookup_failed' })
        if (open) return res.status(409).json({ error: open.status === 'pending_review' ? 'request_already_pending' : 'invitation_must_be_accepted' })
        const { data: created, error } = await db.from('perchance_age_verifications')
          .insert({ user_id: userId, status: 'invited' }).select('id').single()
        if (error || !created) return res.status(503).json({ error: 'request_create_failed' })
        requestId = created.id
      }

      let normalized: Buffer
      try {
        const metadata = await sharp(input, { limitInputPixels: 16_000_000 }).metadata()
        if (!metadata.format || !['jpeg', 'png', 'webp'].includes(metadata.format)) return res.status(400).json({ error: 'unsupported_image_format' })
        normalized = await sharp(input, { limitInputPixels: 16_000_000 })
          .rotate()
          .resize(640, 640, { fit: 'inside', withoutEnlargement: true })
          .jpeg({ quality: 72, mozjpeg: true })
          .toBuffer()
      } catch {
        return res.status(400).json({ error: 'invalid_image' })
      }

      const path = userId + '/perchance-verification/' + requestId + '.jpg'
      const { error: uploadError } = await db.storage.from('community-private').upload(path, normalized, {
        contentType: 'image/jpeg', upsert: true, cacheControl: '0'
      })
      if (uploadError) return res.status(503).json({ error: 'private_photo_upload_failed' })
      const now = new Date().toISOString()
      const { data: updated, error: updateError } = await db.from('perchance_age_verifications').update({
        status: 'pending_review', consented_at: now, photo_path: path, updated_at: now
      }).eq('id', requestId).eq('user_id', userId).select('id,status,created_at').single()
      if (updateError || !updated) {
        await db.storage.from('community-private').remove([path])
        return res.status(503).json({ error: 'request_submit_failed' })
      }
      return res.status(200).json({ ok: true, request: updated })
    }

    if (action === 'decision') {
      if (!isStaff) return res.status(403).json({ error: 'moderator_access_required' })
      const requestId = typeof req.body?.request_id === 'string' ? req.body.request_id : ''
      const decision = req.body?.decision
      if (!UUID_RE.test(requestId) || !['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'invalid_decision' })
      const { data: row, error: rowError } = await db.from('perchance_age_verifications')
        .select('id,user_id,status,photo_path').eq('id', requestId).eq('status', 'pending_review').maybeSingle()
      if (rowError) return res.status(503).json({ error: 'request_lookup_failed' })
      if (!row) return res.status(404).json({ error: 'pending_request_not_found' })
      if (row.user_id === userId) return res.status(403).json({ error: 'self_approval_forbidden' })
      const attested = req.body?.attestation_confirmed === true
      if (decision === 'approved' && !attested) return res.status(400).json({ error: 'personal_knowledge_attestation_required' })

      if (row.photo_path) {
        const { error: removeError } = await db.storage.from('community-private').remove([row.photo_path])
        if (removeError) return res.status(503).json({ error: 'private_photo_cleanup_failed' })
      }
      const now = new Date().toISOString()
      const { error: updateError } = await db.from('perchance_age_verifications').update({
        status: decision,
        reviewer_id: userId,
        reviewed_at: now,
        reviewer_attested_personal_knowledge: decision === 'approved' && attested,
        review_basis: decision === 'approved' ? REVIEW_BASIS : null,
        photo_path: null,
        photo_deleted_at: row.photo_path ? now : null,
        updated_at: now
      }).eq('id', requestId).eq('status', 'pending_review')
      if (updateError) return res.status(503).json({ error: 'decision_save_failed' })
      return res.status(200).json({ ok: true, decision, photo_deleted: !!row.photo_path })
    }

    return res.status(400).json({ error: 'unknown_action' })
  } catch {
    return res.status(500).json({ error: 'verification_request_failed' })
  }
}
