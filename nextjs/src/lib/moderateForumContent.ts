import { supabase } from './supabaseClient'

export async function moderateForumContent(content: string): Promise<{ allowed: boolean; message?: string; moderationToken?: string }> {
  const cleanContent = content.trim()
  if (!cleanContent) return { allowed: false, message: 'Écris un texte avant de publier.' }

  // Appwrite fallback sessions use their own cookie-backed moderation endpoint.
  try {
    const appwriteSessionResponse = await fetch('/api/appwrite/session', { credentials: 'same-origin', cache: 'no-store' })
    const appwriteSession = await appwriteSessionResponse.json().catch(() => ({}))
    if (appwriteSessionResponse.ok && appwriteSession?.authenticated === true) {
      const response = await fetch('/api/appwrite/moderation', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: cleanContent }),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) return {
        allowed: false,
        message: typeof result.message === 'string' ? result.message : response.status === 503
          ? 'La protection anti-spam est indisponible. Ton texte n’a pas été publié.'
          : response.status === 429 ? 'Tu publies trop rapidement. Attends un peu avant de réessayer.'
          : 'La vérification automatique a échoué. Ton texte n’a pas été publié ; réessaie.',
      }
      return { allowed: result.allowed === true, message: result.message || (result.allowed === true ? undefined : 'Ce texte ne peut pas être publié.'), moderationToken: typeof result.moderationToken === 'string' ? result.moderationToken : undefined }
    }
  } catch {
    // If Appwrite is not the active session provider, continue with Supabase.
  }

  const { data: { session } } = await supabase.auth.getSession()
  if (!session?.access_token) {
    return { allowed: false, message: 'Reconnecte-toi pour publier.' }
  }

  try {
    const response = await fetch('/api/forum-moderation', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ content: cleanContent }),
    })
    const result = await response.json()

    if (!response.ok) {
      return {
        allowed: false,
        message: typeof result.message === 'string' ? result.message : response.status === 503
          ? 'La protection anti-spam n’est pas encore configurée. Réessaie plus tard.'
          : response.status === 429 ? 'Tu publies trop rapidement. Attends un peu avant de réessayer.' : 'La vérification automatique a échoué. Ton texte n’a pas été publié ; réessaie.',
      }
    }

    return {
      allowed: result.allowed === true,
      message: result.message || (result.allowed === true ? undefined : 'Ce texte ne peut pas être publié.'),
    }
  } catch {
    return {
      allowed: false,
      message: 'Impossible de vérifier ton texte. Il n’a pas été publié ; réessaie.',
    }
  }
}
