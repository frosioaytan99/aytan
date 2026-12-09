import { useEffect, useState } from 'react'
import Link from 'next/link'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { supabase } from '../lib/supabaseClient'
import { trackAppwriteEvent } from '../lib/appwriteAnalytics'

type Mode = 'login' | 'signup' | 'forgot'

export default function AuthPage() {
  const router = useRouter()
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [noEmailMode, setNoEmailMode] = useState(false)
  const [username, setUsername] = useState('')
  const [age, setAge] = useState('')
  const [password, setPassword] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [guestLoading, setGuestLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)

  useEffect(() => {
    if (!router.isReady) return
    const auth0Status = String(router.query.auth0 || '')
    if (auth0Status === 'not_linked') setMessage("Ton compte Auth0 n'est pas encore relié. Connecte-toi avec ta méthode habituelle, puis relie Auth0 depuis ton espace membre.")
    else if (auth0Status === 'verified_email_required') setMessage("Ton adresse e-mail Auth0 doit être vérifiée avant de pouvoir te connecter.")
    else if (auth0Status === 'appwrite_unavailable' || auth0Status === 'session_creation_failed') setMessage("La connexion Auth0 est momentanément indisponible. Réessaie dans quelques instants.")
  }, [router.isReady, router.query.auth0])

  async function signInWithGoogle() {
    if (googleLoading || loading || guestLoading) return
    setGoogleLoading(true)
    setMessage('')
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google' })
    if (error) {
      setMessage('Connexion Google impossible : ' + error.message)
      setGoogleLoading(false)
    }
  }


  async function continueAsGuest() {
    if (guestLoading || loading) return
    setGuestLoading(true)
    setMessage('')
    const guestUsername = (window.prompt('Choisis ton pseudo (3 à 20 caractères) :') || '').trim().replace(/^@+/, '').toLowerCase()
    const guestAge = Number(window.prompt('Quel âge as-tu ? (13 à 26 ans) :'))
    if (!/^[a-z0-9_]{3,20}$/.test(guestUsername) || !Number.isInteger(guestAge) || guestAge < 13 || guestAge > 26) { setMessage('Pour continuer en invité, indique un pseudo valide et ton âge (13 à 26 ans).'); setGuestLoading(false); return }
    const { data, error } = await supabase.auth.signInAnonymously()
    if (error || !data.session) {
      setMessage("Le mode invité n'est pas encore activé dans Supabase. Il faut activer les connexions anonymes dans les paramètres d'authentification.")
      setGuestLoading(false)
      return
    }
    const response = await fetch('/api/guest-name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
      body: JSON.stringify({ username: guestUsername, age: guestAge }),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !result?.display_name) {
      await supabase.auth.signOut()
      setMessage("Impossible de créer ton nom d'invité. Réessaie dans un instant.")
      setGuestLoading(false)
      return
    }
    await supabase.auth.refreshSession()
    trackAppwriteEvent('guest_session_started')
    await router.push('/feed')
    setGuestLoading(false)
  }

  async function submit(e: any) {
    e.preventDefault()
    if (loading) return
    setLoading(true)
    setMessage('')
    const cleanEmail = email.trim().toLowerCase()
    if (noEmailMode && mode !== 'forgot') {
      const cleanUsername = username.trim().replace(/^@+/, '').toLowerCase()
      if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) { setMessage('Indique un pseudo valide (3 à 20 caractères : lettres, chiffres et _).'); setLoading(false); return }
      if (mode === 'signup') {
        const parsedAge = Number(age)
        if (!Number.isInteger(parsedAge) || parsedAge < 13 || parsedAge > 26) { setMessage('Indique ton âge (de 13 à 26 ans).'); setLoading(false); return }
        const response = await fetch('/api/appwrite/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: cleanUsername, password, age: parsedAge }) })
        const result = await response.json().catch(() => null)
        if (response.ok && result?.authenticated) { trackAppwriteEvent('signup_completed', { method: 'appwrite_username' }); await router.replace('/appwrite-community'); setLoading(false); return }
        setMessage(response.status === 409 ? 'Ce pseudo est déjà utilisé. Choisis-en un autre.' : 'Impossible de créer le compte sans e-mail. Réessaie dans quelques instants.')
      } else {
        const response = await fetch('/api/appwrite/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: cleanUsername, password }) })
        const result = await response.json().catch(() => null)
        if (response.ok && result?.authenticated) { trackAppwriteEvent('login_completed', { method: 'appwrite_username' }); await router.replace('/appwrite-community'); setLoading(false); return }
        setMessage(response.status === 401 ? 'Pseudo ou mot de passe incorrect.' : 'La connexion sans e-mail est momentanément indisponible.')
      }
      setLoading(false)
      return
    }
    const cleanUsername = username.trim().replace(/^@+/, '').toLowerCase()

    if (mode === 'forgot') {
      const redirectTo = `${window.location.origin}/reset-password`
      const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, { redirectTo })
      setMessage(error ? `Impossible d'envoyer le lien : ${error.message}` : 'Si un compte existe avec cette adresse, un e-mail de récupération vient d’être envoyé. Pense à vérifier tes courriers indésirables.')
    } else if (mode === 'signup') {
      if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername)) {
        setMessage("Choisis un identifiant de 3 à 20 caractères : lettres, chiffres et _ uniquement.")
        setLoading(false)
        return
      }
      const parsedAge = Number(age)
      if (!Number.isInteger(parsedAge) || parsedAge < 13 || parsedAge > 26) { setMessage('Indique ton âge (de 13 à 26 ans).'); setLoading(false); return }
      const { data: usernameMatch } = await supabase.from('profiles').select('id').ilike('username', cleanUsername).maybeSingle()
      if (usernameMatch) {
        setMessage("Cet identifiant est déjà utilisé. Choisis-en un autre.")
        setLoading(false)
        return
      }
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth`,
          data: { username: cleanUsername, display_name: cleanUsername, age: parsedAge },
        },
      })
      if (error) {
        // Keep new registrations available during a Supabase outage by creating
        // the identity in Appwrite. Ordinary validation/duplicate errors are not
        // mirrored to avoid creating parallel accounts unnecessarily.
        const status = Number((error as any).status || 0)
        const messageText = String(error.message || '').toLowerCase()
        const restrictedSupabaseProject = /exceed_egress_quota|egress.?quota|project.{0,30}restricted|service for this project is restricted/.test(messageText)
        const infrastructureFailure = status === 0 || status >= 500 || restrictedSupabaseProject
          || /fetch failed|network|timeout|temporarily unavailable|failed to fetch/.test(messageText)
        if (infrastructureFailure) {
          try {
            const fallbackResponse = await fetch('/api/appwrite/register', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: cleanEmail, password, username: cleanUsername, age: parsedAge }),
            })
            const fallback = await fallbackResponse.json().catch(() => null)
            if (fallbackResponse.ok && fallback?.accountCreated && fallback?.authenticated) {
              trackAppwriteEvent('signup_completed', { method: 'appwrite_email_fallback' })
              await router.replace('/appwrite-community')
              setLoading(false)
              return
            } else if (fallbackResponse.ok && fallback?.accountCreated) {
              setMessage("Compte créé. Tu peux maintenant te connecter sans vérifier ton adresse e-mail.")
            } else if (fallbackResponse.status === 409) {
              setMessage("Cette adresse e-mail ou cet identifiant existe déjà dans le système de secours. Essaie un autre identifiant ou adresse.")
            } else {
              setMessage("Supabase est indisponible et l'inscription de secours n'a pas abouti. Réessaie dans quelques instants.")
            }
          } catch {
            setMessage("Supabase est indisponible et le système de secours ne répond pas. Réessaie dans quelques instants.")
          }
        } else {
          setMessage(error.message)
        }
      } else if (data.session && data.user && !data.user.email_confirmed_at) {
        await supabase.auth.signOut()
        setMessage("La confirmation par e-mail n'est pas activée sur le serveur. Active-la dans Supabase avant de valider les inscriptions.")
      } else if (data.session && data.user) {
        const { error: profileError } = await supabase.from('profiles').upsert({ id: data.user.id, username: cleanUsername, display_name: cleanUsername, age: parsedAge, is_private: false }, { onConflict: 'id' })
        if (profileError) {
          await supabase.auth.signOut()
          setMessage(profileError.code === '23505' ? "Cet identifiant est déjà pris. Choisis-en un autre." : "Impossible d'enregistrer ton identifiant : " + profileError.message)
        } else {
          trackAppwriteEvent('signup_completed', { method: 'supabase_email' })
          await router.push('/feed')
        }
      } else {
        setMessage('Inscription presque terminée ! Ouvre le lien envoyé par e-mail pour confirmer ton adresse et activer ton compte.')
      }
    } else {
      const { data: loginData, error } = await supabase.auth.signInWithPassword({ email: cleanEmail, password })
      if (error) {
        const status = Number((error as any).status || 0)
        const messageText = String(error.message || '').toLowerCase()
        const restrictedSupabaseProject = /exceed_egress_quota|egress.?quota|project.{0,30}restricted|service for this project is restricted/.test(messageText)
        const infrastructureFailure = status === 0 || status >= 500 || restrictedSupabaseProject
          || /fetch failed|network|timeout|temporarily unavailable|failed to fetch/.test(messageText)
        const invalidSupabaseCredentials = /invalid login credentials|invalid credentials/.test(messageText)
        // Les comptes créés uniquement dans Appwrite doivent rester connectables
        // même après le rétablissement de Supabase.
        if (infrastructureFailure || invalidSupabaseCredentials) {
          try {
            const fallbackResponse = await fetch('/api/appwrite/login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email: cleanEmail, password }),
            })
            const fallback = await fallbackResponse.json().catch(() => null)
            if (fallbackResponse.ok && fallback?.authenticated) {
              await router.replace('/appwrite-community')
              setLoading(false)
              return
            }
            if (fallbackResponse.status === 401) {
              setMessage(infrastructureFailure
                ? "Supabase est indisponible. Aucun compte de secours correspondant n'a pu être connecté avec ces identifiants."
                : "Adresse e-mail ou mot de passe incorrect.")
            } else {
              const upstreamStatus = Number(fallback?.upstreamStatus || 0)
              const upstreamType = typeof fallback?.upstreamType === 'string' ? fallback.upstreamType : ''
              const upstreamMessage = typeof fallback?.upstreamMessage === 'string' ? fallback.upstreamMessage : ''
              const networkCode = typeof fallback?.networkCode === 'string' ? fallback.networkCode : ''
              if (upstreamStatus) {
                setMessage('Appwrite répond HTTP ' + upstreamStatus + (upstreamType ? ' · ' + upstreamType : '') + (upstreamMessage ? ' : ' + upstreamMessage : ''))
              } else if (networkCode || upstreamMessage) {
                setMessage('Échec de connexion à Appwrite' + (networkCode ? ' (' + networkCode + ')' : '') + (upstreamMessage ? ' : ' + upstreamMessage : ''))
              } else if (typeof fallback?.error === 'string' && /^[a-z0-9_]{2,80}$/i.test(fallback.error)) {
                setMessage('Erreur du secours Appwrite : ' + fallback.error + ' (HTTP ' + fallbackResponse.status + ').')
              } else {
                setMessage('Le secours Appwrite a répondu HTTP ' + fallbackResponse.status + ', sans diagnostic exploitable.')
              }
            }
          } catch {
            setMessage("La connexion de secours ne répond pas pour le moment. Réessaie dans quelques instants.")
          }
        } else {
          setMessage(`Connexion impossible : ${error.message}`)
        }
      } else {
        const accessToken = loginData.session?.access_token
        if (accessToken) {
          const suspensionResponse = await fetch('/api/account-suspension', { headers: { Authorization: 'Bearer ' + accessToken }, cache: 'no-store' })
          const suspension = await suspensionResponse.json().catch(() => null)
          if (suspensionResponse.ok && suspension?.suspended) {
            await supabase.auth.signOut()
            setMessage('Connexion refusée : ton compte est suspendu. Motif : ' + (suspension.reason || 'Motif non précisé.') + ' Si tu penses qu’il s’agit d’une erreur, contacte la modération.')
            setLoading(false)
            return
          }
        }
        const { data: { user } } = await supabase.auth.getUser()
        if (user) {
          const savedUsername = String(user.user_metadata?.username || '').trim().toLowerCase()
          const profileData: any = { id: user.id }
          const savedAge = Number(user.user_metadata?.age)
          if (Number.isInteger(savedAge) && savedAge >= 13 && savedAge <= 26) profileData.age = savedAge
          if (/^[a-z0-9_]{3,20}$/.test(savedUsername)) {
            profileData.username = savedUsername
            profileData.display_name = String(user.user_metadata?.display_name || savedUsername)
          }
          const { error: profileError } = await supabase.from('profiles').upsert(profileData, { onConflict: 'id' })
          if (profileError) {
            setMessage(profileError.code === '23505' ? "Ton identifiant est déjà utilisé. Contacte un administrateur pour le modifier." : "Impossible de charger ton profil : " + profileError.message)
            await supabase.auth.signOut()
            setLoading(false)
            return
          }
        }
        trackAppwriteEvent('login_completed', { method: 'supabase_email' })
        await router.push('/feed')
      }
    }
    setLoading(false)
  }

  return (
    <>
    <Head>
      <title>Connexion et inscription | Weshbien2</title>
      <meta name="robots" content="noindex,follow" />
    </Head>
    <main className="auth-shell">
      <section className="auth-card">
        <Link href="/" className="brand"><span className="brand-mark">w</span><span>weshbien2<span className="brand-dot">.</span></span></Link>
        <h1>{mode === 'login' ? 'Content de te revoir !' : mode === 'signup' ? 'Bienvenue sur weshbien2 !' : 'Récupérer mon compte'}</h1>
        <p>{mode === 'login' ? (noEmailMode ? 'Connecte-toi avec ton pseudo et ton mot de passe.' : 'Connecte-toi avec ton adresse e-mail et ton mot de passe.') : mode === 'signup' ? (noEmailMode ? 'Crée ton compte avec un pseudo et un mot de passe, sans adresse e-mail.' : 'Crée ton compte personnel avec une adresse e-mail et un mot de passe.') : 'Indique l’adresse e-mail de ton compte. Nous t’enverrons un lien pour choisir un nouveau mot de passe.'}</p>
        <a className="auth-guest-button" href="https://ai.studio/apps/d4715c0a-28d0-402c-adfd-0be3036f7163" target="_blank" rel="noopener noreferrer">Accéder au nouveau Weshbien ↗</a>
        {mode !== 'forgot' && <div className="auth-tabs" role="tablist" aria-label="Connexion ou inscription">
          <button type="button" className={mode === 'login' ? 'auth-tab active' : 'auth-tab'} onClick={() => { setMode('login'); setMessage('') }}>Connexion</button>
          <button type="button" className={mode === 'signup' ? 'auth-tab active' : 'auth-tab'} onClick={() => { setMode('signup'); setMessage('') }}>Inscription</button>
        </div>}
        {mode !== 'forgot' && <button type="button" className="auth-guest-button" onClick={() => { setNoEmailMode(!noEmailMode); setMessage('') }}>{noEmailMode ? 'Utiliser une adresse e-mail' : 'Continuer sans adresse e-mail'}</button>}
        <form onSubmit={submit}>
          {mode === 'signup' && <>
            <label className="auth-label" htmlFor="auth-username">Nom d'utilisateur</label>
            <input id="auth-username" type="text" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]{3,20}" value={username} onChange={e => setUsername(e.target.value)} placeholder="ex. aytan_22" autoComplete="username" />
            <small className="auth-help">Ton identifiant unique, affiché avec @. Lettres, chiffres et _ uniquement.</small>
          </>}
          {mode === 'signup' && <><label className="auth-label" htmlFor="auth-age">Ton âge (obligatoire)</label><input id="auth-age" type="number" required min={13} max={26} value={age} onChange={e=>setAge(e.target.value)} placeholder="Ton âge"/><small className="auth-help">Ton âge sera visible sur ton profil public.</small></>}
          {noEmailMode && mode === 'login' && <><label className="auth-label" htmlFor="auth-username-login">Pseudo</label><input id="auth-username-login" type="text" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]{3,20}" value={username} onChange={e => setUsername(e.target.value)} placeholder="Ton pseudo" autoComplete="username" /></>}
          {!noEmailMode && <><label className="auth-label" htmlFor="auth-email">Adresse e-mail</label><input id="auth-email" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="Ton adresse e-mail" autoComplete="email" /></>}
          {mode !== 'forgot' && <>
            <label className="auth-label" htmlFor="auth-password">Mot de passe</label>
            <input id="auth-password" type="password" required minLength={8} value={password} onChange={e => setPassword(e.target.value)} placeholder="8 caractères minimum" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </>}
          <button type="submit" disabled={loading}>{loading ? 'Patiente…' : mode === 'login' ? 'Me connecter →' : mode === 'signup' ? 'Créer mon compte →' : 'Envoyer le lien →'}</button>
        </form>
        {mode === 'signup' && !noEmailMode && <a className="auth-guest-button" href="/auth0-signup">Créer un compte avec Auth0</a>}
        {mode === 'login' && !noEmailMode && <a className="auth-guest-button" href="/auth/login?returnTo=%2Fapi%2Fappwrite%2Fauth0-login">Continuer avec Auth0</a>}
        {mode === 'login' && !noEmailMode && <button type="button" className="auth-guest-button" onClick={signInWithGoogle} disabled={googleLoading || loading || guestLoading}>{googleLoading ? 'Redirection vers Google…' : 'Continuer avec Google'}</button>}
        {mode === 'login' && !noEmailMode && <p><button type="button" className="auth-link-button" onClick={() => { setMode('forgot'); setMessage('') }}>Mot de passe oublié ?</button></p>}
        {mode === 'forgot' && <p><button type="button" className="auth-link-button" onClick={() => { setMode('login'); setMessage('') }}>← Retour à la connexion</button></p>}
        {message && <p className="auth-message" role="status">{message}</p>}
        {mode === 'login' && <button type="button" className="auth-guest-button" onClick={continueAsGuest} disabled={guestLoading || loading}>{guestLoading ? 'Préparation…' : '👀 Continuer en invité'}</button>}
        <p className="auth-footnote">Ton compte Weshbien2 est indépendant de tout autre site.</p>
        <p><Link href="/">← Retour à l'accueil</Link></p>
      </section>
    </main>
    </>
  )
}
