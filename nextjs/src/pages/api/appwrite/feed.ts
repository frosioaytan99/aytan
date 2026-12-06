import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID } from 'crypto'
import { appwriteServerRequest, getAppwriteDatabaseId, getAppwriteServerConfig, getAppwriteSessionCookieName, isSameOriginRequest } from '../../../lib/appwriteServer'
import { verifyAppwriteModerationToken } from '../../../lib/appwriteModerationToken'

type Row = Record<string, any>
function cookie(req: NextApiRequest, name: string) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=')
    if (index >= 0 && part.slice(0,index).trim() === name) { try { return decodeURIComponent(part.slice(index+1).trim()) } catch { return '' } }
  }
  return ''
}
function query(method: string, attribute?: string, values?: unknown[]) {
  return JSON.stringify({ method, ...(attribute ? { attribute } : {}), ...(values ? { values } : {}) })
}
function normalize(row: Row): Row {
  const data = row?.data && typeof row.data === 'object' ? row.data as Row : row
  return { ...data, $id: row?.$id || data?.$id }
}
async function list(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, db: string, table: string, queries: string[] = [], limit = 100) {
  const params = new URLSearchParams()
  for (const item of queries) params.append('queries[]', item)
  params.append('queries[]', query('limit', undefined, [limit]))
  params.append('total', 'false')
  const result = await appwriteServerRequest(config, `tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows?${params.toString()}`, { useApiKey: true })
  if (!result.ok) throw new Error('appwrite_read_failed')
  return Array.isArray(result.data?.rows) ? (result.data.rows as Row[]).map(normalize) : []
}
async function create(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, db: string, table: string, data: Row) {
  const id = randomUUID()
  return appwriteServerRequest(config, `tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows`, { method:'POST', useApiKey:true, body:{rowId:id,data,permissions:[]} })
}
async function remove(config: NonNullable<ReturnType<typeof getAppwriteServerConfig>>, db: string, table: string, id: string) {
  return appwriteServerRequest(config, `tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`, { method:'DELETE', useApiKey:true })
}
function profile(row?: Row) {
  return row ? { id:row.id, username:row.username||'', display_name:row.display_name||'', avatar_url:row.avatar_url||null, bio:row.bio||'', city:row.city||'' } : null
}
function parseImageUrls(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item):item is string=>typeof item==='string')
  if (typeof value==='string') { try { const parsed=JSON.parse(value); return Array.isArray(parsed)?parsed.filter((item):item is string=>typeof item==='string'):[] } catch { return [] } }
  return []
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader('Cache-Control','no-store, private')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Vary','Cookie')
  const config=getAppwriteServerConfig(), db=getAppwriteDatabaseId()
  if(!config||!db)return res.status(503).json({error:'appwrite_not_configured'})
  const secret=cookie(req,getAppwriteSessionCookieName(config.projectId))
  if(!secret)return res.status(401).json({error:'unauthenticated'})
  const account=await appwriteServerRequest(config,'account',{sessionSecret:secret})
  const uid=typeof account.data?.$id==='string'?account.data.$id:''
  if(!account.ok||!uid||account.data?.emailVerification!==true)return res.status(401).json({error:'unauthenticated'})

  try {
    if(req.method==='GET'){
      if(typeof req.query.photo_url==='string'){
        const rows=await list(config,db,'photo_comments',[query('equal','photo_url',[req.query.photo_url]),query('orderAsc','created_at')],200)
        const ids=[...new Set(rows.map(row=>row.author_id).filter(Boolean))]
        const people=ids.length?await list(config,db,'profiles',[query('equal','id',ids)],100):[]
        const map=new Map(people.filter(row=>row.id===uid||row.is_private!==true).map(row=>[row.id,profile(row)]))
        return res.status(200).json({comments:rows.filter(row=>row.author_id===uid||map.has(row.author_id)).map(row=>({...row,profile:map.get(row.author_id)||null}))})
      }
      const tab=req.query.tab==='following'?'following':'for-you'
      const [ownProfile,roleRows,newMembers,newForums,newGroups,friendRows,follows]=await Promise.all([
        list(config,db,'profiles',[query('equal','id',[uid])],1),
        list(config,db,'user_roles',[query('equal','user_id',[uid]),query('equal','role',['admin'])],1),
        list(config,db,'profiles',[query('equal','is_private',[false]),query('orderDesc','created_at')],12),
        list(config,db,'forum_topics',[query('orderDesc','created_at')],5),
        list(config,db,'communities',[query('equal','is_private',[false]),query('orderDesc','created_at')],5),
        list(config,db,'friend_requests',[query('equal','status',['accepted']),query('orderDesc','updated_at')],100),
        tab==='following'?list(config,db,'profile_follows',[query('equal','follower_id',[uid])],100):Promise.resolve([] as Row[]),
      ])
      const followedIds=new Set(follows.map(row=>row.followed_id).filter(Boolean))
      let postRows=await list(config,db,'posts',[query('orderDesc','created_at')],20)
      if(tab==='following')postRows=postRows.filter(row=>followedIds.has(row.author_id))
      const postIds=postRows.map(row=>row.id).filter(Boolean)
      const authorIds=[...new Set([...postRows.map(row=>row.author_id),...friendRows.flatMap(row=>[row.sender_id,row.recipient_id])])]
      const [likes,comments,profiles,publicGroupMessages]=await Promise.all([
        postIds.length?list(config,db,'post_likes',[query('equal','post_id',postIds)],500):Promise.resolve([] as Row[]),
        postIds.length?list(config,db,'post_comments',[query('equal','post_id',postIds),query('orderAsc','created_at')],200):Promise.resolve([] as Row[]),
        authorIds.length?list(config,db,'profiles',[query('equal','id',authorIds)],100):Promise.resolve([] as Row[]),
        newGroups.length?list(config,db,'community_messages',[query('equal','community_id',newGroups.map(row=>row.id)),query('orderDesc','created_at')],8):Promise.resolve([] as Row[]),
      ])
      const profileMap=new Map(profiles.filter(row=>row.id===uid||row.is_private!==true).map(row=>[row.id,profile(row)]))
      const visiblePosts=postRows.filter(row=>row.author_id===uid||profileMap.has(row.author_id))
      const decoratedPosts=visiblePosts.map(row=>({
        ...row,
        image_urls:parseImageUrls(row.image_urls),
        profile:profileMap.get(row.author_id)||null,
        likes:likes.filter(item=>item.post_id===row.id).length,
        liked:likes.some(item=>item.post_id===row.id&&item.user_id===uid),
        comments:comments.filter(item=>item.post_id===row.id).map(item=>({...item,profile:profileMap.get(item.author_id)||null})),
      }))
      const groupAuthors=[...new Set(publicGroupMessages.map(row=>row.user_id))]
      const groupProfiles=groupAuthors.length?await list(config,db,'profiles',[query('equal','id',groupAuthors)],100):[]
      const groupProfileMap=new Map(groupProfiles.map(row=>[row.id,profile(row)]))
      const groupMap=new Map(newGroups.map(row=>[row.id,row.name]))
      const publicActivity=publicGroupMessages.map(row=>({...row,groupName:groupMap.get(row.community_id)||'Groupe',author:groupProfileMap.get(row.user_id)?.display_name||groupProfileMap.get(row.user_id)?.username||'Membre'}))
      const newFriends=friendRows.map(row=>({...row,sender:profile(profileMap.has(row.sender_id)?profiles.find(p=>p.id===row.sender_id):undefined),recipient:profile(profileMap.has(row.recipient_id)?profiles.find(p=>p.id===row.recipient_id):undefined)})).filter(row=>row.sender&&row.recipient).slice(0,8)
      return res.status(200).json({
        user:{id:uid,email:account.data.email||''},isAdmin:roleRows.length>0,
        newMembers:newMembers.filter(row=>row.id!==uid).map(profile),
        newForums,newGroups,newFriends,publicGroupMessages:publicActivity,posts:decoratedPosts,
      })
    }

    if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).json({error:'method_not_allowed'})}
    if(!isSameOriginRequest(req))return res.status(403).json({error:'invalid_origin'})
    const body=req.body&&typeof req.body==='object'?req.body as Row:{}
    const action=typeof body.action==='string'?body.action:''
    const now=new Date().toISOString()

    if(action==='publish'){
      const text=typeof body.body==='string'?body.body.trim():''
      if(!text||text.length>1200)return res.status(400).json({error:'invalid_post'})
      if(!verifyAppwriteModerationToken(config.apiKey,body.moderation_token,uid,text))return res.status(403).json({error:'moderation_required'})
      const created=await create(config,db,'posts',{id:randomUUID(),author_id:uid,body:text,image_url:null,image_urls:'[]',is_anonymous:false,created_at:now})
      return created.ok?res.status(201).json({ok:true}):res.status(503).json({error:'post_create_failed'})
    }
    if(action==='like'){
      const postId=typeof body.post_id==='string'?body.post_id:''
      if(!postId)return res.status(400).json({error:'invalid_post'})
      const existing=await list(config,db,'post_likes',[query('equal','post_id',[postId]),query('equal','user_id',[uid])],2)
      if(existing.length){const deleted=await remove(config,db,'post_likes',existing[0].$id||existing[0].id);return deleted.ok?res.status(200).json({liked:false}):res.status(503).json({error:'like_update_failed'})}
      const created=await create(config,db,'post_likes',{post_id:postId,user_id:uid,created_at:now})
      return created.ok?res.status(201).json({liked:true}):res.status(503).json({error:'like_create_failed'})
    }
    if(action==='comment'){
      const postId=typeof body.post_id==='string'?body.post_id:'',text=typeof body.body==='string'?body.body.trim():''
      if(!postId||!text||text.length>500)return res.status(400).json({error:'invalid_comment'})
      if(!verifyAppwriteModerationToken(config.apiKey,body.moderation_token,uid,text))return res.status(403).json({error:'moderation_required'})
      const created=await create(config,db,'post_comments',{id:randomUUID(),post_id:postId,author_id:uid,body:text,created_at:now})
      return created.ok?res.status(201).json({ok:true}):res.status(503).json({error:'comment_create_failed'})
    }
    if(action==='report'){
      const contentType=body.content_type==='photo'?'photo':'post'
      const contentId=typeof body.content_id==='string'?body.content_id:''
      const reason=typeof body.reason==='string'?body.reason.trim().slice(0,1000):''
      if(!contentId||reason.length<3)return res.status(400).json({error:'invalid_report'})
      const created=await create(config,db,'reports',{id:randomUUID(),reporter_id:uid,content_type:contentType,content_id:contentId,reason,status:'pending',created_at:now})
      return created.ok?res.status(201).json({ok:true}):res.status(503).json({error:'report_create_failed'})
    }
    if(action==='photo_comment'){
      const photoUrl=typeof body.photo_url==='string'?body.photo_url:'',ownerId=typeof body.owner_id==='string'?body.owner_id:'',text=typeof body.body==='string'?body.body.trim():''
      if(!photoUrl||!ownerId||!text||text.length>500)return res.status(400).json({error:'invalid_comment'})
      if(!verifyAppwriteModerationToken(config.apiKey,body.moderation_token,uid,text))return res.status(403).json({error:'moderation_required'})
      const created=await create(config,db,'photo_comments',{id:randomUUID(),photo_url:photoUrl,owner_id:ownerId,author_id:uid,body:text,created_at:now})
      return created.ok?res.status(201).json({ok:true}):res.status(503).json({error:'comment_create_failed'})
    }
    if(action==='delete_photo_comment'){
      const id=typeof body.comment_id==='string'?body.comment_id:''
      if(!id)return res.status(400).json({error:'invalid_comment'})
      const rows=await list(config,db,'photo_comments',[query('equal','id',[id]),query('equal','author_id',[uid])],1)
      if(!rows.length)return res.status(404).json({error:'comment_not_found'})
      const deleted=await remove(config,db,'photo_comments',rows[0].$id||rows[0].id)
      return deleted.ok?res.status(200).json({ok:true}):res.status(503).json({error:'comment_delete_failed'})
    }
    return res.status(400).json({error:'unknown_action'})
  }catch{
    return res.status(503).json({error:'appwrite_feed_unavailable'})
  }
}
