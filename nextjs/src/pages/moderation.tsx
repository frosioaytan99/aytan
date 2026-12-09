import {useCallback,useEffect,useRef,useState} from 'react'
import Link from 'next/link'
import {supabase} from '../lib/supabaseClient'

type Settings={enabled:boolean;blocked_categories:string[]}
type AssistantSettings={enabled:boolean;max_tokens:number}
type Log={id:string;user_id:string|null;user_profile?:{username:string|null;display_name:string|null}|null;recipient_profile?:{username:string|null;display_name:string|null}|null;content:string;image_url:string|null;allowed:boolean;flagged:boolean;categories:Record<string,boolean>;category_scores:Record<string,number>;decision:string;context?:Record<string,any>;created_at:string;reviewed_at:string|null}
type ArchivePhoto={id:string;user_id:string|null;user_profile?:{username:string|null;display_name:string|null}|null;content:string;image_url:string|null;allowed:boolean;flagged:boolean;decision:string;created_at:string;categories:Record<string,boolean>;context?:Record<string,any>}
const LABELS:Record<string,string>={
 harassment:'Harcèlement', 'harassment/threatening':'Menaces et harcèlement',
 hate:'Haine', 'hate/threatening':'Menaces haineuses', violence:'Violence',
 'violence/graphic':'Violence graphique', sexual:'Contenu sexuel',
 'sexual/minors':'Contenu sexuel impliquant des mineurs', 'self-harm':'Automutilation',
 'self-harm/intent':'Intention d’automutilation','self-harm/instructions':'Instructions d’automutilation',
 illicit:'Activités illicites','illicit/violent':'Activités illicites violentes'
}
const CATEGORIES=Object.keys(LABELS)

export default function ModerationPage(){
 const [settings,setSettings]=useState<Settings>({enabled:true,blocked_categories:CATEGORIES})
 const [logs,setLogs]=useState<Log[]>([])
 const [stats,setStats]=useState({analyzed:0,blocked:0,flagged:0,approved:0})
 const [status,setStatus]=useState('Chargement du centre de contrôle…')
 const [busy,setBusy]=useState(false)
 const [filter,setFilter]=useState('all')
 const [allowed,setAllowed]=useState(false)
 const [isAdmin,setIsAdmin]=useState(false)
 const [assistantSettings,setAssistantSettings]=useState<AssistantSettings>({enabled:true,max_tokens:700})
 const [assistantKeyConfigured,setAssistantKeyConfigured]=useState(false)
 const [assistantStatus,setAssistantStatus]=useState('')
 const [assistantBusy,setAssistantBusy]=useState(false)
 const [archivePhotos,setArchivePhotos]=useState<ArchivePhoto[]>([])
 const [archivePage,setArchivePage]=useState(0)
 const [archiveTotal,setArchiveTotal]=useState(0)
 const [archiveLoading,setArchiveLoading]=useState(false)
 const [archiveStatus,setArchiveStatus]=useState('')
 const [shareUsernames,setShareUsernames]=useState<Record<string,string>>({})
 const [shareBusyId,setShareBusyId]=useState('')
 const [descriptionRemaining,setDescriptionRemaining]=useState<number|null>(null)
 const [perchanceQueue,setPerchanceQueue]=useState<any[]>([])
 const [perchanceInviteUsername,setPerchanceInviteUsername]=useState('')
 const [perchanceInviteBusy,setPerchanceInviteBusy]=useState(false)
 const [perchanceAttestations,setPerchanceAttestations]=useState<Record<string,boolean>>({})
 const [perchanceStatus,setPerchanceStatus]=useState('')
 const autoBackfillStarted=useRef(false)

 const request=useCallback(async(method:'GET'|'PATCH'|'POST',body?:any)=>{
  const {data:{session}}=await supabase.auth.getSession()
  if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
  const response=await fetch('/api/admin/ai-moderation',{method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:body?JSON.stringify(body):undefined})
  const payload=await response.json().catch(()=>null)
  if(!response.ok)throw new Error(payload?.error||'Erreur serveur')
  return payload
 },[])

 const load=useCallback(async()=>{
  try{
   const {data:{user}}=await supabase.auth.getUser()
   if(!user){location.href='/auth';return}
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
   // Le serveur vérifie le rôle admin avec la clé service : pas de dépendance aux droits RLS du navigateur.
   const assistantResponse=await fetch('/api/admin/ai-assistant-settings',{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store'})
   const assistantPayload=await assistantResponse.json().catch(()=>null)
   if(assistantResponse.ok){
    setIsAdmin(true)
    setAssistantSettings({enabled:assistantPayload.settings.enabled,max_tokens:assistantPayload.settings.max_tokens})
    setAssistantKeyConfigured(assistantPayload.api_key_configured===true)
    setAssistantStatus(assistantPayload.api_key_configured?'Clé API détectée sur Vercel.':'Clé API absente sur Vercel.')
   }else if(assistantResponse.status===403){
    setIsAdmin(false)
    setAssistantStatus('Les réglages de l’aide IA sont réservés aux administrateurs.')
   }else{
    setAssistantStatus('Réglages de l’aide IA indisponibles : '+(assistantPayload?.error||'erreur serveur'))
   }
   const data=await request('GET')
   setAllowed(true)
   setSettings({enabled:data.settings.enabled,blocked_categories:data.settings.blocked_categories||[]})
   setLogs(data.logs||[])
   setStats(data.stats||{analyzed:0,blocked:0,flagged:0,approved:0})
   setStatus('Centre de contrôle de l’IA prêt.')
   return true
  }catch(e:any){setStatus(e.message||'Impossible de charger les réglages.');return false}
 },[request])


 async function loadPerchanceQueue(){
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)return
   const response=await fetch('/api/perchance-verification?scope=moderation',{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store'})
   const payload=await response.json().catch(()=>null)
   if(response.status===403)return
   if(!response.ok)throw new Error(payload?.error||'Erreur serveur')
   setPerchanceQueue(Array.isArray(payload?.queue)?payload.queue:[])
   setPerchanceStatus('')
  }catch(e:any){setPerchanceStatus('Vérifications Perchance indisponibles : '+(e.message||'erreur'))}
 }
 async function invitePerchanceMember(){
  const username=perchanceInviteUsername.trim().replace(/^@/,'')
  if(!username)return
  setPerchanceInviteBusy(true);setPerchanceStatus('Envoi de l’invitation…')
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
   const response=await fetch('/api/perchance-verification',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({action:'invite',username})})
   const payload=await response.json().catch(()=>null)
   if(!response.ok)throw new Error(payload?.error||'Invitation impossible')
   setPerchanceInviteUsername('')
   setPerchanceStatus('Invitation envoyée à @'+(payload.username||username)+'. La personne devra accepter et envoyer sa photo.')
   await loadPerchanceQueue()
  }catch(e:any){setPerchanceStatus('Invitation impossible : '+(e.message||'erreur'))}
  finally{setPerchanceInviteBusy(false)}
 }
 async function decidePerchanceRequest(requestId:string,decision:'approved'|'rejected'){
  if(decision==='approved'&&!perchanceAttestations[requestId]){setPerchanceStatus('Coche la confirmation de connaissance personnelle avant d’approuver.');return}
  if(!window.confirm(decision==='approved'?'Confirmer : tu connais personnellement cette personne et peux confirmer sa majorité à partir d’informations fiables, indépendantes de la photo ?':'Confirmer le refus de cette demande ?'))return
  setPerchanceStatus('Enregistrement de la décision…')
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
   const response=await fetch('/api/perchance-verification',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({action:'decision',request_id:requestId,decision,attestation_confirmed:decision==='approved'&&perchanceAttestations[requestId]===true})})
   const payload=await response.json().catch(()=>null)
   if(!response.ok)throw new Error(payload?.error||'Décision impossible')
   setPerchanceAttestations(v=>({...v,[requestId]:false}))
   setPerchanceStatus(decision==='approved'?'Demande approuvée. La photo a été supprimée.':'Demande refusée. La photo a été supprimée.')
   await loadPerchanceQueue()
  }catch(e:any){setPerchanceStatus('Décision impossible : '+(e.message||'erreur'))}
 }
 useEffect(()=>{if(allowed)void loadPerchanceQueue()},[allowed])
 async function loadArchive(page:number){
  setArchiveLoading(true);setArchiveStatus('Chargement de l’archive…')
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
   const response=await fetch('/api/admin/ai-photo-archive?page='+page,{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store'})
   const payload=await response.json().catch(()=>null)
   if(!response.ok)throw new Error(payload?.error||'Erreur serveur')
   setArchivePhotos(Array.isArray(payload?.photos)?payload.photos:[])
   setArchiveTotal(Number(payload?.total)||0)
   setArchivePage(Number(payload?.page)||0)
   setArchiveStatus((Number(payload?.total)||0)+' photo(s) conservée(s) dans l’archive.')
  }catch(e:any){setArchiveStatus('Archive indisponible : '+(e.message||'erreur'));setArchivePhotos([])}
  setArchiveLoading(false)
 }
 async function describeOldImages(){
  setArchiveLoading(true);setArchiveStatus('Analyse de toutes les anciennes alertes IA…')
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
   let totalProcessed=0;let remaining=1;let failed=0;let unavailable=0
   while(remaining>0){
    const response=await fetch('/api/admin/ai-moderation-descriptions',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({limit:4})})
    const payload=await response.json().catch(()=>null)
    if(!response.ok)throw new Error(payload?.error||'Erreur serveur')
    const processed=Number(payload?.processed)||0
    remaining=Number(payload?.remaining)||0
    failed+=Number(payload?.failed)||0
    unavailable+=Number(payload?.unavailable)||0
    totalProcessed+=processed
    setDescriptionRemaining(remaining)
    setArchiveStatus(totalProcessed+' description(s) enregistrée(s) ; '+remaining+' ancienne(s) alerte(s) restante(s)…')
    if(processed===0||failed>0)break
   }
   setArchiveStatus(totalProcessed+' description(s) enregistrée(s). '+remaining+' restante(s).'+(unavailable?' '+unavailable+' image(s) indisponible(s).':'')+(failed?' '+failed+' analyse(s) à réessayer.':''))
   await loadArchive(archivePage)
   await load()
  }catch(e:any){setArchiveStatus('Analyse impossible : '+(e.message||'erreur'))}
  setArchiveLoading(false)
 }
 async function shareArchivedPhoto(photo:ArchivePhoto){
  const username=(shareUsernames[photo.id]||'').trim().replace(/^@/,'')
  if(!username){setArchiveStatus('Indique le pseudo du destinataire.');return}
  if(!photo.allowed||photo.decision==='rejected'){setArchiveStatus('Cette photo doit d’abord être autorisée dans le centre de modération.');return}
  if(!window.confirm('Confirmer le partage de cette photo dans la conversation de @'+username+' ? Le message sera envoyé en ton nom de modérateur et la décision sera enregistrée.'))return
  setShareBusyId(photo.id);setArchiveStatus('Envoi de la photo après validation modérateur…')
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
   const response=await fetch('/api/admin/ai-photo-archive-share',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({log_id:photo.id,recipient_username:username})})
   const payload=await response.json().catch(()=>null)
   if(!response.ok)throw new Error(payload?.message||payload?.error||'Partage impossible')
   setArchiveStatus('Photo envoyée à @'+(payload.recipient_username||username)+'. Décision du modérateur enregistrée.')
   setShareUsernames(v=>({...v,[photo.id]:''}))
  }catch(e:any){setArchiveStatus('Partage refusé : '+(e.message||'erreur'))}
  finally{setShareBusyId('')}
 }
 async function downloadArchivedPhoto(photo:ArchivePhoto){
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
   const response=await fetch('/api/admin/ai-photo-archive?download='+encodeURIComponent(photo.id),{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store'})
   if(!response.ok){const payload=await response.json().catch(()=>null);throw new Error(payload?.error||'Téléchargement impossible')}
   const blob=await response.blob()
   const url=URL.createObjectURL(blob)
   const anchor=document.createElement('a');anchor.href=url;anchor.download='weshbien-photo-'+photo.id;document.body.appendChild(anchor);anchor.click();anchor.remove();URL.revokeObjectURL(url)
  }catch(e:any){setArchiveStatus('Récupération impossible : '+(e.message||'erreur'))}
 }
 useEffect(()=>{load().then(async ready=>{if(!ready)return;await loadArchive(0);if(!autoBackfillStarted.current){autoBackfillStarted.current=true;await describeOldImages()}})},[load])

 async function save(next:Settings){
  setBusy(true);setStatus('Enregistrement des réglages…')
  try{const data=await request('PATCH',{enabled:next.enabled,blocked_categories:next.blocked_categories});setSettings({enabled:data.settings.enabled,blocked_categories:data.settings.blocked_categories});setStatus('Réglages enregistrés.')}
  catch(e:any){setStatus('Enregistrement impossible : '+e.message)}
  setBusy(false)
 }
 async function saveAssistant(next:AssistantSettings){
  setAssistantBusy(true);setAssistantStatus('Enregistrement des réglages de Weshbien IA…')
  try{
   const {data:{session}}=await supabase.auth.getSession()
   if(!session?.access_token)throw new Error('Session expirée.')
   const response=await fetch('/api/admin/ai-assistant-settings',{method:'PATCH',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({enabled:next.enabled,max_tokens:next.max_tokens})})
   const payload=await response.json().catch(()=>null)
   if(!response.ok)throw new Error(payload?.error||'Erreur serveur')
   setAssistantSettings({enabled:payload.settings.enabled,max_tokens:payload.settings.max_tokens})
   setAssistantKeyConfigured(payload.api_key_configured===true)
   setAssistantStatus('Réglages de Weshbien IA enregistrés.')
  }catch(e:any){setAssistantStatus('Enregistrement impossible : '+(e.message||'erreur'))}
  setAssistantBusy(false)
 }
 async function review(log:Log,decision:'approved'|'rejected'){
  setBusy(true)
  try{const result=await request('POST',{log_id:log.id,decision});setLogs(v=>v.map(x=>x.id===log.id?{...x,allowed:decision==='approved',decision,reviewed_at:new Date().toISOString(),context:result.restored_message_id?{...(x.context||{}),restored_message_id:result.restored_message_id}:x.context}:x));setStatus(decision==='approved'?(result.restored_post_id?'Image approuvée et publiée dans le fil 18+.':result.restored_message_id?'Photo autorisée et remise dans la conversation d’origine.':'Décision marquée comme approuvée dans le journal.'):'Décision marquée comme rejetée dans le journal.')}
  catch(e:any){setStatus('Révision impossible : '+e.message)}
  setBusy(false)
 }
 const visible=logs.filter(log=>filter==='all'||(filter==='blocked'&&!log.allowed)||(filter==='allowed'&&log.allowed)||(filter==='flagged'&&log.flagged))
 return <main className="app-shell"><header className="app-header"><Link className="brand" href="/">weshbien2<span>.</span></Link><nav><Link href="/admin">Administration</Link><Link href="/feed">Fil</Link></nav></header><section className="directory">
 <small>SÉCURITÉ DE LA COMMUNAUTÉ</small><h1>Centre de contrôle de l’IA</h1><p>{status}</p>
 {isAdmin&&<div className="card profile-form"><h2>Réglages de l’aide Weshbien IA</h2><p>Contrôle l’accès à l’assistant de discussion et la longueur de ses réponses. Ces réglages sont réservés aux administrateurs.</p><p><b>État de la clé OpenAI :</b> {assistantKeyConfigured?'Clé détectée dans Vercel':'Aucune clé détectée dans Vercel'} <small>(cela ne vérifie pas son solde ni sa validité)</small></p><button disabled={assistantBusy} onClick={()=>saveAssistant({...assistantSettings,enabled:!assistantSettings.enabled})}>{assistantSettings.enabled?'Désactiver l’aide IA':'Activer l’aide IA'}</button><label style={{display:'grid',gap:6,marginTop:14,maxWidth:320}}>Longueur des réponses<select value={assistantSettings.max_tokens} disabled={assistantBusy} onChange={e=>saveAssistant({...assistantSettings,max_tokens:Number(e.target.value)})}><option value={400}>Courtes</option><option value={700}>Normales</option><option value={1200}>Détaillées</option></select></label><small>{assistantStatus}</small></div>}
 {allowed&&<>
 <div className="card profile-form"><h2>État de la modération automatique</h2><p>{settings.enabled?'L’IA analyse les textes des forums et les photos envoyées dans le fil, les stories et les profils.':'La modération automatique des textes et des photos est en pause.'}</p><button disabled={busy} onClick={()=>save({...settings,enabled:!settings.enabled})}>{settings.enabled?'Mettre l’IA en pause':'Réactiver la modération IA'}</button></div>
 <div className="card profile-form"><h2>Règles de détection</h2><p>Coche les catégories que l’IA doit bloquer automatiquement.</p><div className="moderation-category-list">{CATEGORIES.map(category=><label key={category} className="moderation-category"><input type="checkbox" checked={settings.blocked_categories.includes(category)} disabled={busy} onChange={e=>{const next=e.target.checked?[...settings.blocked_categories,category]:settings.blocked_categories.filter(x=>x!==category);save({...settings,blocked_categories:next})}}/><span>{LABELS[category]}</span></label>)}</div></div>
 <div className="admin-stats-grid">{[['Analysés',stats.analyzed],['Bloqués',stats.blocked],['Signalés par l’IA',stats.flagged],['Approuvés après revue',stats.approved]].map(([label,value])=><div className="card" key={String(label)}><small>{label}</small><h2>{value}</h2></div>)}</div>
 <div className="card profile-form"><h2>Historique des analyses</h2><p>Les 100 dernières analyses effectuées par l’IA.</p><div className="report-actions">{[['all','Tout'],['blocked','Bloqués'],['allowed','Autorisés'],['flagged','Signalés']].map(([key,label])=><button key={key} onClick={()=>setFilter(key)} aria-pressed={filter===key}>{label}</button>)}</div>
 {visible.length===0?<p>Aucune analyse dans cette catégorie.</p>:visible.map(log=><article className="report-row" key={log.id}><b>{log.context?.purpose==='individual_post'?'Publication Perchance destinée au fil 18+ · En attente de validation':log.allowed?'Contenu autorisé':'Contenu bloqué'}{log.flagged?' · Signalé par l’IA':''}</b><small>{new Date(log.created_at).toLocaleString('fr-FR')} · {log.user_profile?.username?'Membre : @'+log.user_profile.username:log.user_profile?.display_name?'Membre : '+log.user_profile.display_name:log.user_id?'Membre sans pseudo':'Utilisateur inconnu'}{log.user_id&&!log.user_profile?' · Profil introuvable':''}</small><small><b>Origine :</b> {log.context?.purpose==='private_message'?<>Discussion privée entre {log.user_profile?.username?'@'+log.user_profile.username:log.user_profile?.display_name||'membre non identifié'} et {log.recipient_profile?.username?'@'+log.recipient_profile.username:log.recipient_profile?.display_name||'membre non identifié'}</>:log.context?.purpose==='individual_post'?'Publication Perchance dans le fil 18+':'Origine non enregistrée (ancienne image ou source non transmise).'}</small><p className="moderation-log-content">{log.content}</p>{log.context?.visual_description?<p><b>Description visuelle de l’IA :</b> {log.context.visual_description}</p>:log.context?.visual_description_error?<p><b>Description non générée :</b> <code>{log.context.visual_description_error}</code>. Tu peux relancer l’analyse depuis l’archive.</p>:log.flagged&&log.image_url?<p><b>Description visuelle :</b> En attente d’analyse.</p>:null}{log.image_url?<div style={{margin:'12px 0'}}><a href={log.image_url} target="_blank" rel="noreferrer"><img src={log.image_url} alt="Image vérifiée par l’IA" loading="lazy" style={{display:'block',width:'auto',maxWidth:'min(100%,420px)',maxHeight:360,objectFit:'contain',borderRadius:14,border:'1px solid #e5e7ef'}}/></a><small>Image privée — visible uniquement par les modérateurs connectés.</small></div>:null}<small>Catégories : {Object.entries(log.categories||{}).filter(([,v])=>v).map(([k])=>LABELS[k]||k).join(', ')||'Aucune'}</small><small>Décision : {log.decision==='automatic'?'Automatique':log.decision==='approved'?'Approuvée par un modérateur':'Rejetée par un modérateur'}</small>{log.decision==='automatic'&&<div className="report-actions"><button disabled={busy} onClick={()=>review(log,'approved')}>{log.context?.purpose==='private_message'?'Autoriser et remettre dans la discussion':log.context?.purpose==='individual_post'?'Approuver et publier dans le fil 18+':'Marquer comme approuvé'}</button><button disabled={busy} onClick={()=>review(log,'rejected')}>Confirmer le blocage</button></div>}</article>)}
 </div>
 <div className="card profile-form">
  <h2>Vérifications Perchance — 18+</h2>
  <p>Les invitations et demandes sont traitées uniquement par les administrateurs et modérateurs. La photo sert à reconnaître le membre, jamais à estimer son âge. Une approbation exige que le modérateur connaisse personnellement la personne et puisse confirmer sa majorité à partir d’informations fiables indépendantes de son apparence.</p>
  <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) auto',gap:8,alignItems:'end'}}>
   <label style={{display:'grid',gap:5,fontSize:13}}>Inviter un membre par pseudo
    <input value={perchanceInviteUsername} onChange={e=>setPerchanceInviteUsername(e.target.value)} placeholder="@pseudo" maxLength={40} disabled={perchanceInviteBusy} style={{padding:10,borderRadius:9,minWidth:0}}/>
   </label>
   <button disabled={perchanceInviteBusy||!perchanceInviteUsername.trim()} onClick={invitePerchanceMember}>{perchanceInviteBusy?'Envoi…':'Envoyer invitation'}</button>
  </div>
  {perchanceStatus&&<p role="status">{perchanceStatus}</p>}
  {perchanceQueue.length===0?<p>Aucune invitation ou demande en attente.</p>:perchanceQueue.map(item=><article className="report-row" key={item.id}>
   <b>{item.status==='invited'?'Invitation envoyée — en attente du consentement': 'Demande de vérification à examiner'}</b>
   <small>{item.user_profile?.username?'@'+item.user_profile.username:'Membre'} · {new Date(item.created_at).toLocaleString('fr-FR')}</small>
   {item.status==='pending_review'?<>
    {item.photo_url?<img src={item.photo_url} alt="Photo envoyée avec consentement pour reconnaître le membre" loading="lazy" style={{display:'block',width:'auto',maxWidth:'min(100%,360px)',maxHeight:320,objectFit:'contain',borderRadius:12,margin:'12px 0'}}/>:<p>Photo privée momentanément indisponible. Recharge la file pour obtenir un nouveau lien.</p>}
    <p style={{fontSize:13}}>Examine uniquement si tu connais réellement ce membre. Ne déduis pas son âge à partir de son visage ou de son apparence.</p>
    <label style={{display:'flex',gap:9,alignItems:'flex-start',fontSize:13,lineHeight:1.5,margin:'12px 0'}}>
     <input type="checkbox" checked={perchanceAttestations[item.id]===true} onChange={e=>setPerchanceAttestations(v=>({...v,[item.id]:e.target.checked}))} style={{marginTop:3}}/>
     <span>Je connais personnellement cette personne et je peux confirmer qu’elle a au moins 18 ans à partir d’informations fiables, indépendantes de cette photo.</span>
    </label>
    <div className="report-actions"><button disabled={!perchanceAttestations[item.id]} onClick={()=>decidePerchanceRequest(item.id,'approved')}>✓ Approuver et autoriser Perchance</button><button onClick={()=>decidePerchanceRequest(item.id,'rejected')}>Refuser</button></div>
   </>:<p>Le membre doit accepter l’invitation et envoyer sa photo avant que tu puisses prendre une décision.</p>}
  </article>)}
 </div>
 <div className="card profile-form">
  <h2>Archive des photos de Weshbien IA</h2>
  <p>Toutes les photos et images analysées sont conservées ici, qu’elles aient été acceptées, bloquées ou approuvées ensuite par un modérateur. Cette archive est indépendante des décisions de modération.</p>
  <small>{archiveStatus}</small>
  <div className="report-actions"><button disabled={archiveLoading} onClick={describeOldImages}>Décrire les anciennes alertes IA (lot de 4)</button>{descriptionRemaining!==null?<small>{descriptionRemaining} restante(s)</small>:null}</div>
  {archiveLoading?<p>Chargement des photos…</p>:archivePhotos.length===0?<p>Aucune photo archivée sur cette page.</p>:archivePhotos.map(photo=><article className="report-row" key={photo.id}>
   <b>{photo.allowed?'Acceptée':'Bloquée'}{photo.flagged?' · Signalée par l’IA':''}</b>
   <small>{new Date(photo.created_at).toLocaleString('fr-FR')} · {photo.user_profile?.username?'Membre : @'+photo.user_profile.username:photo.user_profile?.display_name?'Membre : '+photo.user_profile.display_name:photo.user_id?'Membre sans pseudo':'Utilisateur inconnu'}{photo.user_id&&!photo.user_profile?' · Profil introuvable':''}</small>
   {photo.flagged?<p><b>Description visuelle de l’IA :</b> {photo.context?.visual_description||'Description en attente de traitement.'}{!photo.context?.visual_description&&photo.context?.visual_description_error?<><br/><b>Erreur technique :</b> <code>{photo.context.visual_description_error}</code></>:null}</p>:null}
   {photo.image_url?<div style={{margin:'12px 0'}}><a href={photo.image_url} target="_blank" rel="noreferrer"><img src={photo.image_url} alt="Photo archivée" loading="lazy" style={{display:'block',width:'auto',maxWidth:'min(100%,420px)',maxHeight:360,objectFit:'contain',borderRadius:14,border:'1px solid #e5e7ef'}}/></a></div>:<p>Aperçu temporairement indisponible.</p>}
   <small>{photo.decision==='approved'?'Approuvée par un modérateur':photo.decision==='rejected'?'Rejetée par un modérateur':photo.decision==='trusted_bypass'?'Autorisation spéciale':photo.decision==='automatic'?'Décision automatique':photo.decision}</small>
   <div className="report-actions"><button disabled={!photo.image_url} onClick={()=>downloadArchivedPhoto(photo)}>⬇ Récupérer la photo</button></div>
   <div style={{display:'grid',gridTemplateColumns:'minmax(0,1fr) auto',gap:8,alignItems:'end',marginTop:10}}>
    <label style={{display:'grid',gap:5,fontSize:13}}>Pseudo du destinataire
     <input value={shareUsernames[photo.id]||''} onChange={e=>setShareUsernames(v=>({...v,[photo.id]:e.target.value}))} placeholder="@pseudo" maxLength={40} disabled={shareBusyId===photo.id||!photo.allowed||photo.decision==='rejected'} style={{padding:10,borderRadius:9,minWidth:0}}/>
    </label>
    <button disabled={shareBusyId===photo.id||!photo.allowed||photo.decision==='rejected'||!(shareUsernames[photo.id]||'').trim()} onClick={()=>shareArchivedPhoto(photo)}>{shareBusyId===photo.id?'Envoi…':'✓ Valider et envoyer'}</button>
   </div>
   <small>Le partage est réservé aux modérateurs. La photo doit déjà être autorisée. Elle sera envoyée en ton nom, et le destinataire doit être ton ami sur Weshbien2.</small>
  </article>)}
  <div className="report-actions">
   <button disabled={archiveLoading||archivePage===0} onClick={()=>loadArchive(archivePage-1)}>← Précédent</button>
   <small>Page {archivePage+1} / {Math.max(1,Math.ceil(archiveTotal/25))}</small>
   <button disabled={archiveLoading||(archivePage+1)*25>=archiveTotal} onClick={()=>loadArchive(archivePage+1)}>Suivant →</button>
  </div>
 </div>
 <p><small>Important : les actions de revue enregistrent la décision du modérateur dans l’historique. Elles ne suppriment pas les photos de l’archive.</small></p>
 </>}
 </section></main>
}
