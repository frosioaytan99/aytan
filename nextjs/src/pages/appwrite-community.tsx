import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CSSProperties, FormEvent } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'

type Profile = { id:string; username:string; display_name:string; avatar_url:string|null; bio:string; age:number|null }
type Friend = { id:string; sender_id:string; recipient_id:string; status:string; created_at:string; person:Profile|null }
type Message = { id:string; sender:string; recipient:string; subject:string|null; body:string|null; created_at:string; is_read:boolean }
type Payload = { user:{id:string;email:string}; profile:Profile; friends:Friend[]; messages:Message[]; limitedMode:boolean }

async function communityAction(data:Record<string,string>) {
  const response = await fetch('/api/appwrite/community', { method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin', body:JSON.stringify(data) })
  const result = await response.json().catch(()=>null)
  if (!response.ok) throw new Error(result?.error || 'Action impossible')
  return result
}

export default function AppwriteCommunityPage() {
  const router = useRouter()
  const [data,setData] = useState<Payload|null>(null)
  const [loading,setLoading] = useState(true)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState('')
  const [target,setTarget] = useState('')
  const [friendUsername,setFriendUsername] = useState('')
  const [draft,setDraft] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const response = await fetch('/api/appwrite/community', { cache:'no-store', credentials:'same-origin' })
      const result = await response.json().catch(()=>null)
      if (response.status === 401) { await router.replace('/auth?next=%2Fappwrite-community'); return }
      if (!response.ok) throw new Error(result?.error || 'Chargement impossible')
      setData(result as Payload)
    } catch (e:any) {
      setError(e?.message || 'Appwrite est momentanément indisponible.')
    } finally { setLoading(false) }
  },[router])

  useEffect(()=>{ void load() },[load])

  const incoming = useMemo(()=>data?.friends.filter(x=>x.status==='pending'&&x.recipient_id===data.user.id)||[],[data])
  const outgoing = useMemo(()=>data?.friends.filter(x=>x.status==='pending'&&x.sender_id===data.user.id)||[],[data])
  const friends = useMemo(()=>data?.friends.filter(x=>x.status==='accepted')||[],[data])
  const latest = useMemo(()=>
    [...(data?.messages||[])].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)),
  [data])

  async function act(key:string, action:()=>Promise<unknown>) {
    setBusy(key); setError('')
    try { await action(); await load() }
    catch(e:any) { setError(e?.message || 'Action impossible') }
    finally { setBusy('') }
  }
  async function answer(row:Friend, answer:'accepted'|'declined') {
    await act(row.id,()=>communityAction({action:'answer_friend',request_id:row.id,answer}))
  }
  async function remove(row:Friend) {
    if (!window.confirm('Retirer cette personne de tes amis ?')) return
    await act(row.id,()=>communityAction({action:'remove_friend',request_id:row.id}))
  }
  async function send(e:FormEvent) {
    e.preventDefault()
    if (!target || !draft.trim()) return
    await act('send',async()=>{ await communityAction({action:'send_message',target_id:target,message:draft.trim()}); setDraft('') })
  }
  async function logout() {
    setBusy('logout')
    await fetch('/api/appwrite/session',{method:'DELETE',credentials:'same-origin'})
    await router.replace('/')
  }
  const personFor = (id:string) => friends.find(f=>f.sender_id===id||f.recipient_id===id)?.person || data?.friends.find(f=>f.sender_id===id||f.recipient_id===id)?.person

  return <main style={{minHeight:'100vh',background:'radial-gradient(ellipse at top,#26204a 0,#11111d 48%,#090910 100%)',color:'#f5f3ff',padding:'28px 16px 60px'}}>
    <div style={{maxWidth:960,margin:'0 auto'}}>
      <header style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,flexWrap:'wrap',marginBottom:28}}>
        <Link href="/" style={{fontSize:24,fontWeight:900,color:'white',textDecoration:'none'}}>weshbien2<span style={{color:'#a78bfa'}}>.</span></Link>
        <div style={{display:'flex',gap:10,alignItems:'center'}}><span style={{fontSize:12,color:'#c4b5fd'}}>Connexion Appwrite de secours</span><button onClick={logout} disabled={busy==='logout'} style={buttonStyle}>{busy==='logout'?'Déconnexion…':'Déconnexion'}</button></div>
      </header>
      {loading?<section style={panelStyle}>Chargement de ton espace…</section>:!data?<section style={panelStyle}><h1>Ton espace est momentanément indisponible</h1><p>{error||'Impossible de charger ton compte.'}</p><button style={buttonStyle} onClick={()=>{setLoading(true);void load()}}>Réessayer</button></section>:<>
        <section style={{...panelStyle,marginBottom:18}}>
          <div style={{fontSize:11,letterSpacing:2,color:'#c4b5fd',fontWeight:800}}>ESPACE MEMBRE · MODE DE SECOURS</div>
          <h1 style={{fontSize:30,margin:'8px 0'}}>{data.profile.display_name||data.profile.username||'Bienvenue'}</h1>
          <p style={{margin:0,color:'#c4b5fd'}}>@{data.profile.username||'membre'} · {data.user.email}</p>
          <p style={{color:'#cbd5e1',marginBottom:0}}>Ton compte Appwrite fonctionne. Les fonctions disponibles ici sont les amis et les messages texte. Les autres sections restent temporairement liées à Supabase.</p>
        </section>
        {error&&<p role="alert" style={{background:'#7f1d1d55',border:'1px solid #ef444466',padding:12,borderRadius:12}}>{error}</p>}
        <section style={{...panelStyle,marginBottom:18}}>
          <h2 style={headingStyle}>Demandes reçues ({incoming.length})</h2>
          {incoming.length===0?<p style={mutedStyle}>Aucune demande en attente.</p>:incoming.map(row=><div key={row.id} style={itemStyle}><div><strong>{row.person?.display_name||row.person?.username||'Membre'}</strong><div style={mutedStyle}>@{row.person?.username||'membre'}</div></div><div style={{display:'flex',gap:8}}><button style={buttonStyle} disabled={!!busy} onClick={()=>void answer(row,'accepted')}>Accepter</button><button style={buttonStyle} disabled={!!busy} onClick={()=>void answer(row,'declined')}>Refuser</button></div></div>)}
        </section>
        <section style={{...panelStyle,marginBottom:18}}>
          <h2 style={headingStyle}>Ajouter un ami</h2>
          <form onSubmit={e=>{e.preventDefault();if(!friendUsername.trim())return;void act('friend',async()=>{await communityAction({action:'request_friend',target_username:friendUsername.trim()});setFriendUsername('')})}} style={{display:'flex',gap:10,flexWrap:'wrap'}}>
            <input value={friendUsername} onChange={e=>setFriendUsername(e.target.value)} maxLength={20} placeholder="Pseudo du membre" style={{...fieldStyle,flex:'1 1 220px'}}/>
            <button type="submit" style={buttonStyle} disabled={!!busy||!friendUsername.trim()}>{busy==='friend'?'Envoi…':'Envoyer une demande'}</button>
          </form>
        </section>
        <section style={{...panelStyle,marginBottom:18}}>
          <h2 style={headingStyle}>Mes amis ({friends.length})</h2>
          {friends.length===0?<p style={mutedStyle}>Tu n’as pas encore d’amis sur ce compte de secours.</p>:friends.map(row=><div key={row.id} style={itemStyle}><div><strong>{row.person?.display_name||row.person?.username||'Membre'}</strong><div style={mutedStyle}>@{row.person?.username||'membre'}</div></div><button style={buttonStyle} disabled={!!busy} onClick={()=>void remove(row)}>Retirer</button></div>)}
          {outgoing.length>0&&<p style={mutedStyle}>Demandes envoyées : {outgoing.length}</p>}
        </section>
        <section style={{...panelStyle,marginBottom:18}}>
          <h2 style={headingStyle}>Envoyer un message</h2>
          {friends.length===0?<p style={mutedStyle}>Tu dois d’abord être ami avec un membre pour lui écrire.</p>:<form onSubmit={send} style={{display:'grid',gap:10}}>
            <select value={target} onChange={e=>setTarget(e.target.value)} required style={fieldStyle}><option value="">Choisir un ami…</option>{friends.map(row=>{const id=row.sender_id===data.user.id?row.recipient_id:row.sender_id;return <option key={row.id} value={id}>{row.person?.display_name||row.person?.username||'Membre'}</option>})}</select>
            <textarea value={draft} onChange={e=>setDraft(e.target.value)} maxLength={3000} required placeholder="Écris ton message…" style={{...fieldStyle,minHeight:90,resize:'vertical'}}/>
            <button type="submit" disabled={!!busy||!target||!draft.trim()} style={buttonStyle}>{busy==='send'?'Envoi…':'Envoyer le message'}</button>
          </form>}
        </section>
        <section style={panelStyle}>
          <h2 style={headingStyle}>Conversations récentes</h2>
          {latest.length===0?<p style={mutedStyle}>Aucun message pour le moment.</p>:latest.map(message=>{const other=message.sender===data.user.id?message.recipient:message.sender;return <article key={message.id} style={{padding:'12px 0',borderBottom:'1px solid #ffffff18'}}><strong>{personFor(other)?.display_name||personFor(other)?.username||'Membre'}</strong><p style={{margin:'5px 0',color:'#dbeafe',whiteSpace:'pre-wrap'}}>{message.sender===data.user.id?'Vous : ':''}{message.body||message.subject||'Message'}</p><div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}}><small style={mutedStyle}>{new Date(message.created_at).toLocaleString('fr-FR')}{message.recipient===data.user.id&&!message.is_read?' · Non lu':''}</small>{message.recipient===data.user.id&&!message.is_read&&<button style={buttonStyle} disabled={!!busy} onClick={()=>void act(message.id,()=>communityAction({action:'mark_read',message_id:message.id}))}>Marquer comme lu</button>}</div></article>})}
        </section>
        <p style={{fontSize:12,color:'#94a3b8',textAlign:'center',marginTop:18}}>Mode de secours limité : pas encore de photos, vocaux, réactions, notifications temps réel ni synchronisation automatique avec Supabase.</p>
      </>}
    </div>
  </main>
}

const panelStyle:CSSProperties={background:'#171725e8',border:'1px solid #8b5cf633',borderRadius:18,padding:20,boxShadow:'0 16px 50px #0005'}
const headingStyle:React.CSSProperties={fontSize:19,margin:'0 0 14px'}
const mutedStyle:React.CSSProperties={color:'#a5b4c8',fontSize:13}
const itemStyle:React.CSSProperties={display:'flex',justifyContent:'space-between',alignItems:'center',gap:12,padding:'12px 0',borderBottom:'1px solid #ffffff18'}
const buttonStyle:React.CSSProperties={border:'1px solid #a78bfa66',background:'#7c3aed33',color:'#f5f3ff',borderRadius:10,padding:'9px 13px',fontWeight:700,cursor:'pointer'}
const fieldStyle:React.CSSProperties={width:'100%',background:'#0f1020',border:'1px solid #8b5cf655',borderRadius:10,padding:12,color:'#fff',font:'inherit'}
