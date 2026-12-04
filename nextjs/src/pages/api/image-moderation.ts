import type { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { consumeApiRateLimit } from '../../lib/rateLimit'
import { getAccountStatus } from '../../lib/accountAccess'
import sharp from 'sharp'
import { createHash, randomUUID, timingSafeEqual } from 'crypto'

export const config = {
  api: { bodyParser: { sizeLimit: '12mb' } },
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const MIME_EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}


type VisionDescriptionResult = { description: string | null; error: string | null }

async function describeFlaggedFrames(frames: Buffer[], indices: number[], keys: string[]): Promise<VisionDescriptionResult> {
  const selected = indices.slice(0, 3).map(index => frames[index]).filter(Boolean)
  if (!selected.length) return { description: null, error: 'no_image_frame' }
  if (!keys.length) return { description: null, error: 'openai_key_missing' }
  const imageContent: any[] = [{
    type: 'text',
    text: "Décris précisément les éléments objectivement visibles dans cette image, en français : personnes sans tenter de les identifier, vêtements, objets, décor, texte lisible et actions observables. Explique les éléments visibles utiles à la compréhension de l’alerte. Ne déduis jamais l'identité, l'âge, l'origine, la santé ou les intentions. Signale les zones floues ou ambiguës. Réponse factuelle, sans jugement."
  }]
  for (const frame of selected) {
    imageContent.push({ type: 'image_url', image_url: { url: 'data:image/png;base64,' + frame.toString('base64'), detail: 'high' } })
  }
  let lastError = 'empty_response'
  for (const key of keys) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: 'gpt-4.1-mini', temperature: 0.1, max_tokens: 240, messages: [{ role: 'user', content: imageContent }] }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        const code = payload?.error?.code || payload?.error?.type || 'unknown_error'
        lastError = 'openai_http_' + response.status + ':' + String(code).slice(0, 100)
        continue
      }
      const description = payload?.choices?.[0]?.message?.content
      if (typeof description === 'string' && description.trim()) {
        return { description: description.trim().slice(0, 1400), error: null }
      }
      lastError = 'openai_empty_description'
    } catch {
      lastError = 'openai_network_error'
    }
  }
  return { description: null, error: lastError }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  const openaiKey = process.env.OPENAI_API_KEY
  // Configure this with a key from a separate OpenAI organization/project for failover.
  const openaiBackupKey = process.env.OPENAI_API_KEY_BACKUP
  if (!url || !anon || !service) {
    return res.status(503).json({ error: 'image_moderation_not_configured' })
  }

  const auth = req.headers.authorization || ''
  const token = typeof auth === 'string' && auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
  if (!token) return res.status(401).json({ error: 'authentication_required' })
  const configuredTransferToken = process.env.PERCHANCE_TRANSFER_TOKEN || ''
  const isPerchanceUpload = req.body?.source === 'perchance'
  const isPerchanceToken = Boolean(configuredTransferToken) &&
    timingSafeEqual(createHash('sha256').update(token).digest(), createHash('sha256').update(configuredTransferToken).digest())

  const dataUrl = typeof req.body?.image === 'string' ? req.body.image : ''
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/)
  if (!match) return res.status(400).json({ error: 'invalid_image' })

  const mime = match[1]
  const bytes = Buffer.from(match[2], 'base64')
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) {
    return res.status(413).json({ error: 'image_too_large' })
  }

  try {
    const adminDb = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
    let userId = ''
    if (isPerchanceToken) {
      userId = process.env.PERCHANCE_TRANSFER_USER_ID || ''
      if (!UUID_RE.test(userId)) return res.status(503).json({ error: 'perchance_transfer_not_configured' })
      const [{ data: profile, error: profileError }, { data: role, error: roleError }, { data: transfer, error: transferError }] = await Promise.all([
        adminDb.from('profiles').select('age').eq('id', userId).maybeSingle(),
        adminDb.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
        adminDb.from('photo_transfer_access').select('status').eq('user_id', userId).maybeSingle(),
      ])
      if (profileError || roleError || transferError) return res.status(503).json({ error: 'perchance_transfer_access_check_failed' })
      if (role?.role !== 'admin' || !profile || !Number.isFinite(Number(profile.age)) || Number(profile.age) < 18 || transfer?.status !== 'approved') {
        return res.status(403).json({ error: 'perchance_transfer_access_denied' })
      }
    } else {
      const authClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
      const { data: authData, error: authError } = await authClient.auth.getUser(token)
      if (authError || !authData.user) return res.status(401).json({ error: 'invalid_session' })
      if (authData.user.is_anonymous) return res.status(403).json({ error: 'guest_uploads_not_allowed' })
      userId = authData.user.id
      if (isPerchanceUpload) {
        const [{ data: profile, error: profileError }, { data: role, error: roleError }, { data: approved, error: approvedError }] = await Promise.all([
          adminDb.from('profiles').select('age').eq('id', userId).maybeSingle(),
          adminDb.from('user_roles').select('role').eq('user_id', userId).maybeSingle(),
          adminDb.from('perchance_age_verifications').select('id').eq('user_id', userId).eq('status', 'approved').limit(1).maybeSingle(),
        ])
        if (profileError || roleError || approvedError) return res.status(503).json({ error: 'perchance_transfer_access_check_failed' })
        const ageEligible = Number.isFinite(Number(profile?.age)) && Number(profile?.age) >= 18
        const verified = ageEligible && (role?.role === 'admin' || Boolean(approved))
        if (!verified) return res.status(403).json({ error: 'perchance_transfer_access_denied' })
      }
    }

    if (!isPerchanceToken) {
      const accountStatus = await getAccountStatus(adminDb, userId)
      if (accountStatus === 'unavailable') return res.status(503).json({ error: 'account_status_check_unavailable' })
      if (accountStatus === 'suspended') return res.status(403).json({ error: 'account_suspended' })
    }

    const rateAllowed = await consumeApiRateLimit(adminDb, 'image-moderation:' + userId, 6, 60)
    if (rateAllowed === null) return res.status(503).json({ error: 'rate_limit_check_unavailable' })
    if (!rateAllowed) return res.status(429).json({ error: 'rate_limit_exceeded', retry_after_seconds: 60 })
    const purpose = req.body?.purpose === 'private_message' ? 'private_message' : req.body?.purpose === 'individual_post' ? 'individual_post' : null
    const requestId = typeof req.body?.request_id === 'string' && /^[a-zA-Z0-9._:-]{1,120}$/.test(req.body.request_id) ? req.body.request_id : ''
    const recipientId = typeof req.body?.recipient_id === 'string' ? req.body.recipient_id.trim() : ''
    if (isPerchanceUpload && purpose !== 'private_message' && purpose !== 'individual_post') return res.status(400).json({ error: 'invalid_perchance_transfer_purpose' })
    if (purpose === 'individual_post' && !isPerchanceUpload) return res.status(400).json({ error: 'invalid_individual_post_source' })
    if (purpose === 'individual_post' && requestId) {
      const { data: previousLog, error: previousLogError } = await adminDb.from('ai_moderation_logs')
        .select('id,context').eq('user_id', userId).contains('context', { purpose: 'individual_post', request_id: requestId }).maybeSingle()
      if (previousLogError) return res.status(503).json({ error: 'perchance_request_lookup_failed' })
      if (previousLog) {
        if (previousLog.context?.blocked === true) return res.status(400).json({ error: 'explicit_image_blocked', message: 'Cette image a déjà été refusée par la modération.' })
        return res.status(202).json({ ok: true, pending_review: true, moderation_log_id: previousLog.id, duplicate: true })
      }
    }
    let uploadContext: Record<string, any> = {}
    if (purpose === 'individual_post') uploadContext = { purpose, individual_post_id: randomUUID(), ...(requestId ? { request_id: requestId } : {}) }
    if (purpose === 'private_message') {
      if (!UUID_RE.test(recipientId) || recipientId === userId) return res.status(400).json({ error: 'invalid_message_recipient' })
      const { data: friendship, error: friendshipError } = await adminDb.from('friend_requests')
        .select('id').eq('status', 'accepted')
        .or(`and(sender_id.eq.${userId},recipient_id.eq.${recipientId}),and(sender_id.eq.${recipientId},recipient_id.eq.${userId})`)
        .maybeSingle()
      if (friendshipError) return res.status(503).json({ error: 'friendship_check_failed' })
      if (!friendship) return res.status(403).json({ error: 'messages_require_friendship' })
      const { data: block, error: blockError } = await adminDb.from('blocks').select('blocker_id')
        .or(`and(blocker_id.eq.${userId},blocked_id.eq.${recipientId}),and(blocker_id.eq.${recipientId},blocked_id.eq.${userId})`)
        .maybeSingle()
      if (blockError) return res.status(503).json({ error: 'block_check_failed' })
      if (block) return res.status(403).json({ error: 'messaging_blocked' })
      uploadContext = { purpose, recipient_id: recipientId }
    }
    const { data: settings, error: settingsError } = await adminDb
      .from('ai_moderation_settings').select('enabled').eq('id', true).single()
    if (settingsError || !settings) return res.status(503).json({ error: 'moderation_settings_unavailable' })

    // Administrators bypass automatic image analysis. Explicitly trusted accounts
    // retain the same bypass. Every bypassed image is still stored privately for review.
    const { data: role, error: roleError } = await adminDb
      .from('user_roles').select('role').eq('user_id', userId).maybeSingle()
    if (roleError) return res.status(503).json({ error: 'role_check_failed' })
    const isAdmin = role?.role === 'admin' && !isPerchanceToken
    const { data: bypassGrant } = isPerchanceToken ? { data: null } : await adminDb.from('photo_moderation_bypass_users').select('user_id').eq('user_id', userId).maybeSingle()
    if ((isAdmin || bypassGrant) && !isPerchanceUpload) {
      const ext = MIME_EXTENSIONS[mime]
      const path = `${userId}/image-${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`
      const { error: uploadError } = await adminDb.storage.from('community-private').upload(path, bytes, { contentType: mime, upsert: false })
      if (uploadError) return res.status(500).json({ error: 'image_evidence_storage_failed' })
      const { error: logError } = await adminDb.from('ai_moderation_logs').insert({
        user_id: userId,
        content: isAdmin ? '[Photo envoyée par un administrateur sans vérification IA]' : '[Photo envoyée avec autorisation de contournement IA]',
        image_path: path,
        allowed: true,
        flagged: true,
        categories: { trusted_bypass: true, admin_bypass: isAdmin },
        category_scores: {},
        decision: 'automatic',
        context: uploadContext,
      })
      if (logError) {
        await adminDb.storage.from('community-private').remove([path])
        return res.status(500).json({ error: 'moderation_log_save_failed' })
      }
      return res.status(200).json({ image_url: 'private-media:' + path, bypassed: true })
    }

    // Perchance transfers must never bypass image moderation, even during a site-wide pause.
    if ((isPerchanceToken || isPerchanceUpload) && !settings.enabled) {
      return res.status(503).json({ error: 'perchance_moderation_temporarily_unavailable' })
    }

    // While AI moderation is paused, accept photos and GIFs without automatic analysis.
    // Keep originals in private storage and log them for later moderator review.
    if (!settings.enabled) {
      const ext = MIME_EXTENSIONS[mime]
      const path = `${userId}/image-${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`
      const { error: uploadError } = await adminDb.storage.from('community-private').upload(path, bytes, { contentType: mime, upsert: false })
      if (uploadError) return res.status(500).json({ error: 'image_evidence_storage_failed' })
      const { error: logError } = await adminDb.from('ai_moderation_logs').insert({
        user_id: userId,
        content: '[Photo envoyée pendant la pause de l’IA]',
        image_path: path,
        allowed: true,
        flagged: false,
        categories: {},
        category_scores: {},
        decision: 'automatic',
        context: uploadContext,
      })
      if (logError) {
        await adminDb.storage.from('community-private').remove([path])
        return res.status(500).json({ error: 'moderation_log_save_failed' })
      }
      return res.status(200).json({ image_url: 'private-media:' + path })
    }

    const moderationKeys = [...new Set([openaiKey, openaiBackupKey].filter((key): key is string => Boolean(key?.trim())))]
    if (moderationKeys.length === 0) return res.status(503).json({ error: 'image_moderation_not_configured' })

    // Animated GIFs are decoded and every frame is checked. The moderation API
    // receives still images, so checking only the GIF container could miss explicit
    // content that appears briefly during playback.
    const frames: Buffer[] = []
    if (mime === 'image/gif') {
      let frameCount = 1
      try {
        const metadata = await sharp(bytes, { animated: true, limitInputPixels: 40_000_000 }).metadata()
        frameCount = metadata.pages || 1
      } catch {
        return res.status(400).json({ error: 'gif_decode_failed', message: 'Ce GIF ne peut pas être analysé en toute sécurité. Essaie un autre fichier.' })
      }
      if (frameCount > 120) {
        return res.status(400).json({ error: 'gif_too_many_frames', message: 'Ce GIF contient trop d’images pour être vérifié. Envoie un GIF plus court.' })
      }
      try {
        for (let frame = 0; frame < frameCount; frame++) {
          const still = await sharp(bytes, { page: frame, limitInputPixels: 40_000_000 })
            .resize({ width: 768, height: 768, fit: 'inside', withoutEnlargement: true })
            .png()
            .toBuffer()
          frames.push(still)
        }
      } catch {
        return res.status(400).json({ error: 'gif_decode_failed', message: 'Ce GIF ne peut pas être analysé en toute sécurité. Essaie un autre fichier.' })
      }
    } else {
      frames.push(bytes)
    }

    const allResults: any[] = []
    for (let offset = 0; offset < frames.length; offset += 8) {
      const batch = frames.slice(offset, offset + 8)
      let moderationResponse: Response | null = null
      for (let keyIndex = 0; keyIndex < moderationKeys.length; keyIndex++) {
        try {
          const response = await fetch('https://api.openai.com/v1/moderations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${moderationKeys[keyIndex]}` },
            body: JSON.stringify({
              model: 'omni-moderation-latest',
              input: batch.map(frame => ({
                type: 'image_url',
                image_url: { url: 'data:image/png;base64,' + frame.toString('base64') },
              })),
            }),
          })

          if (response.ok) {
            moderationResponse = response
            break
          }

          // Only fail over for a genuine temporary rate limit, service outage,
          // or key configuration problem. Billing/quota 429s need account action
          // and must not be bypassed by switching organizations.
          let apiError: any = null
          if (response.status === 429) {
            try { apiError = await response.clone().json() } catch { apiError = null }
          }
          const errorCode = apiError?.error?.code
          const errorType = apiError?.error?.type
          const temporaryRateLimit = response.status === 429 &&
            (errorType === 'rate_limit_error' || errorCode === 'rate_limit_exceeded' || errorCode === 'slow_down')
          const canFailOver = response.status === 401 || response.status === 403 ||
            temporaryRateLimit || response.status >= 500
          if (!canFailOver || keyIndex === moderationKeys.length - 1) {
            return res.status(502).json({ error: 'moderation_service_unavailable' })
          }
        } catch {
          // A network failure on the primary key also gets one backup attempt.
          if (keyIndex === moderationKeys.length - 1) {
            return res.status(502).json({ error: 'moderation_service_unavailable' })
          }
        }
      }
      if (!moderationResponse) return res.status(502).json({ error: 'moderation_service_unavailable' })
      const payload = await moderationResponse.json()
      if (!Array.isArray(payload?.results) || payload.results.length !== batch.length) {
        return res.status(502).json({ error: 'moderation_result_unavailable' })
      }
      allResults.push(...payload.results)
    }

    const requiresManualReview = isPerchanceUpload && purpose === 'individual_post'
    const categories: Record<string, boolean> = {}
    const scores: Record<string, number> = {}
    let flagged = false
    let blocked = false
    for (const result of allResults) {
      flagged = flagged || result?.flagged === true
      for (const [key, value] of Object.entries(result?.categories || {})) {
        categories[key] = categories[key] || value === true
      }
      for (const [key, value] of Object.entries(result?.category_scores || {})) {
        if (typeof value === 'number') scores[key] = Math.max(scores[key] || 0, value)
      }
      const frameCategories = result?.categories || {}
      if (
        frameCategories.sexual === true ||
        frameCategories['sexual/minors'] === true ||
        frameCategories.violence === true ||
        frameCategories['violence/graphic'] === true ||
        frameCategories['self-harm/intent'] === true ||
        frameCategories['self-harm/instructions'] === true
      ) blocked = true
    }
    categories.gif = mime === 'image/gif'
    scores.frames_analyzed = allResults.length
    const result = { flagged, categories, category_scores: scores }

    const relevantFrames = allResults
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => item?.flagged === true || Object.values(item?.categories || {}).some(value => value === true))
      .map(({ index }) => index)
    const visionResult = (flagged || blocked)
      ? await describeFlaggedFrames(frames, relevantFrames.length ? relevantFrames : [0], moderationKeys)
      : { description: null, error: null }
    const visualDescription = visionResult.description
    const visualDescriptionError = visionResult.error
    const categoryNames = Object.entries(categories).filter(([, value]) => value).map(([name]) => name.replaceAll('/', ' / '))
    const moderationExplanation = visualDescription
      ? 'Description visuelle : ' + visualDescription
      : 'Description visuelle non générée.'

    // Keep the original image in the private bucket so an authorized moderator
    // can inspect exactly what the model analyzed. The path is never exposed to members.
    const ext = MIME_EXTENSIONS[mime]
    const path = `${userId}/image-${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`
    const { error: uploadError } = await adminDb.storage.from('community-private').upload(path, bytes, {
      contentType: mime,
      upsert: false,
    })
    if (uploadError) return res.status(500).json({ error: 'image_evidence_storage_failed' })

    const { data: moderationLog, error: logError } = await adminDb.from('ai_moderation_logs').insert({
      user_id: userId,
      content: (blocked ? 'Image bloquée automatiquement. ' : 'Image signalée pour vérification. ') + moderationExplanation + (categoryNames.length ? ' Catégories techniques : ' + categoryNames.join(', ') + '.' : ''),
      image_path: path,
      allowed: !blocked && !requiresManualReview,
      flagged: result.flagged === true,
      categories,
      category_scores: scores,
      decision: 'automatic',
      context: { ...uploadContext, blocked, visual_description: visualDescription, visual_description_error: visualDescriptionError },
    }).select('id').single()
    if (logError || !moderationLog) {
      await adminDb.storage.from('community-private').remove([path])
      return res.status(500).json({ error: 'moderation_log_save_failed' })
    }

    if (blocked) {
      return res.status(400).json({
        error: 'explicit_image_blocked',
        message: 'Cette image a été bloquée par la modération automatique. ' + moderationExplanation + (categoryNames.length ? ' Catégories détectées : ' + categoryNames.join(', ') + '.' : ''),
        visual_description: visualDescription,
      })
    }

    if (requiresManualReview) {
      return res.status(202).json({ ok: true, pending_review: true, moderation_log_id: moderationLog.id, image_url: 'private-media:' + path })
    }

    if (isPerchanceUpload && purpose === 'private_message') {
      const attachmentPath = userId + '/' + recipientId + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 10) + '.' + ext
      const { error: attachmentError } = await adminDb.storage.from('chat-attachments').upload(attachmentPath, bytes, {
        contentType: mime,
        upsert: false,
      })
      if (attachmentError) return res.status(500).json({ error: 'chat_attachment_upload_failed' })
      const { data: message, error: messageError } = await adminDb.from('messages').insert({
        sender: userId,
        recipient: recipientId,
        subject: 'Image créée avec Perchance',
        body: 'Image créée avec Perchance',
        attachment_path: attachmentPath,
        attachment_type: 'image',
      }).select('id').single()
      if (messageError || !message) {
        await adminDb.storage.from('chat-attachments').remove([attachmentPath])
        return res.status(500).json({ error: 'chat_message_create_failed' })
      }
      return res.status(200).json({ ok: true, delivered: true, message_id: message.id, image_url: 'private-media:' + path })
    }

    if (isPerchanceToken && purpose === 'private_message') {
      const attachmentPath = userId + '/' + recipientId + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 10) + '.' + ext
      const { error: attachmentError } = await adminDb.storage.from('chat-attachments').upload(attachmentPath, bytes, {
        contentType: mime,
        upsert: false,
      })
      if (attachmentError) return res.status(500).json({ error: 'chat_attachment_upload_failed' })
      const { data: message, error: messageError } = await adminDb.from('messages').insert({
        sender: userId,
        recipient: recipientId,
        subject: 'Image créée avec Perchance',
        body: 'Image créée avec Perchance',
        attachment_path: attachmentPath,
        attachment_type: 'image',
      }).select('id').single()
      if (messageError || !message) {
        await adminDb.storage.from('chat-attachments').remove([attachmentPath])
        return res.status(500).json({ error: 'chat_message_create_failed' })
      }
      return res.status(200).json({ ok: true, message_id: message.id, image_url: 'private-media:' + path })
    }

    return res.status(200).json({ image_url: 'private-media:' + path })
  } catch {
    return res.status(500).json({ error: 'image_moderation_failed' })
  }
}
