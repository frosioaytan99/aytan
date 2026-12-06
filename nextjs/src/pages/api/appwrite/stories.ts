import type {NextApiRequest,NextApiResponse} from 'next'
import {randomUUID} from 'crypto'
import {appwriteServerRequest,getAppwriteDatabaseId,getAppwriteServerConfig,getAppwriteSessionCookieName,isSameOriginRequest} from '../../../lib/appwriteServer'
import {verifyAppwriteModerationToken} from '../../../lib/appwriteModerationToken'
type Row=Record<string,any>
function cookie(req:NextApiRequest,name:string){for(const p of(req.headers.cookie||'').split(';')){const i=p.indexOf('=');if(i>=0&&p.slice(0,i).trim()===name){try{return decodeURIComponent(p.slice(i+1).trim())}catch{return ''}}}return ''}
function q(method:string,attribute?:string,values?:unknown[]){return JSON.stringify({method,...(attribute?{attribute}:{}),...(values?{values}:{})})}
function norm(row:Row){const d=row?.data&&typeof row.data==='object'?row.data:row;return {...d,$id:row?.$id||d?.$id}}
async function list(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,queries:string[]=[],limit=100){const p=new URLSearchParams();queries.forEach(x=>p.append('queries[]',x));p.append('queries[]',q('limit',undefined,[limit]));p.append('total','false');const r=await appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows?${p.toString()}`,{useApiKey:true});if(!r.ok)throw new Error('read_failed');return Array.isArray(r.data?.rows)?r.data.rows.map(norm):[]}
async function create(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,data:Row){const id=randomUUID();return appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows`,{method:'POST',useApiKey:true,body:{rowId:id,data:{...data,id},permissions:[]}})}
async function remove(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,id:string){return appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows/${encodeURIComponent(id)}`,{method:'DELETE',useApiKey:true})}
export default async function handler(req:NextApiRequest,res:NextApiResponse){
 res.setHeader('Cache-Control','no-store, private');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Cookie')
 const c=getAppwriteServerConfig(),db=getAppwriteDatabaseId();if(!c||!db)return res.status(503).json({error:'appwrite_not_configured'})
 const secret=cookie(req,getAppwriteSessionCookieName(c.projectId));if(!secret)return res.status(401).json({error:'unauthenticated'})
 const account=await appwriteServerRequest(c,'account',{sessionSecret:secret}),uid=typeof account.data?.$id==='string'?account.data.$id:''
 if(!account.ok||!uid||account.data?.emailVerification!==true)return res.status(401).json({error:'unauthenticated'})
 try{
  if(req.method==='GET'){
   const now=new Date().toISOString()
   const [stories,statuses,profiles]=await Promise.all([
    list(c,db,'stories',[q('greaterThan','expires_at',[now]),q('orderDesc','created_at')],100),
    list(c,db,'member_statuses',[q('greaterThan','expires_at',[now]),q('orderDesc','created_at')],100),
    list(c,db,'profiles',[],500)])
   const byId=new Map(profiles.filter(x=>x.is_private!==true||x.id===uid).map(x=>[x.id,{id:x.id,username:x.username||null,display_name:x.display_name||null,avatar_url:x.avatar_url||null}]))
   const visibleStories=stories.filter(x=>x.user_id===uid||byId.has(x.user_id)).map(x=>({...x,profile:byId.get(x.user_id)||null}))
   const visibleStatuses=statuses.filter(x=>x.user_id===uid||byId.has(x.user_id)).map(x=>({...x,profile:byId.get(x.user_id)||null}))
   return res.status(200).json({user:{id:uid},stories:visibleStories,statuses:visibleStatuses})
  }
  if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).json({error:'method_not_allowed'})}
  if(!isSameOriginRequest(req))return res.status(403).json({error:'invalid_origin'})
  const b=req.body&&typeof req.body==='object'?req.body as Row:{},action=String(b.action||''),now=new Date().toISOString()
  if(action==='publish_status'){
   const mood=typeof b.mood==='string'?b.mood.slice(0,8):'😊',body=typeof b.body==='string'?b.body.trim():''
   if(!body||body.length>400)return res.status(400).json({error:'invalid_status'})
   if(!verifyAppwriteModerationToken(c.apiKey,b.moderation_token,uid,body))return res.status(403).json({error:'moderation_required'})
   const result=await create(c,db,'member_statuses',{user_id:uid,mood,body,created_at:now,expires_at:new Date(Date.now()+24*60*60*1000).toISOString()})
   return result.ok?res.status(201).json({ok:true}):res.status(503).json({error:'status_publish_failed'})
  }
  if(action==='delete_status'){
   const id=typeof b.id==='string'?b.id:'',rows=id?await list(c,db,'member_statuses',[q('equal','id',[id]),q('equal','user_id',[uid])],1):[]
   if(!rows.length)return res.status(404).json({error:'status_not_found'})
   const result=await remove(c,db,'member_statuses',rows[0].$id||rows[0].id)
   return result.ok?res.status(200).json({ok:true}):res.status(503).json({error:'status_delete_failed'})
  }
  return res.status(400).json({error:'unknown_action'})
 }catch{return res.status(503).json({error:'appwrite_stories_unavailable'})}
}
