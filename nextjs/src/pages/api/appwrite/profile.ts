import type { NextApiRequest, NextApiResponse } from 'next'
import { randomUUID } from 'crypto'
import { appwriteServerRequest, getAppwriteDatabaseId, getAppwriteServerConfig, getAppwriteSessionCookieName, isSameOriginRequest } from '../../../lib/appwriteServer'

type Row = Record<string, any>
function cookie(req: NextApiRequest, name: string) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=')
    if (i >= 0 && part.slice(0,i).trim() === name) { try { return decodeURIComponent(part.slice(i+1).trim()) } catch { return '' } }
  }
  return ''
}
function q(method: string, attribute?: string, values?: unknown[]) { return JSON.stringify({method,...(attribute?{attribute}:{}),...(values?{values}:{})}) }
function norm(row: Row): Row { const data=row?.data&&typeof row.data==='object'?row.data:row; return {...data,$id:row?.$id||data?.$id} }
function array(value: unknown): string[] { if(Array.isArray(value))return value.filter((x):x is string=>typeof x==='string');if(typeof value==='string'){try{const x=JSON.parse(value);return Array.isArray(x)?x.filter((v):v is string=>typeof v==='string'):[]}catch{}}return [] }
async function list(c: NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,queries:string[]=[],limit=100) {
 const p=new URLSearchParams();queries.forEach(x=>p.append('queries[]',x));p.append('queries[]',q('limit',undefined,[limit]));p.append('total','false')
 const r=await appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows?${p.toString()}`,{useApiKey:true})
 if(!r.ok)throw new Error('read_failed');return Array.isArray(r.data?.rows)?r.data.rows.map(norm):[]
}
async function create(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,data:Row,id=randomUUID()){
 return appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows`,{method:'POST',useApiKey:true,body:{rowId:id,data,permissions:[]}})
}
async function patch(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,id:string,data:Row){
 return appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`,{method:'PATCH',useApiKey:true,body:{data}})
}
async function del(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,id:string){
 return appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`,{method:'DELETE',useApiKey:true})
}
function view(row:Row){return {id:row.id,username:row.username||'',display_name:row.display_name||'',avatar_url:row.avatar_url||null,bio:row.bio||'',interests:row.interests||'',is_private:row.is_private===true,age:Number.isInteger(row.age)?row.age:null,city:row.city||'',favorite_music:row.favorite_music||'',hobbies:row.hobbies||'',gender:row.gender||'',gallery_urls:array(row.gallery_urls),last_seen_at:row.last_seen_at||null}}
export default async function handler(req:NextApiRequest,res:NextApiResponse){
 res.setHeader('Cache-Control','no-store, private');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Cookie')
 const c=getAppwriteServerConfig(),db=getAppwriteDatabaseId();if(!c||!db)return res.status(503).json({error:'appwrite_profile_not_configured'})
 const secret=cookie(req,getAppwriteSessionCookieName(c.projectId));if(!secret)return res.status(401).json({error:'unauthenticated'})
 const account=await appwriteServerRequest(c,'account',{sessionSecret:secret}),uid=typeof account.data?.$id==='string'?account.data.$id:''
 if(!account.ok||!uid||account.data?.emailVerification!==true)return res.status(401).json({error:'unauthenticated_or_unverified'})
 try{
  if(req.method==='GET'){
   const target=typeof req.query.id==='string'?req.query.id:uid
   if(!/^[A-Za-z0-9._-]{1,64}$/.test(target))return res.status(400).json({error:'invalid_profile_id'})
   const [profiles,friends,blocks,views,likes,myLikes,follows,myFollows,posts,roles]=await Promise.all([
    list(c,db,'profiles',[q('equal','id',[target])],1),list(c,db,'friend_requests',[q('equal','status',['accepted'])],500),
    list(c,db,'blocks',[q('equal','blocker_id',[uid])],200),list(c,db,'profile_views',[q('equal','profile_id',[target])],1000),
    list(c,db,'profile_likes',[q('equal','to_user_id',[target])],1000),list(c,db,'profile_likes',[q('equal','from_user_id',[uid]),q('equal','to_user_id',[target])],1),
    list(c,db,'profile_follows',[q('equal','followed_id',[target])],1000),list(c,db,'profile_follows',[q('equal','follower_id',[uid]),q('equal','followed_id',[target])],1),
    list(c,db,'posts',[q('equal','author_id',[target]),q('orderDesc','created_at')],200),list(c,db,'user_roles',[q('equal','user_id',[target])],5)])
   const row=profiles[0];if(!row)return res.status(404).json({error:'profile_not_found'})
   const friend=friends.some(x=>(x.sender_id===uid&&x.recipient_id===target)||(x.sender_id===target&&x.recipient_id===uid))
   const blocked=blocks.some(x=>x.blocked_id===target),blockedOther=(await list(c,db,'blocks',[q('equal','blocker_id',[target]),q('equal','blocked_id',[uid])],1)).length>0
   if(target!==uid&&(blockedOther||(row.is_private===true&&!friend&&!blocked)))return res.status(404).json({error:'profile_not_found'})
   const requests=target===uid?[]:await list(c,db,'friend_requests',[q('equal','sender_id',[uid]),q('equal','recipient_id',[target])],1).then(x=>x.length?x:list(c,db,'friend_requests',[q('equal','sender_id',[target]),q('equal','recipient_id',[uid])],1))
   const [badges,defs]=await Promise.all([list(c,db,'user_badges',[q('equal','user_id',[target])],100),list(c,db,'badges',[],100)])
   const badgeMap=new Map(defs.map(x=>[x.id,x])),p=view(row),postPhotos=posts.flatMap(x=>array(x.image_urls).length?array(x.image_urls):(x.image_url?[x.image_url]:[]))
   return res.status(200).json({user:{id:uid},profile:p,isMe:target===uid,friendRequest:requests[0]||null,blocked,friendCount:friends.filter(x=>x.sender_id===target||x.recipient_id===target).length,profileViews:views.length,likeCount:likes.length,liked:myLikes.length>0,followerCount:follows.length,following:myFollows.length>0,profilePhotos:[...new Set([...p.gallery_urls,...postPhotos])],badges:badges.map(x=>badgeMap.get(x.badge_id)).filter(Boolean),role:roles.some(x=>x.role==='admin')?'admin':roles.some(x=>x.role==='moderator')?'moderator':'member'})
  }
  if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).json({error:'method_not_allowed'})}
  if(!isSameOriginRequest(req))return res.status(403).json({error:'invalid_origin'})
  const b=req.body&&typeof req.body==='object'?req.body as Row:{},action=String(b.action||''),target=String(b.target_id||''),now=new Date().toISOString()
  if(action==='save'){
   const username=String(b.username||'').trim().toLowerCase(),age=Number(b.age)
   if(!/^[a-z0-9_]{3,24}$/.test(username)||!Number.isInteger(age)||age<13||age>26)return res.status(400).json({error:'invalid_profile'})
   const data:Row={id:uid,username,display_name:String(b.display_name||'').trim().slice(0,50),bio:String(b.bio||'').trim().slice(0,300),interests:String(b.interests||'').trim().slice(0,180),avatar_url:typeof b.avatar_url==='string'?b.avatar_url:null,is_private:false,age,city:String(b.city||'').trim().slice(0,80),favorite_music:String(b.favorite_music||'').trim().slice(0,120),hobbies:String(b.hobbies||'').trim().slice(0,180),gender:String(b.gender||'').slice(0,40),gallery_urls:JSON.stringify(array(b.gallery_urls)),created_at:now}
   const old=await appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/profiles/rows/${encodeURIComponent(uid)}`,{useApiKey:true});if(old.ok)delete data.created_at;const saved=old.ok?await patch(c,db,'profiles',uid,data):await create(c,db,'profiles',data,uid)
   return saved.ok?res.status(200).json({ok:true,profile:view(data)}):res.status(503).json({error:'profile_save_failed'})
  }
  if(!target||target===uid||!/^[A-Za-z0-9._-]{1,64}$/.test(target))return res.status(400).json({error:'invalid_target'})
  const [targetRows,myBlocks]=await Promise.all([list(c,db,'profiles',[q('equal','id',[target])],1),list(c,db,'blocks',[q('equal','blocker_id',[uid]),q('equal','blocked_id',[target])],1)])
  if(!targetRows.length)return res.status(404).json({error:'profile_not_found'})
  if((await list(c,db,'blocks',[q('equal','blocker_id',[target]),q('equal','blocked_id',[uid])],1)).length)return res.status(404).json({error:'profile_not_found'})
  if(action==='report'){
   const reason=String(b.reason||'').trim().slice(0,1000);if(reason.length<3)return res.status(400).json({error:'invalid_reason'})
   const r=await create(c,db,'reports',{id:randomUUID(),reporter_id:uid,content_type:'profile',content_id:target,reason,status:'pending',created_at:now});return r.ok?res.status(201).json({ok:true}):res.status(503).json({error:'report_failed'})
  }
  if(action==='view'){
   const r=await create(c,db,'profile_views',{id:randomUUID(),profile_id:target,viewer_id:uid,viewed_on:now,created_at:now});return r.ok?res.status(201).json({ok:true}):res.status(503).json({error:'view_failed'})
  }
  if(action==='friend_request'){
   const [old,outgoing]=await Promise.all([list(c,db,'friend_requests',[q('equal','sender_id',[uid]),q('equal','recipient_id',[target])],1),list(c,db,'friend_requests',[q('equal','sender_id',[target]),q('equal','recipient_id',[uid])],1)]);if(old.length||outgoing.length)return res.status(409).json({error:'request_exists'})
   const r=await create(c,db,'friend_requests',{id:randomUUID(),sender_id:uid,recipient_id:target,status:'pending',created_at:now,updated_at:now});return r.ok?res.status(201).json({ok:true}):res.status(503).json({error:'friend_request_failed'})
  }
  if(action==='friend_answer'){
   const id=String(b.request_id||''),answer=b.answer==='accepted'?'accepted':b.answer==='declined'?'declined':''
   if(!id||!answer)return res.status(400).json({error:'invalid_answer'})
   const rows=await list(c,db,'friend_requests',[q('equal','id',[id]),q('equal','recipient_id',[uid]),q('equal','status',['pending'])],1);if(!rows.length)return res.status(404).json({error:'request_not_found'})
   const r=await patch(c,db,'friend_requests',rows[0].$id||rows[0].id,{status:answer,updated_at:now});return r.ok?res.status(200).json({ok:true}):res.status(503).json({error:'friend_answer_failed'})
  }
  if(action==='friend_remove'){
   const rows=await list(c,db,'friend_requests',[q('equal','status',['accepted'])],500),row=rows.find(x=>(x.sender_id===uid&&x.recipient_id===target)||(x.sender_id===target&&x.recipient_id===uid));if(!row)return res.status(404).json({error:'friend_not_found'})
   const r=await del(c,db,'friend_requests',row.$id||row.id);return r.ok?res.status(200).json({ok:true}):res.status(503).json({error:'friend_remove_failed'})
  }
  if(action==='block'){
   if(myBlocks.length){const r=await del(c,db,'blocks',myBlocks[0].$id||myBlocks[0].id);return r.ok?res.status(200).json({blocked:false}):res.status(503).json({error:'block_failed'})}
   const accepted=await list(c,db,'friend_requests',[q('equal','status',['accepted'])],500);const relation=accepted.find(x=>(x.sender_id===uid&&x.recipient_id===target)||(x.sender_id===target&&x.recipient_id===uid));if(relation)await del(c,db,'friend_requests',relation.$id||relation.id)
   const r=await create(c,db,'blocks',{blocker_id:uid,blocked_id:target,created_at:now});return r.ok?res.status(201).json({blocked:true}):res.status(503).json({error:'block_failed'})
  }
  if(action==='like'||action==='follow'){
   const table=action==='like'?'profile_likes':'profile_follows',own=action==='like'?'from_user_id':'follower_id',dest=action==='like'?'to_user_id':'followed_id'
   const rows=await list(c,db,table,[q('equal',own,[uid]),q('equal',dest,[target])],1)
   if(rows.length){const r=await del(c,db,table,rows[0].$id||rows[0].id);return r.ok?res.status(200).json({active:false}):res.status(503).json({error:'social_failed'})}
   const data=action==='like'?{id:randomUUID(),from_user_id:uid,to_user_id:target,created_at:now}:{id:randomUUID(),follower_id:uid,followed_id:target,created_at:now}
   const r=await create(c,db,table,data);return r.ok?res.status(201).json({active:true}):res.status(503).json({error:'social_failed'})
  }
  return res.status(400).json({error:'unknown_action'})
 }catch{return res.status(503).json({error:'appwrite_profile_unavailable'})}
}
