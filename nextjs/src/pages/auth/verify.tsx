import { useEffect, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'

export default function AppwriteVerifyPage() {
  const router = useRouter()
  const [message, setMessage] = useState('Vérification de ton adresse e-mail…')
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!router.isReady) return
    const userId = typeof router.query.userId === 'string' ? router.query.userId : ''
    const secret = typeof router.query.secret === 'string' ? router.query.secret : ''
    if (!userId || !secret) {
      setMessage('Le lien de vérification est incomplet ou invalide.')
      setDone(true)
      return
    }
    let active = true
    fetch('/api/appwrite/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, secret }),
    }).then(async response => {
      const result = await response.json().catch(() => null)
      if (!active) return
      setMessage(response.ok && result?.verified
        ? 'Ton adresse e-mail est vérifiée. Tu peux maintenant te connecter.'
        : result?.error === 'verification_link_invalid_or_expired'
          ? 'Ce lien a expiré ou a déjà été utilisé. Demande un nouveau lien de vérification.'
          : 'La vérification est temporairement indisponible. Réessaie plus tard.')
      setDone(true)
    }).catch(() => {
      if (!active) return
      setMessage('La vérification est temporairement indisponible. Réessaie plus tard.')
      setDone(true)
    })
    return () => { active = false }
  }, [router.isReady, router.query.userId, router.query.secret])

  return <>
    <Head><title>Vérification e-mail | Weshbien2</title><meta name="robots" content="noindex,nofollow" /></Head>
    <main className="auth-shell"><section className="auth-card">
      <h1>Vérification de ton compte</h1>
      <p role="status">{message}</p>
      {done && <p><Link href="/auth">Retour à la connexion</Link></p>}
    </section></main>
  </>
}
