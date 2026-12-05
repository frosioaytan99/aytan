import type { NextApiRequest, NextApiResponse } from 'next'

type ProviderCheck = {
  configured: boolean
  reachable: boolean
}

type ReadinessResponse = {
  supabase: {
    auth: ProviderCheck
    databaseApi: ProviderCheck
    storageApi: ProviderCheck
    ready: boolean
  }
  appwrite: {
    usersApi: ProviderCheck
    databaseApi: ProviderCheck
    storageApi: ProviderCheck
    ready: boolean
  }
  failoverEnabled: false
}

const REQUEST_TIMEOUT_MS = 4500
const DEFAULT_APPWRITE_ENDPOINT = 'https://fra.cloud.appwrite.io/v1'

function cleanBaseUrl(value: string) {
  return value.trim().replace(/\/+$/, '').replace(/\/(rest|auth)\/v1$/i, '')
}

function appwriteUrl(endpoint: string, path: string) {
  return `${endpoint.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`
}

async function probe(url: string, headers: Record<string, string> = {}): Promise<boolean> {
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    return response.ok
  } catch {
    return false
  }
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ReadinessResponse | { error: string }>,
) {
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  res.setHeader('X-Content-Type-Options', 'nosniff')

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET')
    return res.status(405).json({ error: 'method_not_allowed' })
  }

  const supabaseBase = process.env.NEXT_PUBLIC_SUPABASE_URL
    ? cleanBaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL)
    : ''
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || ''

  const appwriteEndpoint = cleanBaseUrl(
    process.env.APPWRITE_ENDPOINT || DEFAULT_APPWRITE_ENDPOINT,
  )
  const appwriteProjectId = process.env.APPWRITE_PROJECT_ID || ''
  const appwriteDatabaseId = process.env.APPWRITE_DATABASE_ID || ''
  const appwriteApiKey = process.env.APPWRITE_API_KEY || ''

  const supabaseConfigured = Boolean(supabaseBase && supabaseAnonKey)
  const appwriteConfigured = Boolean(
    appwriteEndpoint && appwriteProjectId && appwriteDatabaseId && appwriteApiKey,
  )

  const supabaseHeaders = supabaseConfigured ? { apikey: supabaseAnonKey } : {}
  const appwriteHeaders = appwriteConfigured
    ? {
        'X-Appwrite-Project': appwriteProjectId,
        'X-Appwrite-Key': appwriteApiKey,
      }
    : {}

  const [
    supabaseAuthReachable,
    supabaseDataReachable,
    supabaseStorageReachable,
    appwriteAuthReachable,
    appwriteDataReachable,
    appwriteStorageReachable,
  ] = await Promise.all([
    supabaseConfigured
      ? probe(`${supabaseBase}/auth/v1/health`, supabaseHeaders)
      : Promise.resolve(false),
    supabaseConfigured
      ? probe(`${supabaseBase}/rest/v1/profiles?select=id&limit=1`, supabaseHeaders)
      : Promise.resolve(false),
    supabaseConfigured
      ? probe(`${supabaseBase}/storage/v1/bucket`, supabaseHeaders)
      : Promise.resolve(false),
    appwriteConfigured
      ? probe(appwriteUrl(appwriteEndpoint, 'users?queries[]=%7B%22method%22%3A%22limit%22%2C%22values%22%3A%5B1%5D%7D'), appwriteHeaders)
      : Promise.resolve(false),
    appwriteConfigured
      ? probe(appwriteUrl(appwriteEndpoint, `tablesdb/${encodeURIComponent(appwriteDatabaseId)}/tables?queries[]=%7B%22method%22%3A%22limit%22%2C%22values%22%3A%5B1%5D%7D`), appwriteHeaders)
      : Promise.resolve(false),
    appwriteConfigured
      ? probe(appwriteUrl(appwriteEndpoint, 'storage/buckets?queries[]=%7B%22method%22%3A%22limit%22%2C%22values%22%3A%5B1%5D%7D'), appwriteHeaders)
      : Promise.resolve(false),
  ])

  const result: ReadinessResponse = {
    supabase: {
      auth: { configured: supabaseConfigured, reachable: supabaseAuthReachable },
      databaseApi: { configured: supabaseConfigured, reachable: supabaseDataReachable },
      storageApi: { configured: supabaseConfigured, reachable: supabaseStorageReachable },
      ready: supabaseConfigured
        && supabaseAuthReachable
        && supabaseDataReachable
        && supabaseStorageReachable,
    },
    appwrite: {
      usersApi: { configured: appwriteConfigured, reachable: appwriteAuthReachable },
      databaseApi: { configured: appwriteConfigured, reachable: appwriteDataReachable },
      storageApi: { configured: appwriteConfigured, reachable: appwriteStorageReachable },
      ready: appwriteConfigured
        && appwriteAuthReachable
        && appwriteDataReachable
        && appwriteStorageReachable,
    },
    // Diagnostic only. No user authentication, writes, or provider switching occurs here.
    failoverEnabled: false,
  }

  return res.status(200).json(result)
}
