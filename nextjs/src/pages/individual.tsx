import { useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { supabase } from '../lib/supabaseClient'
import MemberAvatar from '../components/MemberAvatar'
import CommunityImage from '../components/CommunityImage'
import { isAllowedCommunityImage, communityImageExtension } from '../lib/communityMedia'
import { uploadModeratedCommunityImage } from '../lib/uploadModeratedCommunityImage'
import { parsePerchanceImageMessage } from '../lib/perchanceBridge'

type Comment = { id:string; post_id:string; author_id:string; body:string; created_at:string; profile?:any }
type Post = { id:string; author_id:string; body:string; image_urls:string[]; created_at:string; is_anonymous?:boolean; profile?:any; likes:number; liked:boolean; comments:Comment[] }

export default function IndividualPage() {
  const [accepted,setAccepted]=useState(false)
  const [ageCheckDone,setAgeCheckDone]=useState(false)
  const [adultRestricted,setAdultRestricted]=useState(false)
  const [activeTab,setActiveTab]=useState<'fil'|'reglement'|'perchance'>('fil')
  const [posts,setPosts]=useState<Post[]>([])
  const [userId,setUserId]=useState('')
  const [canModerate,setCanModerate]=useState(false)
  const [deleting,setDeleting]=useState('')
  const [body,setBody]=useState('')
  const [files,setFiles]=useState<File[]>([])
  const [previews,setPreviews]=useState<string[]>([])
  const [drafts,setDrafts]=useState<Record<string,string>>({})
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState('')
  const [loading,setLoading]=useState(true)
  const [perchanceVerification,setPerchanceVerification]=useState<any>(null)
  const [verificationFile,setVerificationFile]=useState<File|null>(null)
  const [verificationConsent,setVerificationConsent]=useState(false)
  const [verificationBusy,setVerificationBusy]=useState(false)
  const [verificationStatus,setVerificationStatus]=useState('')
  const [perchanceImage,setPerchanceImage]=useState<File|null>(null)
  const [perchanceTargets,setPerchanceTargets]=useState<any[]>([])
  const [perchanceTargetId,setPerchanceTargetId]=useState('')
  const [perchanceTargetsLoading,setPerchanceTargetsLoading]=useState(false)
  const [perchanceSendBusy,setPerchanceSendBusy]=useState(false)
  const [perchanceTransferStatus,setPerchanceTransferStatus]=useState('')
  const [perchanceReady,setPerchanceReady]=useState(false)
  const [perchanceDescription,setPerchanceDescription]=useState('')
  const [perchanceNegative,setPerchanceNegative]=useState('')
  const [perchanceArtStyle,setPerchanceArtStyle]=useState('')
  const [perchanceShape,setPerchanceShape]=useState('portrait')
  const [perchanceNumImages,setPerchanceNumImages]=useState(1)
  const [perchanceLibraryImages,setPerchanceLibraryImages]=useState<any[]>([])
  const [perchanceBusy,setPerchanceBusy]=useState(false)
  const perchanceFrameRef=useRef<HTMLIFrameElement|null>(null)
  const perchanceOriginRef=useRef<string|null>(null)

  function sendPerchanceCommand(type:string,extra:Record<string,any>={}){
    const target=perchanceFrameRef.current?.contentWindow
    if(!target){setPerchanceTransferStatus('Le générateur Perchance n’est pas encore chargé.');return}
    const requestId='wb2-'+Date.now()+'-'+Math.random().toString(36).slice(2,8)
    target.postMessage({type,...extra,requestId},perchanceOriginRef.current||'*')
    return requestId
  }
  function pingPerchance(){setPerchanceTransferStatus('Connexion au générateur…');sendPerchanceCommand('weshbien2:ping')}
  function readPerchanceImages(){setPerchanceBusy(true);setPerchanceTransferStatus('Récupération des images Perchance…');sendPerchanceCommand('weshbien2:get-images',{limit:20})}
  function generateViaPerchance(){
    if(!perchanceDescription.trim()){setPerchanceTransferStatus('Décris d’abord l’image à générer.');return}
    setPerchanceBusy(true);setPerchanceTransferStatus('Demande de génération envoyée à Perchance…')
    sendPerchanceCommand('weshbien2:generate',{description:perchanceDescription.trim(),negative:perchanceNegative,artStyle:perchanceArtStyle,shape:perchanceShape,numImages:perchanceNumImages,autoSend:false})
  }
  function replyToPerchance(target:Window|null,status:string,message:string,requestId?:string,targetOrigin?:string){
    if(!target)return
    target.postMessage({type:'weshbien2:perchance-ack',ok:status!=='rejected',status,message,requestId},targetOrigin||perchanceOriginRef.current||'*')
  }

  async function loadPerchanceStatus(){
    const {data:{session}}=await supabase.auth.getSession()
    if(!session?.access_token)return
    const response=await fetch('/api/perchance-verification',{headers:{Authorization:'Bearer '+session.access_token},cache:'no-store'})
    const payload=await response.json().catch(()=>null)
    if(!response.ok)throw new Error(payload?.error||'Vérification indisponible')
    setPerchanceVerification(payload)
  }

  async function loadPerchanceTransferTargets(){
    if(perchanceTargetsLoading)return
    setPerchanceTargetsLoading(true);setPerchanceTransferStatus('Chargement des discussions…')
    try{
      const {data:{user}}=await supabase.auth.getUser()
      if(!user)throw new Error('Session expirée. Reconnecte-toi.')
      const {data:history,error}=await supabase.from('messages').select('sender,recipient').or('sender.eq.'+user.id+',recipient.eq.'+user.id).order('created_at',{ascending:false}).limit(300)
      if(error)throw error
      const ids=[...new Set((history||[]).map((row:any)=>row.sender===user.id?row.recipient:row.sender).filter((id:string)=>id&&id!==user.id))]
      const {data:profiles,error:profileError}=ids.length?await supabase.from('profiles').select('id,display_name,username').in('id',ids):{data:[],error:null}
      if(profileError)throw profileError
      setPerchanceTargets(profiles||[])
      setPerchanceTransferStatus(profiles?.length?'Choisis la discussion de destination.':'Aucune discussion trouvée. Échange d’abord avec un membre.')
    }catch(error:any){setPerchanceTransferStatus(error?.message||'Impossible de charger les discussions.')}
    finally{setPerchanceTargetsLoading(false)}
  }

  async function sendPerchanceImage(fileOverride?:File,automatic=false,sourceWindow:Window|null=null){
    const imageToSend=fileOverride||perchanceImage
    if(!imageToSend||!perchanceTargetId||perchanceSendBusy)return
    if(!isAllowedCommunityImage(imageToSend)){setPerchanceTransferStatus('Image JPG, PNG, WEBP ou GIF de 8 Mo maximum.');return}
    if(!automatic&&!window.confirm('Envoyer cette image créée avec Perchance dans la discussion sélectionnée ? Elle sera vérifiée avant envoi.'))return
    setPerchanceSendBusy(true);setPerchanceTransferStatus('Modération automatique de l’image…')
    try{
      await uploadModeratedCommunityImage(imageToSend,'private_message',perchanceTargetId,'perchance')
      setPerchanceImage(null);setPerchanceTransferStatus('Image modérée et envoyée dans la discussion !')
      replyToPerchance(sourceWindow||perchanceFrameRef.current?.contentWindow||null,'delivered','Image modérée et envoyée dans la discussion sélectionnée.')
    }catch(error:any){
      const message=error?.message||'Le transfert a échoué.'
      setPerchanceTransferStatus(message)
      replyToPerchance(sourceWindow||perchanceFrameRef.current?.contentWindow||null,'rejected',message)
    }finally{setPerchanceSendBusy(false)}
  }

  async function submitPerchanceVerification(e:any){
    e.preventDefault()
    if(!verificationConsent){setVerificationStatus('Tu dois accepter explicitement avant d’envoyer ta photo.');return}
    if(!verificationFile){setVerificationStatus('Ajoute une photo de ton visage pour que le modérateur puisse te reconnaître.');return}
    if(!['image/jpeg','image/png','image/webp'].includes(verificationFile.type)){setVerificationStatus('Formats acceptés : JPG, PNG ou WEBP.');return}
    if(verificationFile.size>8*1024*1024){setVerificationStatus('La photo doit faire 8 Mo maximum.');return}
    setVerificationBusy(true);setVerificationStatus('Envoi sécurisé de ta demande…')
    try{
      const imageBase64=await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader()
        reader.onerror=()=>reject(new Error('Lecture de la photo impossible.'))
        reader.onload=()=>{
          const image=new Image()
          image.onerror=()=>reject(new Error('Photo illisible.'))
          image.onload=()=>{
            const scale=Math.min(1,640/Math.max(image.width,image.height))
            const canvas=document.createElement('canvas')
            canvas.width=Math.max(1,Math.round(image.width*scale))
            canvas.height=Math.max(1,Math.round(image.height*scale))
            const context=canvas.getContext('2d')
            if(!context){reject(new Error('Préparation de la photo impossible.'));return}
            context.drawImage(image,0,0,canvas.width,canvas.height)
            resolve(canvas.toDataURL('image/jpeg',0.72))
          }
          image.src=String(reader.result||'')
        }
        reader.readAsDataURL(verificationFile)
      })
      const {data:{session}}=await supabase.auth.getSession()
      if(!session?.access_token)throw new Error('Session expirée. Reconnecte-toi.')
      const invitationId=perchanceVerification?.request?.status==='invited'?perchanceVerification.request.id:undefined
      const response=await fetch('/api/perchance-verification',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},body:JSON.stringify({action:'submit_photo',consent:true,image_base64:imageBase64,invitation_id:invitationId})})
      const payload=await response.json().catch(()=>null)
      if(!response.ok)throw new Error(payload?.error||'Envoi impossible')
      setVerificationFile(null);setVerificationConsent(false)
      setVerificationStatus('Demande envoyée. Un modérateur doit maintenant l’examiner.')
      await loadPerchanceStatus()
    }catch(error:any){setVerificationStatus(error.message||'Demande impossible.')}
    finally{setVerificationBusy(false)}
  }

  useEffect(()=>{
    if(activeTab==='perchance')void loadPerchanceStatus().catch((error:any)=>setVerificationStatus(error.message||'Vérification indisponible.'))
  },[activeTab])

  useEffect(()=>{
    const receivePerchanceImage=async(event:MessageEvent)=>{
      const hostname=(()=>{try{return new URL(event.origin).hostname}catch{return ''}})()
      const validPerchanceOrigin=hostname==='perchance.org'||hostname.endsWith('.perchance.org')
      const fromEmbeddedFrame=event.source===perchanceFrameRef.current?.contentWindow
      const fromStandalonePerchance=!!window.opener&&event.source===window.opener
      if(!validPerchanceOrigin||(!fromEmbeddedFrame&&!fromStandalonePerchance))return
      if(fromEmbeddedFrame){
        if(perchanceOriginRef.current&&event.origin!==perchanceOriginRef.current)return
        if(!perchanceOriginRef.current)perchanceOriginRef.current=event.origin
      }
      const perchanceEventType=event.data?.type
      if(perchanceEventType==='weshbien2:perchance-ready'||perchanceEventType==='ready'){setPerchanceReady(true);setPerchanceTransferStatus('✓ Générateur Perchance connecté à Weshbien2.');return}
      if(perchanceEventType==='weshbien2:perchance-images'||perchanceEventType==='images'){
        const images=Array.isArray(event.data.images)?event.data.images:[]
        setPerchanceLibraryImages(images);setPerchanceBusy(false)
        setPerchanceTransferStatus(images.length?images.length+' image(s) récupérée(s) depuis Perchance.':'Aucune image enregistrée dans Perchance.');return
      }
      if(perchanceEventType==='weshbien2:perchance-generated'||perchanceEventType==='generated'){setPerchanceBusy(false);setPerchanceTransferStatus(event.data.message||'Génération terminée dans Perchance.');return}
      if(perchanceEventType==='weshbien2:perchance-generating'||perchanceEventType==='generating'){setPerchanceTransferStatus('⏳ Perchance génère les images…');return}
      const payload=parsePerchanceImageMessage(event.data)
      if(!payload){
        if(perchanceEventType==='weshbien2:perchance-image'||perchanceEventType==='image'){
          setPerchanceTransferStatus('Image reçue invalide ou trop volumineuse.')
          replyToPerchance(event.source as Window,'rejected','Image invalide ou trop volumineuse.',event.data?.requestId,event.origin)
        }
        return
      }
      try{
        const response=await fetch(payload.imageDataUrl)
        if(!response.ok)throw new Error('Lecture de l’image reçue impossible.')
        const blob=await response.blob()
        const extension=blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1]
        const file=new File([blob],'perchance-'+Date.now()+'.'+extension,{type:blob.type})
        if(!isAllowedCommunityImage(file))throw new Error('Image non acceptée : JPG, PNG, WEBP ou GIF, 8 Mo maximum.')
        setPerchanceImage(file)
        // Accuser réception de chaque image, notamment celles renvoyées depuis Perchance ouvert seul.
        replyToPerchance(event.source as Window,'received','Image reçue par Weshbien2.',event.data?.requestId,event.origin)
        if(payload.autoSend&&fromEmbeddedFrame){
          if(!perchanceTargetId){setPerchanceTransferStatus('Image reçue. Choisis d’abord une discussion sur Weshbien2 pour autoriser l’envoi automatique.')}
          else if(perchanceSendBusy){setPerchanceTransferStatus('Image reçue, mais un autre envoi est déjà en cours. Tu peux la renvoyer manuellement.')}
          else void sendPerchanceImage(file,true,event.source as Window)
        }else{
          setPerchanceTransferStatus('Image reçue depuis Perchance. Vérifie le destinataire puis appuie sur Envoyer.')
        }
      }catch(error:any){
        const message=error?.message||'Impossible de lire l’image reçue depuis Perchance.'
        setPerchanceTransferStatus(message)
        replyToPerchance(event.source as Window,'rejected',message,event.data?.requestId,event.origin)
      }
    }
    window.addEventListener('message',receivePerchanceImage)
    return()=>window.removeEventListener('message',receivePerchanceImage)
  },[perchanceTargetId,perchanceSendBusy])

  async function loadFeed(){
    const {data:{user}}=await supabase.auth.getUser()
    if(!user){window.location.href='/auth';return}
    setUserId(user.id)
    const {data:role}=await supabase.from('user_roles').select('role').eq('user_id',user.id).maybeSingle()
    setCanModerate(role?.role==='admin'||role?.role==='moderator')
    const {data,error}=await supabase.from('individual_posts').select('*').order('created_at',{ascending:false}).limit(50)
    if(error){setStatus('Impossible de charger le fil : '+error.message);setLoading(false);return}
    const rows=data||[],ids=rows.map((p:any)=>p.id)
    const [likesResult,commentsResult]=await Promise.all([
      ids.length?supabase.from('individual_post_likes').select('post_id,user_id').in('post_id',ids):Promise.resolve({data:[]}),
      ids.length?supabase.from('individual_post_comments').select('id,post_id,author_id,body,created_at').in('post_id',ids).order('created_at',{ascending:true}):Promise.resolve({data:[]})
    ])
    const likes=likesResult.data,comments=commentsResult.data
    const authorIds=[...new Set([...rows.map((p:any)=>p.author_id),...(comments||[]).map((c:any)=>c.author_id)])]
    const {data:profiles}=authorIds.length?await supabase.from('profiles').select('id,username,display_name,avatar_url').in('id',authorIds):{data:[]}
    setPosts(rows.map((p:any)=>({...p,profile:profiles?.find((x:any)=>x.id===p.author_id),likes:likes?.filter((x:any)=>x.post_id===p.id).length||0,liked:!!likes?.some((x:any)=>x.post_id===p.id&&x.user_id===user.id),comments:(comments||[]).filter((c:any)=>c.post_id===p.id).map((c:any)=>({...c,profile:profiles?.find((x:any)=>x.id===c.author_id)}))})))
    setLoading(false)
  }

  useEffect(()=>{
    let active=true
    ;(async()=>{
      const {data:{user}}=await supabase.auth.getUser()
      if(!user){window.location.href='/auth';return}
      const [{data:profile},{data:role}]=await Promise.all([
        supabase.from('profiles').select('age').eq('id',user.id).maybeSingle(),
        supabase.from('user_roles').select('role').eq('user_id',user.id).maybeSingle()
      ])
      if(!active)return
      const staff=role?.role==='admin'||role?.role==='moderator'
      setUserId(user.id);setCanModerate(staff)
      setAdultRestricted(!staff&&Number(profile?.age)<18)
      setAgeCheckDone(true)
    })()
    return()=>{active=false}
  },[])
  useEffect(()=>{if(accepted&&!adultRestricted)void loadFeed()},[accepted,adultRestricted])

  function acceptWarning(){
    setAccepted(true)
  }

  async function publish(e:any){
    e.preventDefault()
    if((!body.trim()&&!files.length)||!userId)return
    if(files.length>10){setStatus('Tu peux ajouter jusqu’à 10 images.');return}
    if(files.some(f=>!isAllowedCommunityImage(f))){setStatus('Images JPG, PNG, WEBP ou GIF uniquement, 8 Mo maximum chacune.');return}
    setBusy(true);setStatus('')
    const urls:string[]=[]
    try{
      for(const file of files){
        const path=userId+'/individual/'+Date.now()+'-'+Math.random().toString(36).slice(2,10)+'.'+communityImageExtension(file)
        const {error}=await supabase.storage.from('community-private').upload(path,file,{contentType:file.type,upsert:false})
        if(error)throw error
        urls.push('private-media:'+path)
      }
      const {error}=await supabase.from('individual_posts').insert({author_id:userId,body:body.trim(),image_urls:urls})
      if(error)throw error
      setBody('');setFiles([]);previews.forEach(URL.revokeObjectURL);setPreviews([])
      setStatus('Publication ajoutée dans Individuel.')
      await loadFeed()
    }catch(err:any){setStatus(err?.message||'La publication n’a pas pu être envoyée.')}
    finally{setBusy(false)}
  }

  async function toggleLike(post:Post){
    const query=post.liked
      ?supabase.from('individual_post_likes').delete().eq('post_id',post.id).eq('user_id',userId)
      :supabase.from('individual_post_likes').insert({post_id:post.id,user_id:userId})
    const {error}=await query
    if(error){setStatus('Action impossible : '+error.message);return}
    await loadFeed()
  }

  async function addComment(e:any,postId:string){
    e.preventDefault();const text=(drafts[postId]||'').trim();if(!text)return
    const {error}=await supabase.from('individual_post_comments').insert({post_id:postId,author_id:userId,body:text})
    if(error){setStatus('Commentaire impossible : '+error.message);return}
    setDrafts(v=>({...v,[postId]:''}));await loadFeed()
  }

  async function deletePost(post:Post){
    if(!canModerate)return
    if(!window.confirm('Supprimer définitivement cette publication et ses commentaires ?'))return
    setDeleting(post.id);setStatus('')
    const {error:commentsError}=await supabase.from('individual_post_comments').delete().eq('post_id',post.id)
    if(commentsError){setStatus('Suppression impossible des commentaires : '+commentsError.message);setDeleting('');return}
    const {error:likesError}=await supabase.from('individual_post_likes').delete().eq('post_id',post.id)
    if(likesError){setStatus('Suppression impossible des mentions J’aime : '+likesError.message);setDeleting('');return}
    const {error}=await supabase.from('individual_posts').delete().eq('id',post.id)
    if(error)setStatus('Suppression impossible : '+error.message)
    else {setPosts(current=>current.filter(item=>item.id!==post.id));setStatus('Publication supprimée.')}
    setDeleting('')
  }

  async function reportPost(postId:string){
    const reason=window.prompt('Pourquoi souhaites-tu signaler cette publication ?')
    if(!reason||reason.trim().length<3)return
    const {error}=await supabase.from('reports').insert({reporter_id:userId,content_type:'individual_post',content_id:postId,reason:reason.trim().slice(0,1000),status:'pending'})
    setStatus(error?'Signalement impossible : '+error.message:'Signalement envoyé aux administrateurs. Merci.')
  }

  if(!ageCheckDone)return <main className="app-shell" style={{maxWidth:760,margin:'0 auto',padding:'32px 18px 120px'}}><section className="card" style={{padding:24}}>Vérification de l’accès à l’espace Individuel…</section></main>
  if(adultRestricted)return <><Head><title>Accès réservé aux adultes</title><meta name="robots" content="noindex,nofollow"/></Head><main className="app-shell" style={{maxWidth:760,margin:'0 auto',padding:'32px 18px 120px'}}><section className="card" style={{padding:28}}><h1>🔒 Espace réservé aux 18 ans et plus</h1><p>L’accès à l’espace Individuel et au transfert anonyme est réservé aux comptes adultes. L’autorisation d’un administrateur ne permet pas de contourner cette règle.</p><Link href="/feed">← Retour au fil classique</Link></section></main></>
  if(!accepted)return (
    <>
      <Head><title>Weshbien Individuel — Avertissement</title><meta name="robots" content="noindex,nofollow"/></Head>
      <main className="app-shell" style={{maxWidth:760,margin:'0 auto',padding:'32px 18px 120px'}}>
        <section className="card" style={{padding:'clamp(22px,5vw,38px)',border:'1px solid rgba(245,158,11,.45)'}}>
          <div style={{fontSize:42,marginBottom:12}} aria-hidden="true">⚠️</div>
          <p style={{fontWeight:800,letterSpacing:'.08em',fontSize:12,color:'#b45309'}}>18+</p>
          <h1 style={{fontSize:'clamp(26px,5vw,36px)',margin:'8px 0 14px'}}>Conditions d’utilisation avant d’entrer</h1>
          <p style={{fontSize:16,lineHeight:1.7}}>Cet espace est réservé aux membres adultes (18 ans et plus), après lecture et acceptation des conditions. Il sert à partager des photos inhabituelles ou susceptibles de surprendre, choquer ou déranger. Contrairement au fil classique, les images n’y sont pas vérifiées automatiquement par une intelligence artificielle.</p>
          <p style={{fontSize:14,lineHeight:1.7}}>Les contenus signalés peuvent être examinés et retirés par les administrateurs.</p>
          <button type="button" onClick={acceptWarning} style={{marginTop:18,width:'100%',padding:'14px 18px',border:0,borderRadius:14,background:'#b45309',color:'#fff',fontWeight:800,cursor:'pointer'}}>J’ai lu et j’accepte les conditions</button>
          <p style={{marginTop:20,fontSize:13}}><Link href="/feed">← Retour à Weshbien classique</Link></p>
        </section>
      </main>
    </>
  )

  return (
    <>
      <Head><title>Weshbien Individuel</title><meta name="robots" content="noindex,nofollow"/></Head>
      <main className="app-shell">
        <header className="app-header"><Link className="brand" href="/">weshbien2<span>.</span></Link><nav><Link href="/feed">Classique</Link><Link href="/individual" className="active">⚠️ Individuel</Link><Link href="/profile">Mon profil</Link><Link href="/inbox">Messages</Link></nav></header>
        <div className="app-layout">
          <aside className="side-card"><b>Ton espace</b><Link href="/feed">🏠 Weshbien classique</Link><Link href="/individual">⚠️ Individuel</Link><Link href="/profile">👤 Mon profil</Link><Link href="/inbox">✉️ Messages</Link></aside>
          <section className="feed-column">
            <div className="page-intro"><small>ESPACE INDIVIDUEL · PHOTOS INHABITUELLES · SANS VÉRIFICATION IA</small><h1>Weshbien Individuel ⚠️</h1><p>Un espace ouvert aux membres après lecture des conditions, pour les photos qui peuvent être inhabituelles ou dérangeantes. Les contenus interdits restent interdits.</p></div>
            <div role="tablist" aria-label="Navigation Individuel" style={{display:'flex',gap:8,marginBottom:16}}>
              <button type="button" role="tab" aria-selected={activeTab==='fil'} onClick={()=>setActiveTab('fil')} style={{padding:'10px 16px',borderRadius:12,border:0,fontWeight:700,background:activeTab==='fil'?'#6d28d9':'var(--card,#fff)',color:activeTab==='fil'?'#fff':'inherit'}}>Publications</button>
              <button type="button" role="tab" aria-selected={activeTab==='reglement'} onClick={()=>setActiveTab('reglement')} style={{padding:'10px 16px',borderRadius:12,border:'1px solid rgba(245,158,11,.5)',fontWeight:700,background:activeTab==='reglement'?'#b45309':'var(--card,#fff)',color:activeTab==='reglement'?'#fff':'inherit'}}>📜 Règlement</button>
              <button type="button" role="tab" aria-selected={activeTab==='perchance'} onClick={()=>setActiveTab('perchance')} style={{padding:'10px 16px',borderRadius:12,border:'1px solid rgba(124,58,237,.45)',fontWeight:700,background:activeTab==='perchance'?'#6d28d9':'var(--card,#fff)',color:activeTab==='perchance'?'#fff':'inherit'}}>✨ Perchance 18+</button>
            </div>
            {activeTab==='reglement'?<section className="card" style={{padding:20,lineHeight:1.65}}>
              <h2>Règlement de l’espace Individuel</h2>
              <p><b>Accès :</b> cet espace est ouvert à tous les membres après lecture et acceptation des conditions. Il peut contenir des photos inhabituelles, choquantes ou dérangeantes. N’y accède pas si tu ne souhaites pas voir ce type de contenu.</p>
              <h3>Images et contenus +18</h3>
              <p>Cet espace est réservé aux adultes. Les photos de mineurs et les contenus sexuels impliquant des mineurs y sont interdits.</p>
              <h3>Contenus strictement interdits</h3>
              <ul><li>Toute représentation sexuelle impliquant un mineur, réelle ou fictive.</li><li>Exploitation, coercition, violence sexuelle ou partage intime sans consentement.</li><li>Menaces, harcèlement, haine, incitation à la violence ou activités illégales.</li><li>Images intimes d’une personne publiées sans son accord.</li></ul>
              <h3>Avant de publier</h3>
              <ul><li>Publie uniquement des images que tu as le droit de partager.</li><li>Ne divulgue pas d’adresse, de numéro, de document ou d’information privée.</li><li>Préviens clairement si une image peut choquer et évite les contenus graphiques.</li><li>Ne contourne pas les signalements et respecte les autres membres.</li></ul>
              <h3>Modération et signalements</h3>
              <p>Les images de cet espace ne sont pas vérifiées automatiquement par IA. Les protections techniques restent actives. Les membres peuvent signaler un contenu ; les administrateurs peuvent l’examiner, le retirer et prendre des mesures sur le compte en cas d’abus.</p>
              <p><b>Important :</b> l’absence de vérification IA ne signifie pas l’absence de règles ni une autorisation de publier n’importe quel contenu. Seuls les membres adultes peuvent accéder à cet espace après avoir lu et accepté ces conditions.</p>
              <button type="button" onClick={()=>setActiveTab('fil')} style={{padding:'11px 16px',border:0,borderRadius:12,background:'#6d28d9',color:'#fff',fontWeight:700}}>Retour aux publications</button>
            </section>:activeTab==='perchance'?<section className="card" style={{padding:22,lineHeight:1.65,border:'1px solid rgba(124,58,237,.35)'}}>
              <p style={{fontWeight:800,letterSpacing:'.08em',fontSize:12,color:'#7c3aed'}}>GÉNÉRATEUR INTÉGRÉ · 18+</p>
              <h2 style={{marginTop:6}}>✨ Perchance</h2>
              <p>La vérification est examinée par un administrateur ou un modérateur. La photo sert uniquement à reconnaître la personne ; son âge n’est jamais estimé à partir de son apparence.</p>
              {perchanceVerification&&!perchanceVerification.age_eligible?<div role="status" style={{padding:16,borderRadius:12,background:'rgba(220,38,38,.08)',border:'1px solid rgba(220,38,38,.3)',margin:'16px 0'}}><b>Accès refusé : 18 ans minimum</b><p>La date ou l’âge enregistré sur ton compte ne permet pas de confirmer que tu as au moins 18 ans. Perchance reste verrouillé.</p></div>:perchanceVerification?.admin_bypass?<div role="status" style={{padding:16,borderRadius:12,background:'rgba(22,163,74,.10)',border:'1px solid rgba(22,163,74,.35)',margin:'16px 0'}}><b>✓ Accès administrateur direct</b><p>Ton rôle administrateur te donne accès à Perchance sans invitation, photo ni validation manuelle.</p><div style={{marginTop:14,borderRadius:12,overflow:'hidden',border:'1px solid rgba(124,58,237,.35)'}}><button type="button" onClick={()=>document.getElementById('perchance-embedded-generator')?.scrollIntoView({behavior:'smooth',block:'start'})} style={{padding:'13px 16px',border:0,borderRadius:12,background:'#6d28d9',color:'#fff',fontWeight:800}}>✨ Accéder au générateur intégré</button></div></div>:perchanceVerification?.verified?<div role="status" style={{padding:16,borderRadius:12,background:'rgba(22,163,74,.10)',border:'1px solid rgba(22,163,74,.35)',margin:'16px 0'}}>
                <b>✓ Accès Perchance autorisé par un modérateur</b>
                <p>Validation enregistrée le {perchanceVerification.verified_at?new Date(perchanceVerification.verified_at).toLocaleDateString('fr-FR'):'—'}.</p>
                <div style={{marginTop:14,borderRadius:12,overflow:'hidden',border:'1px solid rgba(124,58,237,.35)'}}><button type="button" onClick={()=>document.getElementById('perchance-embedded-generator')?.scrollIntoView({behavior:'smooth',block:'start'})} style={{padding:'13px 16px',border:0,borderRadius:12,background:'#6d28d9',color:'#fff',fontWeight:800}}>✨ Accéder au générateur intégré</button></div>
              </div>:perchanceVerification?.request?.status==='pending_review'?<div role="status" style={{padding:14,borderRadius:12,background:'rgba(245,158,11,.10)',border:'1px solid rgba(245,158,11,.35)',margin:'16px 0'}}>
                <b>Demande en attente</b><p>Un administrateur ou modérateur doit examiner ta photo. Perchance restera verrouillé jusque-là.</p>
              </div>:<form onSubmit={submitPerchanceVerification} style={{padding:16,borderRadius:12,border:'1px solid rgba(124,58,237,.3)',margin:'16px 0',display:'grid',gap:12}}>
                {perchanceVerification?.request?.status==='invited'?<b>Invitation reçue d’un modérateur : accepte en envoyant une photo après avoir lu le consentement ci-dessous.</b>:<b>Demander une vérification manuelle</b>}
                <label style={{display:'grid',gap:6}}>Photo récente de ton visage
                  <input type="file" accept="image/jpeg,image/png,image/webp" capture="user" onChange={e=>setVerificationFile(e.target.files?.[0]||null)} disabled={verificationBusy}/>
                </label>
                {verificationFile&&<small>Photo sélectionnée : {verificationFile.name}</small>}
                <label style={{display:'flex',gap:9,alignItems:'flex-start',fontSize:13,lineHeight:1.5}}>
                  <input type="checkbox" checked={verificationConsent} onChange={e=>setVerificationConsent(e.target.checked)} disabled={verificationBusy} style={{marginTop:3}}/>
                  <span>J’accepte volontairement d’envoyer cette photo aux administrateurs et modérateurs autorisés pour qu’ils puissent me reconnaître. Elle sera supprimée après leur décision. Je comprends que mon apparence ne sert pas à estimer mon âge.</span>
                </label>
                <button type="submit" disabled={verificationBusy||!verificationConsent||!verificationFile} style={{padding:'12px 16px',border:0,borderRadius:12,background:'#6d28d9',color:'#fff',fontWeight:800}}>{verificationBusy?'Envoi…':perchanceVerification?.request?.status==='invited'?'Accepter et envoyer ma photo':'Envoyer ma demande'}</button>
              </form>}
              {(perchanceVerification?.admin_bypass||perchanceVerification?.verified)&&<div style={{margin:'18px 0',padding:16,borderRadius:12,border:'1px solid rgba(124,58,237,.35)',display:'grid',gap:10}}>
                <h3 style={{margin:0}}>✨ Générer directement dans Weshbien2</h3>
                <p style={{margin:0,fontSize:13}}>Le générateur Perchance est intégré à cette page et piloté par Weshbien2. Les images transférées dans les discussions passent toujours par la modération obligatoire.</p>
                <label style={{display:'grid',gap:5}}>Description<textarea value={perchanceDescription} onChange={e=>setPerchanceDescription(e.target.value)} rows={3} maxLength={2000} placeholder="Décris l’image à générer…" style={{padding:10,borderRadius:10,background:'transparent',color:'inherit',border:'1px solid #8888'}}/></label>
                <label style={{display:'grid',gap:5}}>Éléments à éviter<input value={perchanceNegative} onChange={e=>setPerchanceNegative(e.target.value)} maxLength={1000} placeholder="Negative prompt (facultatif)" style={{padding:10,borderRadius:10,background:'transparent',color:'inherit',border:'1px solid #8888'}}/></label>
                <label style={{display:'grid',gap:5}}>Style artistique<input value={perchanceArtStyle} onChange={e=>setPerchanceArtStyle(e.target.value)} maxLength={120} placeholder="Style souhaité (facultatif)" style={{padding:10,borderRadius:10,background:'transparent',color:'inherit',border:'1px solid #8888'}}/></label>
                <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8}}>
                  <label style={{display:'grid',gap:5}}>Format<select value={perchanceShape} onChange={e=>setPerchanceShape(e.target.value)} style={{padding:10,borderRadius:10,background:'transparent',color:'inherit'}}><option value="portrait">Portrait</option><option value="square">Carré</option><option value="landscape">Paysage</option></select></label>
                  <label style={{display:'grid',gap:5}}>Images<select value={perchanceNumImages} onChange={e=>setPerchanceNumImages(Number(e.target.value))} style={{padding:10,borderRadius:10,background:'transparent',color:'inherit'}}><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option><option value={4}>4</option></select></label>
                </div>
                <div style={{display:'flex',flexWrap:'wrap',gap:8}}>
                  <button type="button" onClick={pingPerchance} style={{padding:'10px 13px',borderRadius:10}}>Tester la connexion</button>
                  <button type="button" onClick={generateViaPerchance} disabled={!perchanceDescription.trim()||perchanceBusy} style={{padding:'11px 15px',border:0,borderRadius:10,background:'#6d28d9',color:'#fff',fontWeight:800}}>{perchanceBusy?'Traitement…':'✨ Générer dans Weshbien2'}</button>
                  <button type="button" onClick={readPerchanceImages} disabled={perchanceBusy} style={{padding:'10px 13px',borderRadius:10}}>Mes images Perchance</button>
                </div>
                <div id="perchance-embedded-generator" style={{border:'1px solid rgba(124,58,237,.35)',borderRadius:12,overflow:'hidden'}}>
                  <div style={{padding:9,fontSize:12,display:'flex',justifyContent:'space-between',gap:8}}><b>Générateur Perchance</b><span>{perchanceReady?'Connecté':'Connexion…'}</span></div>
                  <iframe ref={perchanceFrameRef} title="Générateur Perchance piloté par Weshbien2" src="https://null.perchance.org/natsevknzt?weshbien2=1" onLoad={pingPerchance} style={{display:'block',width:'100%',height:720,border:0,background:'#fff'}} allow="fullscreen; clipboard-read; clipboard-write"/>
                </div>
                {perchanceLibraryImages.length>0&&<div style={{display:'grid',gridTemplateColumns:'repeat(auto-fit,minmax(120px,1fr))',gap:9}}>{perchanceLibraryImages.map((item:any,index:number)=>{const src=item.dataUrl||item.imageDataUrl||item.url;return src?<div key={item.id||index}><img src={src} alt={'Image Perchance '+(index+1)} style={{width:'100%',height:150,objectFit:'contain',borderRadius:8}}/><small>{item.prompt||'Image '+(index+1)}{item.seed?' · seed '+item.seed:''}</small></div>:null})}</div>}
                <h3 style={{margin:'8px 0 0'}}>📨 Envoyer une image Perchance dans une discussion</h3>
                <p style={{margin:0,fontSize:13}}>Le générateur intégré peut transmettre une image ici avec le bouton Weshbien2 sous l’image. Tu choisis la discussion sur cette page. Si tu actives l’envoi automatique dans Perchance, les images reçues sont envoyées à ce destinataire après la modération obligatoire. Tu peux aussi importer manuellement une image en secours.</p>
                <label style={{display:'grid',gap:6}}>Image créée
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" onChange={e=>setPerchanceImage(e.target.files?.[0]||null)} disabled={perchanceSendBusy}/>
                </label>
                {perchanceImage&&<small>Image sélectionnée : {perchanceImage.name}</small>}
                <button type="button" onClick={()=>void loadPerchanceTransferTargets()} disabled={perchanceTargetsLoading||perchanceSendBusy} style={{padding:10,borderRadius:10}}> {perchanceTargetsLoading?'Chargement…':'Charger mes discussions'} </button>
                {perchanceTargets.length>0&&<label style={{display:'grid',gap:6}}>Discussion de destination
                  <select value={perchanceTargetId} onChange={e=>setPerchanceTargetId(e.target.value)} style={{padding:11,borderRadius:10,background:'transparent',color:'inherit',border:'1px solid #8888'}}>
                    <option value="">Sélectionner un membre…</option>
                    {perchanceTargets.map(target=><option key={target.id} value={target.id}>{target.display_name||target.username||'Membre'}{target.username?' (@'+target.username+')':''}</option>)}
                  </select>
                </label>}
                <button type="button" onClick={()=>void sendPerchanceImage()} disabled={!perchanceImage||!perchanceTargetId||perchanceSendBusy} style={{padding:'12px 16px',border:0,borderRadius:12,background:'#6d28d9',color:'#fff',fontWeight:800}}>{perchanceSendBusy?'Envoi…':'Envoyer dans la discussion'}</button>
                {perchanceTransferStatus&&<p role="status" style={{margin:0,fontSize:13}}>{perchanceTransferStatus}</p>}
              </div>}
              {verificationStatus&&<p role="status" style={{fontSize:13}}>{verificationStatus}</p>}
              {perchanceVerification?.request?.status==='rejected'&&!perchanceVerification?.verified&&<p style={{fontSize:13}}>La dernière demande a été refusée. Tu peux en déposer une nouvelle si un modérateur peut confirmer personnellement ta majorité.</p>}
              <p style={{fontSize:12,opacity:.8}}>Les demandes ne sont accessibles qu’aux administrateurs et modérateurs. La photo est stockée dans un espace privé et supprimée après la décision. Une approbation n’est possible que si le modérateur confirme connaître personnellement la personne et pouvoir confirmer sa majorité à partir d’informations fiables, indépendantes de la photo.</p>
              <button type="button" onClick={()=>setActiveTab('fil')} style={{padding:'11px 16px',border:0,borderRadius:12,background:'#6d28d9',color:'#fff',fontWeight:700}}>Retour aux publications</button>
            </section>:<>

            <div className="card" style={{padding:14,marginBottom:16,border:'1px solid rgba(245,158,11,.4)'}}><b>Rappel sécurité</b><p style={{margin:'6px 0 0',fontSize:13}}>Les images ne sont pas analysées par IA dans cet espace. Les signalements restent actifs et les contenus interdits peuvent être supprimés.</p></div>
            <form className="composer card" onSubmit={publish}>
              <label htmlFor="individual-post-body">Publier dans Individuel</label>
              <textarea id="individual-post-body" maxLength={1200} value={body} onChange={e=>setBody(e.target.value)} placeholder="Écris ton message…"/>
              <label className="post-photo-picker">📷 Ajouter des images (10 max)<input type="file" multiple accept="image/jpeg,image/png,image/webp,image/gif" onChange={e=>{const selected=Array.from(e.target.files||[]);e.currentTarget.value='';if(!selected.length)return;if(selected.length>10||selected.some(f=>!isAllowedCommunityImage(f))){setStatus('JPG, PNG, WEBP ou GIF uniquement, 8 Mo maximum par image et 10 images maximum.');return}previews.forEach(URL.revokeObjectURL);setFiles(selected);setPreviews(selected.map(f=>URL.createObjectURL(f)))}}/></label>
              {previews.length>0&&<div className="post-photo-preview-grid">{previews.map((src,i)=><div key={src}><img src={src} alt={'Aperçu '+(i+1)}/><button type="button" onClick={()=>{setFiles(v=>v.filter((_,n)=>n!==i));URL.revokeObjectURL(previews[i]);setPreviews(v=>v.filter((_,n)=>n!==i))}}>Retirer</button></div>)}</div>}
              <small>{files.length}/10 images · 8 Mo maximum chacune · aucune vérification IA</small>
              <div className="composer-bottom"><small>{body.length}/1200</small><button disabled={busy||(!body.trim()&&!files.length)}>{busy?'Envoi…':'Publier →'}</button></div>
            </form>
            {status&&<p className="notice" role="status">{status}</p>}
            {loading?<div className="card empty">Chargement de l’espace Individuel…</div>:posts.length===0?<div className="card empty"><h3>Pas encore de publication</h3><p>Les publications de cet espace apparaîtront ici, indépendamment du fil classique.</p></div>:posts.map(p=><article className="card post" key={p.id}>
              <div className="post-author">{p.is_anonymous?<div className="post-profile-link"><span className="avatar" aria-hidden="true">👤</span><div><b>Membre anonyme</b><small>Identité masquée aux membres</small></div></div>:<Link href={'/profile?id='+p.author_id} className="post-profile-link"><MemberAvatar userId={p.author_id} name={p.profile?.display_name||p.profile?.username} avatarUrl={p.profile?.avatar_url} className="avatar"/><div><b>{p.profile?.display_name||p.profile?.username||'Membre'}</b><small>@{p.profile?.username||'membre'}</small></div></Link>}<small>{new Date(p.created_at).toLocaleString('fr-FR')}</small></div>
              {p.body&&<p className="post-body">{p.body}</p>}
              {(p.image_urls||[]).map((url,index)=><CommunityImage key={url} className="post-image individual-post-image" style={{display:'block',width:'100%',maxWidth:'280px',height:'180px',maxHeight:'180px',objectFit:'contain',margin:'10px auto'}} src={url} alt={'Image '+(index+1)+' de la publication'}/>)}
              <div className="post-actions">{canModerate&&<button type="button" disabled={deleting===p.id} onClick={()=>deletePost(p)} style={{color:'#b42318',fontWeight:800}}>{deleting===p.id?'Suppression…':'🗑️ Supprimer (modération)'}</button>}<button type="button" onClick={()=>toggleLike(p)}>{p.liked?'♥':'♡'} {p.likes} J’aime</button><span>{p.comments.length} commentaire{p.comments.length>1?'s':''}</span><button type="button" onClick={()=>reportPost(p.id)}>⚑ Signaler</button></div>
              <section className="comments"><div className="comments-list">{p.comments.map(c=><div className="comment" key={c.id}><Link href={'/profile?id='+c.author_id} className="comment-profile-link"><MemberAvatar userId={c.author_id} name={c.profile?.display_name||c.profile?.username} avatarUrl={c.profile?.avatar_url} className="avatar comment-author-avatar"/><b>{c.profile?.display_name||c.profile?.username||'Membre'}</b></Link><p>{c.body}</p><small>{new Date(c.created_at).toLocaleString('fr-FR')}</small></div>)}</div><form className="comment-form" onSubmit={e=>addComment(e,p.id)}><input aria-label="Écrire un commentaire" maxLength={500} value={drafts[p.id]||''} onChange={e=>setDrafts(v=>({...v,[p.id]:e.target.value}))} placeholder="Écrire un commentaire…"/><button type="submit" disabled={!(drafts[p.id]||'').trim()}>Envoyer</button></form></section>
            </article>)}
            </>}
          </section>
          <aside className="right-card"><b>Un espace à part</b><p>Les publications et images ici sont stockées séparément du fil Weshbien classique. Utilise le bouton Signaler en cas de problème.</p><Link href="/feed">Retour au fil classique →</Link></aside>
        </div>
      </main>
    </>
  )
}
