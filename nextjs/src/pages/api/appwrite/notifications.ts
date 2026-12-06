import type { NextApiRequest,NextApiResponse } from 'next'
import {appwriteServerRequest,getAppwriteDatabaseId,getAppwriteServerConfig,getAppwriteSessionCookieName,isSameOriginRequest} from '../../../lib/appwriteServer'
type Row=Record<string,any>
function cookie(req:NextApiRequest,name:string){for(const p of(req.headers.cookie||'').split(';')){const i=p.indexOf('=');if(i>=0&&p.slice(0,i).trim()===name){try{return decodeURIComponent(p.slice(i+1).trim())}catch{return ''}}}return ''}
function q(method:string,attribute?:string,values?:unknown[]){return JSON.stringify({method,...(attribute?{attribute}:{}),...(values?{values}:{})})}
function norm(row:Row){const d=row?.data&&typeof row.data==='object'?row.data:row;return {...d,$id:row?.$id||d?.$id}}
async function list(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,table:string,queries:string[]=[],limit=100){const p=new URLSearchParams();queries.forEach(x=>p.append('queries[]',x));p.append('queries[]',q('limit',undefined,[limit]));p.append('total','false');const r=await appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/${encodeURIComponent(table)}/rows?${p.toString()}`,{useApiKey:true});if(!r.ok)throw new Error('read_failed');return Array.isArray(r.data?.rows)?r.data.rows.map(norm):[]}
async function patch(c:NonNullable<ReturnType<typeof getAppwriteServerConfig>>,db:string,id:string,data:Row){return appwriteServerRequest(c,`tablesdb/${encodeURIComponent(db)}/tables/notifications/rows/${encodeURIComponent(id)}`,{method:'PATCH',useApiKey:true,body:{data}})}
export default async function handler(req:NextApiRequest,res:NextApiResponse){
 res.setHeader('Cache-Control','no-store, private');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Cookie')
 const c=getAppwriteServerConfig(),db=getAppwriteDatabaseId();if(!c||!db)return res.status(503).json({error:'appwrite_not_configured'})
 const secret=cookie(req,getAppwriteSessionCookieName(c.projectId));if(!secret)return res.status(401).json({error:'unauthenticated'})
 const account=await appwriteServerRequest(c,'account',{sessionSecret:secret}),uid=typeof account.data?.$id==='string'?account.data.$id:''
 if(!account.ok||!uid||account.data?.emailVerification!==true)return res.status(401).json({error:'unauthenticated'})
 try{
  if(req.method==='GET'){
   const rows=await list(c,db,'notifications',[q('equal','user_id',[uid]),q('orderDesc','created_at')],100)
   const ids=[...new Set(rows.map(x=>x.actor_id).filter((x):x is string=>typeof x==='string'))]
   const profiles=ids.length?await list(c,db,'profiles',[q('equal','id',ids)],100):[]
   const visible=new Map(profiles.filter(x=>x.is_private!==true||x.id===uid).map(x=>[x.id,{id:x.id,display_name:x.display_name||null,username:x.username||null}]))
   return res.status(200).json({notifications:rows.map(x=>({...x,actor_id:x.actor_id||null})),people:[...visible.values()]})
  }
  if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return res.status(405).json({error:'method_not_allowed'})}
  if(!isSameOriginRequest(req))return res.status(403).json({error:'invalid_origin'})
  const body=req.body&&typeof req.body==='object'?req.body as Row:{},action=String(body.action||'')
  if(action==='mark_all'){
   const rows=await list(c,db,'notifications',[q('equal','user_id',[uid]),q('equal','is_read',[false])],200)
   const results=await Promise.all(rows.map(x=>patch(c,db,x.$id||x.id,{is_read:true})))
   return results.every(x=>x.ok)?res.status(200).json({ok:true,updated:rows.length}):res.status(503).json({error:'mark_all_failed'})
  }
  if(action==='read'){
   const id=typeof body.id==='string'?body.id:''
   if(!id)return res.status(400).json({error:'invalid_notification'})
   const rows=await list(c,db,'notifications',[q('equal','id',[id]),q('equal','user_id',[uid])],1)
   if(!rows.length)return res.status(404).json({error:'notification_not_found'})
   const result=await patch(c,db,rows[0].$id||rows[0].id,{is_read:true})
   return result.ok?res.status(200).json({ok:true}):res.status(503).json({error:'mark_read_failed'})
  }
  return res.status(400).json({error:'unknown_action'})
 }catch{return res.status(503).json({error:'appwrite_notifications_unavailable'})}
}
