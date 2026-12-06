import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'
import { trackAppwriteEvent } from '../lib/appwriteAnalytics'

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
  const latest = useMemo(()=>[...(data?.messages||[])].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)),[data])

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
    await act('send',async()=>{ await communityAction({action:'send_message',target_id:target,message:draft.trim()}); trackAppwriteEvent('message_sent'); setDraft('') })
  }
  async function logout() {
    setBusy('logout')
    await fetch('/api/appwrite/session',{method:'DELETE',credentials:'same-origin'})
    await router.replace('/')
  }
  const personFor = (id:string) => friends.find(f=>f.sender_id===id||f.recipient_id===id)?.person || data?.friends.find(f=>f.sender_id===id||f.recipient_id===id)?.person

  return <main className="app-shell appwrite-space">
    <header className="app-header appwrite-topbar">
      <Link href="/" className="brand"><span className="brand-mark">w</span><span>weshbien2<span>.</span></span></Link>
      <nav aria-label="Navigation de l’espace membre">
        <a className="active" href="#home">Mon espace</a>
        <a href="#friends">Amis</a>
        <a href="#messages">Messages</a>
      </nav>
      <button className="appwrite-logout" type="button" onClick={logout} disabled={busy==='logout'}>{busy==='logout'?'Déconnexion…':'Déconnexion'}</button>
    </header>

    <div className="app-layout appwrite-layout" id="home">
      <aside className="side-card appwrite-sidebar">
        <div className="appwrite-profile-mini">
          <div className="appwrite-avatar">{(data?.profile.display_name||data?.profile.username||'W').slice(0,1).toUpperCase()}</div>
          <div><strong>{data?.profile.display_name||data?.profile.username||'Mon profil'}</strong><small>@{data?.profile.username||'membre'}</small></div>
        </div>
        <div className="appwrite-menu-label">TON ESPACE</div>
        <a className="appwrite-menu-active" href="#home"><span>⌂</span> Vue d’ensemble</a>
        <a href="#requests"><span>♧</span> Demandes d’amis <b>{incoming.length}</b></a>
        <a href="#friends"><span>♡</span> Mes amis <b>{friends.length}</b></a>
        <a href="#messages"><span>✉</span> Messages <b>{data?.messages.filter(m=>m.recipient===data.user.id&&!m.is_read).length||0}</b></a>
        <div className="appwrite-sidebar-note"><span>✦</span><p>Un espace pour faire connaissance, partager et discuter en toute simplicité.</p></div>
        <button type="button" className="appwrite-side-logout" onClick={logout} disabled={!!busy}>↪ Déconnexion</button>
      </aside>

      <section className="feed-column appwrite-main-column">
        {loading ? <section className="card appwrite-state-card"><div className="appwrite-loader"/>Chargement de ton espace…</section> : !data ? <section className="card appwrite-state-card"><div className="appwrite-state-icon">!</div><h1>Ton espace est momentanément indisponible</h1><p>{error||'Impossible de charger ton compte.'}</p><button className="appwrite-action" onClick={()=>{setLoading(true);void load()}}>Réessayer</button></section> : <>
          <section className="appwrite-welcome">
            <div className="appwrite-welcome-copy">
              <span className="appwrite-kicker">BIENVENUE SUR WESHBien2</span>
              <h1>Heureux de te retrouver, <span>{data.profile.display_name||data.profile.username||'toi'}</span> !</h1>
              <p>Retrouve tes amis et reprends tes conversations là où tu les as laissées.</p>
              <a href="#friends" className="appwrite-welcome-button">Voir mes amis <span>→</span></a>
            </div>
            <div className="appwrite-welcome-art" aria-hidden="true"><span className="appwrite-orbit orbit-a"/><span className="appwrite-orbit orbit-b"/><span className="appwrite-welcome-heart">♡</span><span className="appwrite-sparkle sparkle-a">✦</span><span className="appwrite-sparkle sparkle-b">✧</span></div>
          </section>

          {typeof router.query.auth0 === 'string' && <p role="status" className={router.query.auth0 === 'linked' ? 'appwrite-pending-note' : 'appwrite-error'}>{router.query.auth0 === 'linked' ? 'Ton compte Auth0 est maintenant relié à ton compte Weshbien2.' : router.query.auth0 === 'email_mismatch' ? "L'adresse e-mail Auth0 doit être identique à celle de ton compte Appwrite." : router.query.auth0 === 'link_expired' ? 'La demande de liaison a expiré. Recommence.' : 'La liaison Auth0 a échoué. Vérifie ton adresse e-mail et réessaie.'}</p>}
          {error&&<p role="alert" className="appwrite-error">{error}</p>}

          <div className="appwrite-stat-grid">
            <a className="appwrite-stat card" href="#friends"><span className="appwrite-stat-icon violet">♡</span><span><strong>{friends.length}</strong><small>Amis</small></span><i>→</i></a>
            <a className="appwrite-stat card" href="#requests"><span className="appwrite-stat-icon cyan">♧</span><span><strong>{incoming.length}</strong><small>Demandes reçues</small></span><i>→</i></a>
            <a className="appwrite-stat card" href="#messages"><span className="appwrite-stat-icon pink">✉</span><span><strong>{latest.length}</strong><small>Messages</small></span><i>→</i></a>
          </div>

          <section className="card appwrite-panel" id="requests">
            <div className="appwrite-panel-heading"><div><span className="appwrite-kicker">FAIRE CONNAISSANCE</span><h2>Demandes d’amis</h2></div><span className="appwrite-count">{incoming.length}</span></div>
            {incoming.length===0?<div className="appwrite-empty"><span>♧</span><p>Tu n’as pas de nouvelle demande pour le moment.</p></div>:incoming.map(row=><div key={row.id} className="appwrite-person-row"><div className="appwrite-person-avatar">{(row.person?.display_name||row.person?.username||'M').slice(0,1).toUpperCase()}</div><div className="appwrite-person-info"><strong>{row.person?.display_name||row.person?.username||'Membre'}</strong><small>@{row.person?.username||'membre'}</small></div><div className="appwrite-row-actions"><button className="appwrite-action" disabled={!!busy} onClick={()=>void answer(row,'accepted')}>Accepter</button><button className="appwrite-quiet-action" disabled={!!busy} onClick={()=>void answer(row,'declined')}>Refuser</button></div></div>)}
          </section>

          <section className="card appwrite-panel" id="friends">
            <div className="appwrite-panel-heading"><div><span className="appwrite-kicker">TON CERCLE</span><h2>Mes amis</h2></div><span className="appwrite-count">{friends.length}</span></div>
            <form className="appwrite-add-friend" onSubmit={e=>{e.preventDefault();if(!friendUsername.trim())return;void act('friend',async()=>{await communityAction({action:'request_friend',target_username:friendUsername.trim()});trackAppwriteEvent('friend_request_sent');setFriendUsername('')})}}>
              <label htmlFor="appwrite-friend-username">Ajouter quelqu’un par son pseudo</label>
              <div><input id="appwrite-friend-username" value={friendUsername} onChange={e=>setFriendUsername(e.target.value)} maxLength={20} placeholder="Ex. alex_23"/><button className="appwrite-action" type="submit" disabled={!!busy||!friendUsername.trim()}>{busy==='friend'?'Envoi…':'Ajouter'}</button></div>
            </form>
            {friends.length===0?<div className="appwrite-empty"><span>♡</span><p>Ton cercle est encore vide. Envoie une demande pour commencer !</p></div>:friends.map(row=><div key={row.id} className="appwrite-person-row"><div className="appwrite-person-avatar">{(row.person?.display_name||row.person?.username||'M').slice(0,1).toUpperCase()}</div><div className="appwrite-person-info"><strong>{row.person?.display_name||row.person?.username||'Membre'}</strong><small>@{row.person?.username||'membre'}</small></div><button className="appwrite-quiet-action" disabled={!!busy} onClick={()=>void remove(row)}>Retirer</button></div>)}
            {outgoing.length>0&&<p className="appwrite-pending-note">{outgoing.length} demande{outgoing.length>1?'s':''} envoyée{outgoing.length>1?'s':''} en attente de réponse.</p>}
          </section>

          <section className="card appwrite-panel" id="messages">
            <div className="appwrite-panel-heading"><div><span className="appwrite-kicker">RESTER EN CONTACT</span><h2>Messages récents</h2></div><span className="appwrite-count">{latest.length}</span></div>
            {friends.length===0?<div className="appwrite-empty"><span>✉</span><p>Ajoute d’abord un ami pour commencer à discuter.</p></div>:<form className="appwrite-compose" onSubmit={send}>
              <label htmlFor="appwrite-message-target">À qui veux-tu écrire ?</label>
              <select id="appwrite-message-target" value={target} onChange={e=>setTarget(e.target.value)} required><option value="">Choisir un ami…</option>{friends.map(row=>{const id=row.sender_id===data.user.id?row.recipient_id:row.sender_id;return <option key={row.id} value={id}>{row.person?.display_name||row.person?.username||'Membre'}</option>})}</select>
              <textarea value={draft} onChange={e=>setDraft(e.target.value)} maxLength={3000} required placeholder="Écris ton message…"/>
              <button className="appwrite-action" type="submit" disabled={!!busy||!target||!draft.trim()}>{busy==='send'?'Envoi…':'Envoyer le message →'}</button>
            </form>}
            {latest.length===0?<div className="appwrite-empty appwrite-empty-compact"><p>Aucune conversation pour le moment.</p></div>:latest.map(message=>{const other=message.sender===data.user.id?message.recipient:message.sender;const person=personFor(other);return <article key={message.id} className="appwrite-message-row"><div className="appwrite-person-avatar">{(person?.display_name||person?.username||'M').slice(0,1).toUpperCase()}</div><div className="appwrite-message-content"><div><strong>{person?.display_name||person?.username||'Membre'}</strong><small>{new Date(message.created_at).toLocaleString('fr-FR')}{message.recipient===data.user.id&&!message.is_read?' · Non lu':''}</small></div><p>{message.sender===data.user.id?'Vous : ':''}{message.body||message.subject||'Message'}</p></div>{message.recipient===data.user.id&&!message.is_read&&<button className="appwrite-read-button" disabled={!!busy} onClick={()=>void act(message.id,()=>communityAction({action:'mark_read',message_id:message.id}))}>Marquer lu</button>}</article>})}
          </section>
          <p className="appwrite-limited-note"><span>ⓘ</span> Tu utilises actuellement la connexion de secours. Les amis et les messages texte sont disponibles ; les autres fonctions seront réactivées avec la synchronisation complète.</p>
        </>}
      </section>

      <aside className="right-card appwrite-right-column">
        <div className="appwrite-right-heading"><span className="appwrite-kicker">TON COMPTE</span><h3>Tout est prêt.</h3><p>Ta connexion est active et ton espace membre est accessible.</p><div className="appwrite-online"><i/> Connecté avec Appwrite</div><form action="/api/appwrite/auth0-link-start" method="POST" className="appwrite-auth0-link"><button className="appwrite-action" type="submit">Relier mon compte Auth0</button><small>Tu dois utiliser la même adresse e-mail vérifiée que sur ton compte Appwrite.</small></form></div>
        <div className="appwrite-right-tip"><span>✦</span><strong>Le petit conseil</strong><p>Complète ton cercle en ajoutant des personnes avec qui tu as envie d’échanger.</p><a href="#friends">Ajouter un ami →</a></div>
        <div className="appwrite-right-security"><span>♢</span><div><strong>Un espace respectueux</strong><p>Prends le temps de faire connaissance et respecte les autres membres.</p></div></div>
        <button className="appwrite-right-logout" type="button" onClick={logout} disabled={!!busy}>↪ Se déconnecter</button>
      </aside>
    </div>
  </main>
}
