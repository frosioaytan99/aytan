import type { NextApiRequest, NextApiResponse } from 'next'
import { createClient } from '@supabase/supabase-js'

const CATEGORIES = [
  'harassment','harassment/threatening','hate','hate/threatening',
  'violence','violence/graphic','sexual','sexual/minors',
  'self-harm','self-harm/intent','self-harm/instructions',
  'illicit','illicit/violent',
]
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control', 'no-store')
  if (!['GET','PATCH','POST'].includes(req.method || '')) {
    res.setHeader('Allow','GET, PATCH, POST')
    return res.status(405).json({error:'method_not_allowed'})
  }
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const service=process.env.SUPABASE_SERVICE_ROLE_KEY
  if(!url||!anon||!service) return res.status(503).json({error:'moderation_console_not_configured'})
  const auth=req.headers.authorization || ''
  const token=typeof auth==='string'&&auth.startsWith('Bearer ')?auth.slice(7).trim():''
  if(!token)return res.status(401).json({error:'authentication_required'})
  try{
    const authClient=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}})
    const {data:authData,error:authError}=await authClient.auth.getUser(token)
    if(authError||!authData.user)return res.status(401).json({error:'invalid_session'})
    const db=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}})
    const {data:role,error:roleError}=await db.from('user_roles').select('role').eq('user_id',authData.user.id).maybeSingle()
    if(roleError)return res.status(503).json({error:'role_check_failed'})
    if(!['admin','moderator'].includes(role?.role||''))return res.status(403).json({error:'moderator_access_required'})

    if(req.method==='GET'){
      const [{data:settings,error:settingsError},{data:logs,error:logsError}]=await Promise.all([
        db.from('ai_moderation_settings').select('*').eq('id',true).single(),
        db.from('ai_moderation_logs').select('id,user_id,content,image_path,allowed,flagged,categories,category_scores,decision,context,reviewed_by,reviewed_at,created_at').order('created_at',{ascending:false}).limit(100)
      ])
      if(settingsError||logsError)return res.status(503).json({error:'moderation_data_read_failed'})
      // Include both the uploader and the private-message recipient so moderators
      // can identify the two participants without exposing internal user IDs.
      const userIds=Array.from(new Set((logs||[]).flatMap(log=>[
        log.user_id,
        log.context && typeof log.context==='object' ? log.context.recipient_id : null
      ]).filter((id):id is string=>typeof id==='string'&&id.length>0)))
      const {data:profiles,error:profilesError}=userIds.length
        ? await db.from('profiles').select('id,username,display_name').in('id',userIds)
        : {data:[],error:null}
      if(profilesError)return res.status(503).json({error:'moderation_profiles_read_failed'})
      const profileById=new Map((profiles||[]).map(profile=>[profile.id,profile]))
      const all=await Promise.all((logs||[]).map(async log=>{
        const userProfile=log.user_id?profileById.get(log.user_id)||null:null
        const recipientId=log.context && typeof log.context==='object' && typeof log.context.recipient_id==='string' ? log.context.recipient_id : ''
        const recipientProfile=recipientId?profileById.get(recipientId)||null:null
        if(!log.image_path)return {...log,image_url:null,user_profile:userProfile,recipient_profile:recipientProfile}
        const {data}=await db.storage.from('community-private').createSignedUrl(log.image_path,900)
        return {...log,image_url:data?.signedUrl||null,user_profile:userProfile,recipient_profile:recipientProfile}
      }))
      return res.status(200).json({
        settings,
        logs:all,
        stats:{analyzed:all.length,blocked:all.filter(x=>!x.allowed).length,flagged:all.filter(x=>x.flagged).length,approved:all.filter(x=>x.decision==='approved').length}
      })
    }

    if(req.method==='PATCH'){
      if(role?.role!=='admin')return res.status(403).json({error:'admin_access_required'})
      const enabled=req.body?.enabled
      const blockedCategories=req.body?.blocked_categories
      if(typeof enabled!=='boolean'||!Array.isArray(blockedCategories)||blockedCategories.some((x:any)=>typeof x!=='string'||!CATEGORIES.includes(x))) {
        return res.status(400).json({error:'invalid_settings'})
      }
      const {data,error}=await db.from('ai_moderation_settings').upsert({
        id:true,enabled,blocked_categories:Array.from(new Set(blockedCategories)),updated_by:authData.user.id,updated_at:new Date().toISOString()
      },{onConflict:'id'}).select('*').single()
      if(error)return res.status(503).json({error:'settings_save_failed'})
      return res.status(200).json({ok:true,settings:data})
    }

    const logId=typeof req.body?.log_id==='string'?req.body.log_id:''
    const decision=req.body?.decision
    if(!UUID_RE.test(logId)||!['approved','rejected'].includes(decision))return res.status(400).json({error:'invalid_review'})
    const {data:log,error:logError}=await db.from('ai_moderation_logs').select('id,user_id,image_path,allowed,decision,context').eq('id',logId).maybeSingle()
    if(logError)return res.status(503).json({error:'review_lookup_failed'})
    if(!log)return res.status(404).json({error:'moderation_log_not_found'})
    let restoredMessageId: string | null = null
    let restoredPostId: string | null = null
    const context = log.context && typeof log.context === 'object' ? log.context : {}
    if (decision === 'approved' && !log.allowed && context.purpose === 'individual_post') {
      const authorId = log.user_id
      const postId = typeof context.individual_post_id === 'string' ? context.individual_post_id : ''
      if (!authorId || !UUID_RE.test(postId) || !log.image_path) return res.status(409).json({ error: 'individual_post_context_incomplete' })
      const [{ data: profile, error: profileError }, { data: memberRole, error: memberRoleError }, { data: verification, error: verificationError }, { data: suspended, error: suspensionError }] = await Promise.all([
        db.from('profiles').select('age').eq('id', authorId).maybeSingle(),
        db.from('user_roles').select('role').eq('user_id', authorId).maybeSingle(),
        db.from('perchance_age_verifications').select('id').eq('user_id', authorId).eq('status', 'approved').limit(1).maybeSingle(),
        db.from('account_suspensions').select('user_id').eq('user_id', authorId).maybeSingle(),
      ])
      if (profileError || memberRoleError || verificationError || suspensionError) return res.status(503).json({ error: 'individual_post_eligibility_check_failed' })
      const ageEligible = Number.isFinite(Number(profile?.age)) && Number(profile?.age) >= 18
      const verified = ageEligible && (memberRole?.role === 'admin' || Boolean(verification))
      if (!verified) return res.status(403).json({ error: 'individual_post_age_verification_required' })
      if (suspended) return res.status(409).json({ error: 'individual_post_account_suspended' })
      const { data: existingPost, error: existingPostError } = await db.from('individual_posts').select('id').eq('id', postId).maybeSingle()
      if (existingPostError) return res.status(503).json({ error: 'individual_post_lookup_failed' })
      if (existingPost?.id) {
        restoredPostId = existingPost.id
      } else {
        const { data: post, error: postError } = await db.from('individual_posts').insert({
          id: postId, author_id: authorId, body: 'Image créée avec Perchance', image_urls: ['private-media:' + log.image_path]
        }).select('id').single()
        if (postError || !post) return res.status(503).json({ error: 'individual_post_publish_failed' })
        restoredPostId = post.id
      }
    }
    if (decision === 'approved' && !log.allowed && context.purpose === 'private_message') {
      const senderId = log.user_id
      const recipientId = typeof context.recipient_id === 'string' ? context.recipient_id : ''
      if (!senderId || !UUID_RE.test(recipientId) || senderId === recipientId || !log.image_path) {
        return res.status(409).json({ error: 'message_context_incomplete' })
      }
      const { data: friendship, error: friendshipError } = await db.from('friend_requests').select('id')
        .eq('status','accepted')
        .or(`and(sender_id.eq.${senderId},recipient_id.eq.${recipientId}),and(sender_id.eq.${recipientId},recipient_id.eq.${senderId})`)
        .maybeSingle()
      if (friendshipError) return res.status(503).json({ error: 'friendship_check_failed' })
      if (!friendship) return res.status(409).json({ error: 'friendship_no_longer_active' })
      const { data: block, error: blockError } = await db.from('blocks').select('blocker_id')
        .or(`and(blocker_id.eq.${senderId},blocked_id.eq.${recipientId}),and(blocker_id.eq.${recipientId},blocked_id.eq.${senderId})`)
        .maybeSingle()
      if (blockError) return res.status(503).json({ error: 'block_check_failed' })
      if (block) return res.status(409).json({ error: 'messaging_blocked' })
      const { data: suspended, error: suspensionError } = await db.from('account_suspensions').select('user_id').eq('user_id',senderId).maybeSingle()
      if (suspensionError) return res.status(503).json({ error: 'account_status_check_failed' })
      if (suspended) return res.status(409).json({ error: 'sender_account_suspended' })

      const { data: source, error: sourceError } = await db.storage.from('community-private').download(log.image_path)
      if (sourceError || !source) return res.status(404).json({ error: 'archived_photo_not_found' })
      const extension = (log.image_path.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g,'') || 'jpg'
      const targetPath = senderId + '/' + recipientId + '/moderated-' + logId + '.' + extension
      const { data: existing } = await db.from('messages').select('id').eq('attachment_path',targetPath).maybeSingle()
      if (existing?.id) {
        restoredMessageId = existing.id
      } else {
        const { error: uploadError } = await db.storage.from('chat-attachments').upload(targetPath, source, { contentType: source.type || 'image/jpeg', upsert: false })
        if (uploadError) return res.status(503).json({ error: 'restored_photo_upload_failed' })
        const { data: message, error: messageError } = await db.from('messages').insert({
          sender: senderId, recipient: recipientId, subject: 'Photo', body: null,
          attachment_path: targetPath, attachment_type: 'image'
        }).select('id').single()
        if (messageError || !message) {
          await db.storage.from('chat-attachments').remove([targetPath])
          return res.status(503).json({ error: 'restored_message_create_failed' })
        }
        restoredMessageId = message.id
      }
    }
    const nextContext = restoredMessageId ? { ...context, restored_message_id: restoredMessageId } : restoredPostId ? { ...context, restored_post_id: restoredPostId } : context
    const {error:updateError}=await db.from('ai_moderation_logs').update({
      allowed:decision==='approved',decision,reviewed_by:authData.user.id,reviewed_at:new Date().toISOString(),context:nextContext
    }).eq('id',logId)
    if(updateError)return res.status(503).json({error:'review_save_failed'})
    return res.status(200).json({ok:true,log_id:logId,decision,restored_message_id:restoredMessageId,restored_post_id:restoredPostId})
  }catch{
    return res.status(500).json({error:'moderation_console_failed'})
  }
}
