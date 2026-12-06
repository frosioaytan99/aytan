import { useEffect,useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'
import PushNotifications from '../components/PushNotifications'

type Notice={id:string;actor_id:string|null;type:string;title:string;body:string;link:string;is_read:boolean;created_at:string}
type Person={id:string;display_name:string|null;username:string|null}
export default function NotificationsPage(){
 const router=useRouter()
 const [rows,setRows]=useState<Notice[]>([])
 const [people,setPeople]=useState<Person[]>([])
 const [loading,setLoading]=useState(true)
 const [error,setError]=useState('')
 const [uid,setUid]=useState('')
 const [appwriteMode,setAppwriteMode]=useState(false)
 async function load(userId:string,useAppwrite=false){
  if(useAppwrite){const response=await fetch('/api/appwrite/notifications',{cache:'no-store'});const payload=await response.json().catch(()=>({}));if(!response.ok){setError('Impossible de charger les notifications Appwrite.');return}setRows((payload.notifications||[]) as Notice[]);setPeople((payload.people||[]) as Person[]);return}
  const {data,error}=await supabase.from('notifications').select('id,actor_id,type,title,body,link,is_read,created_at').eq('user_id',userId).order('created_at',{ascending:false}).limit(100)
  if(error){setError('Impossible de charger les notifications.');return}
  const items=(data||[]) as Notice[];setRows(items)
  const ids=[...new Set(items.map(x=>x.actor_id).filter(Boolean) as string[])]
  const {data:profiles}=ids.length?await supabase.from('profiles').select('id,display_name,username').in('id',ids):{data:[] as any[]}
  setPeople((profiles||[]) as Person[])
 }
 useEffect(()=>{
  let active=true;let channel:ReturnType<typeof supabase.channel>|null=null
  async function start(){
   const appwriteResponse=await fetch('/api/appwrite/session',{cache:'no-store'})
   const appwritePayload=await appwriteResponse.json().catch(()=>({}))
   if(!active)return
   if(appwriteResponse.ok&&appwritePayload.authenticated&&appwritePayload.user?.id){
    const userId=String(appwritePayload.user.id);setAppwriteMode(true);setUid(userId);await load(userId,true)
    if(!active)return
    const mark=await fetch('/api/appwrite/notifications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'mark_all'}),cache:'no-store'})
    if(mark.ok){setRows(current=>current.map(item=>({...item,is_read:true})));window.dispatchEvent(new Event('weshbien:notifications-read'))}
    else setError('Les notifications ne peuvent pas être marquées comme lues.')
    setLoading(false);return
   }
   setAppwriteMode(false)
   const {data:{user}}=await supabase.auth.getUser()
   if(!active)return
   if(!user){router.replace('/auth');return}
   setUid(user.id);await load(user.id)
   if(!active)return
   const {error:markError}=await supabase.from('notifications').update({is_read:true}).eq('user_id',user.id).eq('is_read',false)
   if(!active)return
   if(!markError){setRows(current=>current.map(item=>({...item,is_read:true})));window.dispatchEvent(new Event('weshbien:notifications-read'))}
   else setError('Les notifications ne peuvent pas être marquées comme lues.')
   setLoading(false)
   channel=supabase.channel('notifications-page-'+user.id).on('postgres_changes',{event:'*',schema:'public',table:'notifications',filter:'user_id=eq.'+user.id},()=>load(user.id)).subscribe()
  }
  start();return()=>{active=false;if(channel)supabase.removeChannel(channel)}
 },[router])
 async function markAll(){
  if(!uid)return
  if(appwriteMode){const response=await fetch('/api/appwrite/notifications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'mark_all'}),cache:'no-store'});if(!response.ok)setError('Impossible de tout marquer comme lu.');else{setRows(v=>v.map(x=>({...x,is_read:true})));window.dispatchEvent(new Event('weshbien:notifications-read'))}return}
  const {error}=await supabase.from('notifications').update({is_read:true}).eq('user_id',uid).eq('is_read',false)
  if(error)setError('Impossible de tout marquer comme lu.');else{setRows(v=>v.map(x=>({...x,is_read:true})));window.dispatchEvent(new Event('weshbien:notifications-read'))}
 }
 async function respondCouple(item:Notice,answer:'accepted'|'declined'){
  const requestId=item.link.split('couple_request=')[1]?.split('&')[0]
  if(!requestId)return
  const {data:{session}}=await supabase.auth.getSession()
  const response=await fetch('/api/couple-request',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+(session?.access_token||'')},body:JSON.stringify({action:'respond',request_id:requestId,answer})})
  const result=await response.json().catch(()=>({}))
  if(!response.ok){setError(result.error==='adults_only'?'Cette fonction est réservée aux membres majeurs.':result.error==='already_in_couple'?'Une des deux personnes est déjà en couple.':'Impossible de répondre à cette demande.');return}
  setRows(current=>current.filter(x=>x.id!==item.id))
  if(answer==='accepted'){
   setError('Vous êtes maintenant en couple 💞')
   if(item.actor_id)await router.push('/profile?id='+encodeURIComponent(item.actor_id))
  }else setError('Demande refusée.')
 }
 async function openNotice(item:Notice){
  if(!item.is_read){if(appwriteMode){const response=await fetch('/api/appwrite/notifications',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'read',id:item.id}),cache:'no-store'});if(response.ok){setRows(v=>v.map(x=>x.id===item.id?{...x,is_read:true}:x));window.dispatchEvent(new Event('weshbien:notifications-read'))}else setError('Impossible de marquer cette notification comme lue.')}else{const {error}=await supabase.from('notifications').update({is_read:true}).eq('id',item.id);if(!error){setRows(v=>v.map(x=>x.id===item.id?{...x,is_read:true}:x));window.dispatchEvent(new Event('weshbien:notifications-read'))}else setError('Impossible de marquer cette notification comme lue.')}}
  router.push(item.link||'/notifications')
 }
 return <main className="member-shell"><header className="member-topbar"><Link href="/" className="brand"><span className="brand-mark">w</span><span>weshbien2<span className="brand-dot">.</span></span></Link><nav className="member-nav"><Link href="/feed">Fil</Link><Link href="/explore">Découvrir</Link><Link href="/forums">Forums</Link><Link href="/inbox">Messages</Link><Link href="/profile">Mon profil</Link></nav></header>
 <div className="notifications-page"><section className="notification-item" style={{display:'grid',gap:8,marginBottom:18}}><div><strong>Notifications sur ton téléphone 🔔</strong><p style={{margin:'5px 0 0',fontSize:13,opacity:.8}}>Active les notifications pour être prévenu des nouveaux messages, même quand tu n’es pas sur Weshbien2. Le navigateur Facebook peut toutefois les bloquer.</p></div>{!appwriteMode?<PushNotifications />:<small>Les notifications push seront reliées à Appwrite dans une prochaine étape.</small>}</section><div className="notifications-heading"><div><span className="member-eyebrow">TON ESPACE PERSONNEL</span><h1>Notifications 🔔</h1><p>Retrouve ici tout ce que tu reçois sur weshbien2.</p></div><button onClick={markAll} disabled={!rows.some(x=>!x.is_read)}>Tout marquer comme lu</button></div>
 {error&&<p className="notice">{error}</p>}
 {loading?<p className="member-muted">Chargement…</p>:rows.length===0?<div className="member-empty card"><h3>Aucune notification</h3><p>Les nouveaux messages, demandes d’amis, J’aime et commentaires apparaîtront ici.</p></div>:<div className="notifications-list">{rows.map(item=>{const person=people.find(p=>p.id===item.actor_id);return <article key={item.id} className={'notification-item '+(!item.is_read?'notification-unread':'')}><span className="notification-symbol">{item.type==='site_report'?'🚩':item.type==='ai_moderation_report'?'🛡️':item.type==='message'?'✉':item.type==='friend_request'?'♡':item.type==='couple_request'?'💞':item.type==='like'?'♥':item.type==='followed_photo'?'📸':item.type==='followed_post'?'📝':item.title==='Question reçue'?'❓':'💬'}</span><span className="notification-copy"><strong>{item.title}</strong><span>{person?(person.display_name||person.username||'Un membre')+' · ':''}{item.body}</span><small>{new Date(item.created_at).toLocaleString('fr-FR')}</small></span>{!item.is_read&&<i/>}{item.type==='couple_request'&&!appwriteMode&&<div className="friend-actions"><button type="button" onClick={()=>respondCouple(item,'accepted')}>Accepter</button><button type="button" className="friend-secondary" onClick={()=>respondCouple(item,'declined')}>Refuser</button></div>}{item.type==='couple_request'&&appwriteMode&&<small>La gestion des demandes de couple Appwrite arrive dans une prochaine étape.</small>}{item.type!=='couple_request'&&<button type="button" className="friend-secondary" onClick={()=>openNotice(item)}>{item.title==='Question reçue'?'Voir son profil pour répondre':'Ouvrir'}</button>}</article>})}</div>}
 <Link className="back-link" href="/feed">← Retour au fil</Link></div></main>
}
