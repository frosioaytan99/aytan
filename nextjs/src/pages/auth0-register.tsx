import { useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'

export default function Auth0RegisterPage() {
  const router = useRouter()
  const [username, setUsername] = useState('')
  const [age, setAge] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(event: any) {
    event.preventDefault()
    if (loading) return
    setLoading(true)
    setMessage('')
    const cleanUsername = username.trim().replace(/^@+/, '').toLowerCase()
    const parsedAge = Number(age)
    if (!/^[a-z0-9_]{3,20}$/.test(cleanUsername) || !Number.isInteger(parsedAge) || parsedAge < 13 || parsedAge > 26) {
      setMessage('Indique un pseudo valide et ton âge (13 à 26 ans).')
      setLoading(false)
      return
    }
    try {
      const response = await fetch('/api/appwrite/auth0-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUsername, age: parsedAge }),
      })
      const result = await response.json().catch(() => null)
      if (response.ok && result?.authenticated) {
        await router.replace('/appwrite-community')
        return
      }
      if (response.status === 409 && result?.error === 'username_unavailable') setMessage('Ce pseudo est déjà utilisé. Choisis-en un autre.')
      else if (response.status === 409) setMessage('Ce compte Auth0 possède déjà un compte Weshbien2. Essaie de te connecter.')
      else if (response.status === 401) setMessage('Ta connexion Auth0 a expiré. Recommence depuis la page Inscription.')
      else setMessage("Impossible de créer ton compte pour le moment. Réessaie dans quelques instants.")
    } catch {
      setMessage('Le serveur ne répond pas. Réessaie dans quelques instants.')
    }
    setLoading(false)
  }

  return (
    <>
      <Head><title>Finaliser mon inscription | Weshbien2</title><meta name="robots" content="noindex,follow" /></Head>
      <main className="auth-shell">
        <section className="auth-card">
          <Link href="/" className="brand"><span className="brand-mark">w</span><span>weshbien2<span className="brand-dot">.</span></span></Link>
          <h1>Bienvenue sur Weshbien2 !</h1>
          <p>Choisis ton pseudo et indique ton âge pour terminer la création de ton compte avec Auth0.</p>
          <form onSubmit={submit}>
            <label className="auth-label" htmlFor="auth0-username">Nom d'utilisateur</label>
            <input id="auth0-username" type="text" required minLength={3} maxLength={20} pattern="[A-Za-z0-9_]{3,20}" value={username} onChange={event => setUsername(event.target.value)} placeholder="ex. aytan_22" autoComplete="username" />
            <small className="auth-help">3 à 20 caractères : lettres, chiffres et _ uniquement.</small>
            <label className="auth-label" htmlFor="auth0-age">Ton âge (obligatoire)</label>
            <input id="auth0-age" type="number" required min={13} max={26} value={age} onChange={event => setAge(event.target.value)} placeholder="Ton âge" />
            <small className="auth-help">Ton âge sera visible sur ton profil public.</small>
            <button type="submit" disabled={loading}>{loading ? 'Création du compte…' : 'Créer mon compte →'}</button>
          </form>
          {message && <p className="auth-message" role="status">{message}</p>}
          <p><Link href="/auth">← Retour à la connexion</Link></p>
        </section>
      </main>
    </>
  )
}
