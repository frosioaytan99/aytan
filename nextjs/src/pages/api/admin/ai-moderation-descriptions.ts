import type { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'
import { getAccountStatus } from '../../../lib/accountAccess'
import sharp from 'sharp'

const PROMPT = "Décris précisément et uniquement ce qui est objectivement visible : personnes sans tenter de les identifier, vêtements, objets, décor, texte lisible et actions observables. Explique les éléments visibles utiles à la compréhension de l’alerte, sans jugement. Ne déduis jamais l’identité, l’âge, l’origine, la santé ou les intentions. Signale les zones floues ou ambiguës. Réponds en français, de façon factuelle et concise."

type VisionResult = { description: string | null; error: string | null }

async function describeImage(bytes: Buffer, keys: string[]): Promise<VisionResult> {
  const content = [
    { type: 'text', text: PROMPT },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + bytes.toString('base64'), detail: 'high' } },
  ]
  let lastError = 'empty_response'
  for (const key of keys) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: 'gpt-4.1-mini', temperature: 0.1, max_tokens: 300, messages: [{ role: 'user', content }] }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        const code = payload?.error?.code || payload?.error?.type || 'unknown_error'
        lastError = 'openai_http_' + response.status + ':' + String(code).slice(0, 100)
        continue
      }
      const value = payload?.choices?.[0]?.message?.content
      if (typeof value === 'string' && value.trim()) return { description: value.trim().slice(0, 1400), error: null }
      lastError = 'openai_empty_description'
    } catch {
      lastError = 'openai_network_error'
    }
  }
  return { description: null, error: lastError }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store, private')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'method_not_allowed' })
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  const keys = [...new Set([process.env.OPENAI_API_KEY, process.env.OPENAI_API_KEY_BACKUP].filter((key): key is string => Boolean(key?.trim())))]
  if (!url || !anon || !service) return res.status(503).json({ error: 'moderation_not_configured' })
  if (!keys.length) return res.status(503).json({ error: 'vision_api_not_configured' })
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
    const { data: role, error: roleError } = await db.from('user_roles').select('role').eq('user_id', authData.user.id).maybeSingle()
    if (roleError) return res.status(503).json({ error: 'role_check_failed' })
    if (!['admin', 'moderator'].includes(role?.role || '')) return res.status(403).json({ error: 'moderator_access_required' })

    const { data: rows, error } = await db.from('ai_moderation_logs')
      .select('id,image_path,context,categories')
      .eq('flagged', true)
      .not('image_path', 'is', null)
      .order('created_at', { ascending: true })
      .limit(100)
    if (error) return res.status(503).json({ error: 'moderation_history_read_failed' })
    const pending = (rows || []).filter(row => {
      const context = row.context && typeof row.context === 'object' ? row.context : {}
      return !context.visual_description && row.categories?.trusted_bypass !== true
    })
    const rawLimit = Number(req.body?.limit || 4)
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(5, Math.floor(rawLimit))) : 4
    let processed = 0
    let unavailable = 0
    let failed = 0

    for (const log of pending.slice(0, limit)) {
      const { data: file, error: downloadError } = await db.storage.from('community-private').download(log.image_path)
      let description: string | null = null
      if (downloadError || !file) {
        description = "Image indisponible : le fichier original n’est plus présent dans le stockage privé."
        unavailable++
      } else {
        try {
          const original = Buffer.from(await file.arrayBuffer())
          // Normalize every stored format (including WebP/GIF) to a small JPEG
          // so Vision receives a consistent, supported image MIME type.
          const normalized = await sharp(original, { animated: false, limitInputPixels: 40_000_000 })
            .rotate()
            .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 86 })
            .toBuffer()
          const result = await describeImage(normalized, keys)
          description = result.description
          if (!description) {
            const context = log.context && typeof log.context === 'object' ? log.context : {}
            await db.from('ai_moderation_logs')
              .update({ context: { ...context, visual_description_error: result.error, visual_description_attempted_at: new Date().toISOString() } })
              .eq('id', log.id)
            failed++
            continue
          }
        } catch {
          const context = log.context && typeof log.context === 'object' ? log.context : {}
          await db.from('ai_moderation_logs')
            .update({ context: { ...context, visual_description_error: 'image_decode_or_conversion_failed', visual_description_attempted_at: new Date().toISOString() } })
            .eq('id', log.id)
          failed++
          continue
        }
      }
      const context = log.context && typeof log.context === 'object' ? log.context : {}
      const { error: updateError } = await db.from('ai_moderation_logs')
        .update({ context: { ...context, visual_description: description, visual_description_error: null, visual_description_attempted_at: new Date().toISOString() } })
        .eq('id', log.id)
      if (updateError) {
        failed++
        continue
      }
      processed++
    }

    return res.status(200).json({
      processed,
      unavailable,
      failed,
      remaining: Math.max(0, pending.length - processed),
      total_pending_before_batch: pending.length,
    })
  } catch {
    return res.status(500).json({ error: 'image_description_backfill_failed' })
  }
}
