import type { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'

type Report = { id: string; content_type: string; content_id: string; reason: string }
const MAX_REPORTS_PER_RUN = 10

function storageObject(value: unknown, supabaseHost: string): { bucket: string; path: string } | null {
  if (typeof value !== 'string' || !value.trim()) return null
  if (value.startsWith('private-media:')) return { bucket: 'community-private', path: value.slice('private-media:'.length) }
  try {
    const url = new URL(value)
    if (url.hostname !== supabaseHost) return null
    const match = url.pathname.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+)$/)
    if (!match) return null
    return { bucket: decodeURIComponent(match[1]), path: decodeURIComponent(match[2]) }
  } catch { return null }
}

async function describeImage(bytes: Buffer, keys: string[], reason: string): Promise<string | null> {
  const image = 'data:image/jpeg;base64,' + bytes.toString('base64')
  for (const key of keys) {
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({
          model: 'gpt-4.1-mini', temperature: 0.1, max_tokens: 350,
          messages: [{ role: 'user', content: [
            { type: 'text', text: 'Décris précisément et objectivement ce qui est visible : personnes sans tenter d’estimer leur âge ou identité, objets, vêtements, décor, texte lisible et actions observables. Distingue clairement les faits des incertitudes. N’infère ni identité, ni âge, ni origine, ni santé, ni intentions. Indique si un détail est flou ou impossible à déterminer. Le motif du signalement est : ' + reason + '. Explique uniquement les éléments visibles qui peuvent être pertinents pour ce motif. Réponds en français, en quelques phrases factuelles.' },
            { type: 'image_url', image_url: { url: image, detail: 'high' } }
          ] }]
        })
      })
      if (!response.ok) continue
      const payload = await response.json()
      const content = payload?.choices?.[0]?.message?.content
      if (typeof content === 'string' && content.trim()) return content.trim().slice(0, 1800)
    } catch { /* try configured backup key */ }
  }
  return null
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method_not_allowed' }) }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  const keys = [...new Set([process.env.OPENAI_API_KEY, process.env.OPENAI_API_KEY_BACKUP].filter((v): v is string => Boolean(v?.trim())))]
  if (!url || !anon || !service || !keys.length) return res.status(503).json({ error: 'not_configured' })
  const header = req.headers.authorization || ''
  const token = typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) return res.status(401).json({ error: 'authentication_required' })
  try {
    const auth = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: userData, error: authError } = await auth.auth.getUser(token)
    if (authError || !userData.user) return res.status(401).json({ error: 'invalid_session' })
    const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: role, error: roleError } = await db.from('user_roles').select('role').eq('user_id', userData.user.id).maybeSingle()
    if (roleError) return res.status(503).json({ error: 'role_check_failed' })
    if (!role || !['admin','moderator'].includes(role.role)) return res.status(403).json({ error: 'staff_access_required' })
    const { data: reports, error: reportsError } = await db.from('reports').select('id,content_type,content_id,reason').order('created_at',{ascending:true}).limit(200)
    if (reportsError) return res.status(503).json({ error: 'reports_read_failed' })
    const { data: done, error: doneError } = await db.from('report_image_analyses').select('report_id').in('report_id',(reports||[]).map(r=>r.id))
    if (doneError) return res.status(503).json({ error: 'analysis_state_read_failed' })
    const completed = new Set((done||[]).map(x=>x.report_id))
    const todo = (reports||[]).filter(r=>!completed.has(r.id)).slice(0,MAX_REPORTS_PER_RUN) as Report[]
    const host = new URL(url).hostname
    const results: Array<{report_id:string;status:string;visual_description?:string|null}> = []
    for (const report of todo) {
      let candidates: unknown[] = []
      if (report.content_type === 'profile') {
        const { data } = await db.from('profiles').select('avatar_url,gallery_urls').eq('id',report.content_id).maybeSingle()
        if (data) candidates = [data.avatar_url, ...(Array.isArray(data.gallery_urls) ? data.gallery_urls : [])]
      } else if (report.content_type === 'post') {
        const { data } = await db.from('posts').select('image_url,image_urls').eq('id',report.content_id).maybeSingle()
        if (data) candidates = [data.image_url, ...(Array.isArray(data.image_urls) ? data.image_urls : [])]
      }
      const object = candidates.map(value=>storageObject(value,host)).find(Boolean)
      if (!object) {
        const row = { report_id:report.id, status:'unavailable', visual_description:null, image_count:0, analyzed_at:null, updated_at:new Date().toISOString() }
        const { error } = await db.from('report_image_analyses').upsert(row,{onConflict:'report_id'})
        results.push({report_id:report.id,status:error?'failed':'unavailable'})
        continue
      }
      const { data: file, error: downloadError } = await db.storage.from(object.bucket).download(object.path)
      if (downloadError || !file) {
        const { error } = await db.from('report_image_analyses').upsert({report_id:report.id,status:'unavailable',visual_description:null,image_count:0,analyzed_at:null,updated_at:new Date().toISOString()},{onConflict:'report_id'})
        results.push({report_id:report.id,status:error?'failed':'unavailable'})
        continue
      }
      const bytes = Buffer.from(await file.arrayBuffer())
      if (!bytes.length || bytes.length > 8*1024*1024) {
        const { error } = await db.from('report_image_analyses').upsert({report_id:report.id,status:'unavailable',visual_description:null,image_count:0,analyzed_at:null,updated_at:new Date().toISOString()},{onConflict:'report_id'})
        results.push({report_id:report.id,status:error?'failed':'unavailable'})
        continue
      }
      const description = await describeImage(bytes,keys,report.reason)
      const row = { report_id:report.id, status:description?'completed':'failed', visual_description:description, image_count:1, analyzed_at:description?new Date().toISOString():null, updated_at:new Date().toISOString() }
      const { error } = await db.from('report_image_analyses').upsert(row,{onConflict:'report_id'})
      results.push({report_id:report.id,status:error?'failed':row.status,...(!error?{visual_description:description}: {})})
    }
    return res.status(200).json({ processed:results.length, remaining:Math.max(0,(reports||[]).filter(r=>!completed.has(r.id)).length-results.length), results })
  } catch {
    return res.status(500).json({ error: 'report_image_analysis_failed' })
  }
}
