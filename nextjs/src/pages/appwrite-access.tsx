import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'

type AccountData = {
  user?: { id: string; email: string }
  profile?: { username: string; display_name: string; age: number | null }
}

export default function AppwriteAccessPage() {
  const router = useRouter()
  const [account, setAccount] = useState<AccountData | null>(null)
  const [message, setMessage] = useState('Vérification de ta session de secours…')
  const [loading, setLoading] = useState(true)
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const sessionResponse = await fetch('/api/appwrite/session', { cache: 'no-store' })
        const session = await sessionResponse.json().catch(() => null)
        if (!sessionResponse.ok || !session?.authenticated) {
          if (active) await router.replace('/auth')
          return
        }
        const profileResponse = await fetch('/api/appwrite/profile', { cache: 'no-store' })
        const profile = await profileResponse.json().catch(() => null)
        if (!active) return
        if (!profileResponse.ok) {
          setMessage(profileResponse.status === 404
            ? "Ton compte est connecté, mais son profil n'est pas encore disponible."
            : "Ton compte est connecté, mais le profil de secours est momentanément inaccessible.")
        } else {
          setAccount(profile)
          setMessage('Session Appwrite vérifiée. Ton compte de secours est bien connecté.')
        }
      } catch {
        if (active) setMessage("Impossible de vérifier ton compte de secours pour le moment.")
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [router])

  async function signOut() {
    if (signingOut) return
    setSigningOut(true)
    try {
      await fetch('/api/appwrite/session', { method: 'DELETE' })
    } finally {
      await router.replace('/auth')
    }
  }

  return <>
    <Head>
      <title>Accès de secours | Weshbien2</title>
      <meta name="robots" content="noindex,nofollow" />
    </Head>
    <main className="auth-shell">
      <section className="auth-card">
        <div className="brand"><span className="brand-mark">w</span><span>weshbien2<span className="brand-dot">.</span></span></div>
        <h1>Compte de secours</h1>
        <p role="status">{loading ? 'Vérification…' : message}</p>
        {account?.profile && <>
          <h2>Bonjour @{account.profile.username}</h2>
          <p>{account.user?.email}</p>
        </>}
        <p><strong>Accès limité pour le moment</strong></p>
        <p>Ta connexion Appwrite fonctionne indépendamment de Supabase. En revanche, les discussions, publications, notifications et autres données du site utilisent encore Supabase : elles ne sont pas encore accessibles depuis ce compte de secours. Nous ne les ouvrons pas tant que leurs autorisations et leur synchronisation ne sont pas sécurisées.</p>
        <button type="button" onClick={signOut} disabled={signingOut}>{signingOut ? 'Déconnexion…' : 'Se déconnecter'}</button>
        <p><Link href="/auth">Retour à la connexion</Link></p>
      </section>
    </main>
  </>
}
